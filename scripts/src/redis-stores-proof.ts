// proof:redis-stores — runs the Redis-backed stores (lib/webauthn stepUpStore, the
// lib/integrations webhook store and device registry) against a REAL throwaway redis-server, so an ioredis
// major bump is exercised end to end (connect, SETEX/GET/DEL, HSET/HGETALL/SADD/SMEMBERS,
// pipeline, LPUSH/LTRIM/EXPIRE/LRANGE). Nothing here uses the in-memory fallback.
//
// Three passes, run as child processes because both stores read REDIS_URL at import:
//   real   — the shipped ioredis against the server: every check must pass.
//   patch  — control: ioredis writes are replaced by acknowledged no-ops (a broken
//            client). The same checks MUST fail.
//   dead   — control: REDIS_URL points at a closed port. The same checks MUST fail.
// The proof passes only if real passes and both controls fail.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const MODE = process.env.REDIS_PROOF_MODE;

let passed = 0;
let total = 0;
const check = (name: string, ok: boolean, detail = "") => {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? "  ok  " : "  FAIL"} — ${name}${detail && !ok ? `: ${detail}` : ""}`);
};

async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const s = createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

async function checks(url: string): Promise<void> {
  const { default: IORedis, Redis } = await import("ioredis");
  if (MODE === "patch") {
    // A client that acknowledges every write and stores nothing.
    for (const m of ["setex", "hset", "sadd", "lpush", "ltrim", "expire", "del"] as const) {
      (Redis.prototype as any)[m] = async function () { return m === "setex" ? "OK" : 1; };
    }
  }
  const raw = new IORedis(url, { maxRetriesPerRequest: 1, lazyConnect: true, retryStrategy: () => null });
  raw.on("error", () => {});
  await raw.connect();
  try {
    const { stepUp } = await import("@workspace/webauthn");
    const hooks = await import("@workspace/integrations/webhooks/store");

    // ---- stepUpStore ----
    const s = await stepUp.createStepUpSession("u-proof", "req-1", "policy_edit");
    const key = `stepup:${s.stepUpSessionId}`;
    check("stepUp: session key exists on the server", (await raw.exists(key)) === 1);
    const ttl = await raw.ttl(key);
    check("stepUp: key carries a TTL <= 300s", ttl > 0 && ttl <= 300, `ttl=${ttl}`);
    check("stepUp: stored JSON round-trips", JSON.parse((await raw.get(key)) ?? "{}").userId === "u-proof");
    check("stepUp: verify with matching user/request/challenge", (await stepUp.verifyStepUpSession(s.stepUpSessionId, "u-proof", "req-1", "policy_edit"))?.stepUpSessionId === s.stepUpSessionId);
    check("stepUp: wrong user refused", (await stepUp.verifyStepUpSession(s.stepUpSessionId, "other", "req-1")) === null);
    check("stepUp: wrong request refused", (await stepUp.verifyStepUpSession(s.stepUpSessionId, "u-proof", "req-2")) === null);
    check("stepUp: wrong challenge refused", (await stepUp.verifyStepUpSession(s.stepUpSessionId, "u-proof", "req-1", "admin_delete")) === null);
    check("stepUp: consume returns true once", (await stepUp.consumeStepUpSession(s.stepUpSessionId)) === true);
    check("stepUp: second consume returns false", (await stepUp.consumeStepUpSession(s.stepUpSessionId)) === false);
    check("stepUp: verify after consume is refused", (await stepUp.verifyStepUpSession(s.stepUpSessionId, "u-proof", "req-1")) === null);
    check("stepUp: key is gone from the server", (await raw.exists(key)) === 0);

    // ---- webhook store ----
    const w: any = await hooks.createWebhook({ name: "proof", url: "https://example.com/hook", events: ["session.start"] });
    const hkey = `webhooks:config:${w.id}`;
    const h = await raw.hgetall(hkey);
    check("webhook: hash written to the server", h.url === "https://example.com/hook" && h.status === "enabled");
    check("webhook: id is in the index set", (await raw.sismember("webhooks:index", w.id)) === 1);
    check("webhook: secret hash stored, plaintext not", !!h.secretHash && !Object.values(h).includes(w._newSecret));
    const got: any = await hooks.getWebhook(w.id);
    check("webhook: getWebhook reads it back from the server", got?.id === w.id && got.url === "https://example.com/hook");
    check("webhook: listWebhooks (pipeline) includes it", (await hooks.listWebhooks()).some((x: any) => x.id === w.id));
    const upd: any = await hooks.updateWebhook(w.id, { status: "disabled", rotateSecret: true });
    check("webhook: update persisted status", (await raw.hget(hkey, "status")) === "disabled");
    check("webhook: rotation changed the stored hash", (await hooks.getWebhookSecretHash(w.id)) !== h.secretHash && !!upd?._newSecret);
    const e1 = randomUUID(), e2 = randomUUID();
    await hooks.recordDelivery(w.id, e1, "success", 200);
    const logs = await hooks.getDeliveryLogs(w.id);
    check("webhook: delivery log written and read", logs.length === 1 && logs[0].eventId === e1);
    check("webhook: delivery log key has a TTL", (await raw.ttl(`webhooks:delivery:${w.id}`)) > 0);
    await hooks.addToDLQ(w.id, e2, { id: e2, type: "session.start", timestamp: new Date().toISOString(), source: { service: "proof", version: "0" }, data: { a: 1 }, deliveryId: randomUUID() }, "boom", 3);
    const dlq = await hooks.listDLQ(5);
    check("webhook: DLQ entry written and read", dlq[0]?.eventId === e2 && dlq[0].attempts === 3);
    check("webhook: DLQ key has a TTL", (await raw.ttl("webhooks:dlq")) > 0);
    await raw.del(hkey, `webhooks:delivery:${w.id}`, "webhooks:dlq");
    await raw.srem("webhooks:index", w.id);

    // ---- device registry (the third ioredis consumer, #196) ----
    const { deviceRegistry: dr } = await import("@workspace/integrations");
    const reg: any = dr.deviceRegistry;
    const devId = `proof-device-${randomUUID().slice(0, 8)}`;
    const dkey = `device:${encodeURIComponent(devId)}`;
    await reg.enroll({ deviceId: devId, deviceSerial: "PROOF-SERIAL", deviceModel: "proof", osVersion: "0", mdmEnrolled: true });
    check("device: enrolled record written to the server", JSON.parse((await raw.get(dkey)) ?? "{}").deviceId === devId);
    check("device: record key carries a TTL", (await raw.ttl(dkey)) > 0);
    check("device: id is in the index set", (await raw.sismember("device:index", devId)) === 1);
    check("device: get reads it back from the server", (await reg.get(devId))?.deviceId === devId);
    check("device: list includes it", (await reg.list()).some((d: any) => d.deviceId === devId));
    check("device: remove reports a deletion", (await reg.remove(devId)) === true);
    check("device: key is gone from the server", (await raw.exists(dkey)) === 0);
    check("device: index no longer holds it", (await raw.sismember("device:index", devId)) === 0);
    await reg.close?.();
  } finally {
    raw.disconnect();
  }
}

async function runChild(mode: string, url: string) {
  return await new Promise<{ code: number | null; out: string }>((resolve) => {
    const c = spawn(process.execPath, ["--import", "tsx", SELF], {
      env: { ...process.env, REDIS_PROOF_MODE: mode, REDIS_URL: url },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (out += d));
    const t = setTimeout(() => c.kill("SIGKILL"), 60_000);
    c.on("close", (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

async function orchestrate() {
  const probe = spawnSync("redis-server", ["--version"], { encoding: "utf8" });
  if (probe.status !== 0) { console.error("redis-server not found; this proof needs a real Redis"); process.exit(2); }
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), "redis-proof-"));
  const server = spawn("redis-server", ["--port", String(port), "--bind", "127.0.0.1", "--save", "", "--appendonly", "no", "--dir", dir], { stdio: "ignore" });
  try {
    const { default: IORedis } = await import("ioredis");
    const ping = new IORedis(`redis://127.0.0.1:${port}`, { lazyConnect: true, maxRetriesPerRequest: 1, retryStrategy: (n) => (n > 40 ? null : 100) });
    ping.on("error", () => {});
    await ping.connect();
    console.log(`redis-server ${(await ping.info("server")).match(/redis_version:(\S+)/)?.[1]} on 127.0.0.1:${port}`);
    ping.disconnect();
    const url = `redis://127.0.0.1:${port}`;
    const dead = `redis://127.0.0.1:${await freePort()}`;
    const real = await runChild("real", url);
    process.stdout.write(real.out);
    check("real pass: shipped ioredis against a real redis-server exits 0", real.code === 0, `exit ${real.code}`);
    const patch = await runChild("patch", url);
    check("control: acknowledged-no-op client is caught (child fails)", patch.code !== 0 && /FAIL/.test(patch.out), `exit ${patch.code}`);
    const down = await runChild("dead", dead);
    check("control: unreachable server is caught (child fails)", down.code !== 0, `exit ${down.code}`);
  } finally {
    server.kill("SIGTERM");
  }
  console.log(`\nredis-stores proof: ${passed}/${total} passed`);
  process.exit(passed === total ? 0 : 1);
}

if (!MODE) {
  await orchestrate();
} else {
  try {
    await checks(process.env.REDIS_URL!);
  } catch (e) {
    check("child threw", false, String((e as Error)?.message ?? e));
  }
  console.log(`  child(${MODE}): ${passed}/${total}`);
  process.exit(passed === total && total > 0 ? 0 : 1);
}
