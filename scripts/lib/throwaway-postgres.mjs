// A database that lives for one run. Without DATABASE_URL: a whole Postgres from the local
// `initdb` and `postgres`, in a temporary folder, removed afterwards. With it: a new
// database on that server, dropped afterwards, so nothing already there is read or touched.
//
// That server may not hold another database that was migrated: the migration refuses where
// the runtime role has rights elsewhere. So not the server of a CI job that migrates its
// own database; leave DATABASE_URL unset there.
//
// `runAs` sets a password on the runtime role, which the whole database server shares.
// So a server named by DATABASE_URL must be declared disposable, as the persistence
// proofs require: SIGNALGRID_DB_DISPOSABLE=1.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { freePort } from "./local-server.mjs";

const require = createRequire(path.resolve(import.meta.dirname, "../../artifacts/api-server/package.json"));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** One statement. The server gives up on it after 20 seconds, and this side soon after. */
async function sql(url, text, Client = require("pg").Client) {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 3000, statement_timeout: 20_000, query_timeout: 25_000 });
  client.on?.("error", () => {}); // a connection that breaks also rejects the statement
  try { await client.connect(); } catch (e) { throw Object.assign(e, { notSent: true }); }
  try { return await client.query(text); } finally {
    // The outcome is known by now, so a connection that closes badly or never changes nothing.
    let late;
    await Promise.race([client.end().catch(() => {}), new Promise((done) => { late = setTimeout(done, 3000); })]);
    clearTimeout(late);
    client.connection?.stream?.destroy();
  }
}

/** The folder that holds `initdb` and `postgres`, or null. */
export function findPostgresBin(env = process.env) {
  const newest = (root, keep, bin) => {
    try { return fs.readdirSync(root).filter(keep).sort((a, b) => b.localeCompare(a, "en", { numeric: true })).map((v) => path.join(root, v, bin)); } catch { return []; }
  };
  const places = [
    ...(env.PATH ?? "").split(path.delimiter).filter(Boolean),
    ...newest("/usr/lib/postgresql", () => true, "bin"),
    ...newest("/opt/homebrew/opt", (n) => n.startsWith("postgresql"), "bin"),
    ...newest("/usr/local/opt", (n) => n.startsWith("postgresql"), "bin"),
    "/Applications/Postgres.app/Contents/Versions/latest/bin",
  ];
  return places.find((dir) => ["initdb", "postgres"].every((f) => fs.existsSync(path.join(dir, f)))) ?? null;
}

/** Postgres refuses to run as root: the `postgres` account if there is one, else `nobody`. */
function unprivileged() {
  if (process.getuid?.() !== 0) return {};
  for (const user of ["postgres", "nobody"]) {
    const [uid, gid] = ["-u", "-g"].map((f) => Number(spawnSync("id", [f, user], { encoding: "utf8" }).stdout?.trim() || 0));
    if (uid) return { uid, gid };
  }
  throw new Error("running as root, and there is no `postgres` or `nobody` account to run Postgres as");
}

/** `own(fn)` registers the undoing the moment something exists, so an interrupted start leaves nothing. */
export async function startDatabase({ own, databaseUrl = process.env.DATABASE_URL, disposable = process.env.SIGNALGRID_DB_DISPOSABLE === "1", bin = findPostgresBin(), Client, tmp }) {
  const name = `signalgrid_walk_${randomBytes(6).toString("hex")}`;
  const named = (url) => { const u = new URL(url); u.pathname = `/${name}`; return u.toString(); };
  // The URL the server runs with, after the migrations: the least-privileged role of
  // docs/DEPLOYMENT.md, with a password made now.
  const runAs = async (url, role = "signalgrid_runtime") => {
    const password = randomBytes(24).toString("hex");
    await sql(url, `ALTER ROLE ${role} PASSWORD '${password}'`);
    const u = new URL(url);
    u.username = role;
    u.password = password;
    return u.toString();
  };
  if (databaseUrl) {
    if (!disposable) throw new Error("DATABASE_URL is set, and this run changes the password of the role signalgrid_runtime on that server. Set SIGNALGRID_DB_DISPOSABLE=1 if it is a throwaway one, or unset DATABASE_URL");
    // Registered before the database exists. The undoing waits for a creation under way, and
    // drops after a failed one too: an error does not say that nothing was created.
    let creating;
    own(async () => {
      const unsent = creating === undefined || await creating.then(() => false, (e) => e.notSent === true);
      if (!unsent) await sql(databaseUrl, `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`, Client);
    });
    creating = sql(databaseUrl, `CREATE DATABASE ${name}`, Client);
    await creating.catch((e) => { throw new Error(`DATABASE_URL is set, but no database could be created on that server (${e.code ?? e.message})`); });
    return { url: named(databaseUrl), runAs, where: "a new database on the server of DATABASE_URL, dropped at the end" };
  }
  if (!bin) throw new Error("no Postgres here. Set DATABASE_URL, or install a Postgres server (Debian: apt-get install postgresql; macOS: brew install postgresql@16)");
  const as = unprivileged();
  // As root the temporary folder must be one the other account can enter.
  const dir = fs.mkdtempSync(path.join(tmp ?? (as.uid ? "/tmp" : os.tmpdir()), "signalgrid-walk-pg-"));
  own(() => fs.rmSync(dir, { recursive: true, force: true }));
  const password = randomBytes(24).toString("hex");
  const pwfile = path.join(dir, "pw");
  fs.writeFileSync(pwfile, password, { mode: 0o600 });
  if (as.uid) for (const p of [dir, pwfile]) fs.chownSync(p, as.uid, as.gid);
  const data = path.join(dir, "data");
  const opts = { ...as, cwd: dir, env: { PATH: process.env.PATH, HOME: dir }, detached: true };
  const launch = (cmd, args) => {
    const child = spawn(path.join(bin, cmd), args, { ...opts, stdio: ["ignore", "pipe", "pipe"] });
    const p = { child, over: false, log: "" };
    for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { p.log = (p.log + d).slice(-2000); });
    p.exited = new Promise((done) => {
      const end = (code) => { p.over = true; done(code); };
      child.once("close", end);
      // Without a handler this event ends the whole run, with nothing undone. No pid: it never
      // ran, and "close" may not come.
      child.on("error", (e) => { p.log += `${cmd}: ${e.message}`; if (child.pid === undefined) end(-1); });
    });
    const kill = () => { if (!p.over) child.kill("SIGKILL"); };
    process.once("exit", kill);
    own(async () => {
      if (!p.over) child.kill("SIGINT"); // Postgres: end now, cleanly
      const hard = setTimeout(kill, 15_000);
      await p.exited;
      clearTimeout(hard);
    });
    return Object.assign(p, { kill });
  };
  const init = launch("initdb", ["-D", data, "-U", "walk", "--auth=scram-sha-256", `--pwfile=${pwfile}`, "-E", "UTF8", "--locale=C"]);
  const slow = setTimeout(init.kill, 60_000);
  const made = await init.exited;
  clearTimeout(slow);
  if (made !== 0) throw new Error(`initdb failed:\n${init.log}`);
  const port = await freePort();
  const server = launch("postgres", ["-D", data, "-p", String(port), "-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories="]);
  const admin = `postgres://walk:${password}@127.0.0.1:${port}/postgres`;
  const until = Date.now() + 30_000;
  for (;;) {
    if (server.over) throw new Error(`Postgres ended at start:\n${server.log}`);
    try { await sql(admin, `CREATE DATABASE ${name}`); break; } catch (e) { if (Date.now() > until) throw new Error(`Postgres did not answer: ${e.message}\n${server.log}`); }
    await sleep(200);
  }
  return { url: named(admin), runAs, where: `a Postgres of its own (${bin}), removed at the end` };
}
