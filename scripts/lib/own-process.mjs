// A program this run starts, in a process group of its own. Waiting for it always has an end.
//
// Node's "close" waits until nobody holds the output any more. A program can be gone while a
// child it left behind still holds it, and then "close" never comes. So the end counts from
// "exit": late output gets one more second, and what is left of the group is stopped.
import { spawn } from "node:child_process";

/** The value of `promise`, or `undefined` after `ms`. */
async function within(promise, ms) {
  let late;
  try { return await Promise.race([promise, new Promise((done) => { late = setTimeout(done, ms); })]); } finally { clearTimeout(late); }
}

/** `hide` goes over the kept output, the last `keep` characters, before anybody can read it. */
export function ownProcess(cmd, args, { keep = 4000, hide = (text) => text, ...options } = {}) {
  // detached: a group of its own. A Ctrl-C at the terminal reaches the run alone, which then stops this itself.
  const child = spawn(cmd, args, { ...options, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const p = { pid: child.pid, over: false, log: "" };
  const add = (text) => { p.log = hide(p.log + text).slice(-keep); };
  // The group outlives its leader, so this does not ask whether the leader is still there.
  const killGroup = () => { if (child.pid !== undefined) try { process.kill(-child.pid, "SIGKILL"); } catch { /* nobody left */ } };
  for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", add).on("error", () => {});
  process.once("exit", killGroup);
  const ended = new Promise((done) => {
    const end = (code) => {
      if (p.over) return;
      p.over = true;
      killGroup();
      process.removeListener("exit", killGroup);
      for (const s of [child.stdout, child.stderr]) s.destroy();
      done({ code });
    };
    child.once("exit", (code) => {
      const late = setTimeout(end, 1000, code);
      child.once("close", () => { clearTimeout(late); end(code); });
    });
    // Without a handler this event ends the whole run, with nothing undone. No pid: it never ran.
    child.on("error", (e) => { add(`${cmd}: ${e.message}`); if (child.pid === undefined) end(-1); });
  });
  /** Asks with `signal`, kills the group after `graceMs`, and fails if even that does not end it. */
  p.stop = async (signal = "SIGKILL", graceMs = 0) => {
    if (p.over) return;
    if (signal !== "SIGKILL") { child.kill(signal); if (await within(ended, graceMs)) return; }
    killGroup();
    if (!(await within(ended, 5000))) throw new Error(`${cmd} (process ${child.pid}) could not be stopped`);
  };
  /** The exit code. Not done after `ms`: it is stopped, and this is an error. */
  p.endsWithin = async (ms) => {
    const end = await within(ended, ms);
    if (end) return end.code;
    await p.stop();
    throw new Error(`${cmd} was stopped after ${ms / 1000} seconds\n${p.log}`);
  };
  return p;
}
