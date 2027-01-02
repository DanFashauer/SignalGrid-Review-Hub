// Regression for freeE2ePorts: a port named by an explicit E2E_*_PORT setting that is not yet bound
// must never be assigned to another missing variable, nor may two assigned ports coincide. The net
// boundary is mocked (deterministic, no real sockets): each fake server "binds" the next port from a
// scripted queue, so a collision is reproducible rather than left to the kernel.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { E2E_PORT_VARS, freeE2ePorts } from "./e2e-ports.mjs";

/** Replace net.createServer; every fake server takes the next scripted port (or fails when told to). */
function fakeNet(script) {
  const made = [];
  let next = 0;
  mock.method(net, "createServer", () => {
    const srv = {
      closes: 0,
      port: undefined,
      unref() {},
      on(ev, fn) { if (ev === "error") srv.onError = fn; return srv; },
      listen(_port, _host, cb) {
        const step = script[next];
        next += 1;
        if (step === "fail") { setImmediate(() => srv.onError(new Error("EADDRINUSE (mock)"))); return srv; }
        srv.port = step;
        setImmediate(cb);
        return srv;
      },
      address() { return { port: srv.port }; },
      close(cb) { srv.closes += 1; setImmediate(cb); },
    };
    made.push(srv);
    return srv;
  });
  return made;
}

test.afterEach(() => mock.restoreAll());

test("an explicit port that is not bound is never handed to a missing variable", async () => {
  const made = fakeNet([12345, 20001, 20002, 20003, 20004, 20005, 20006, 20007]);
  const got = await freeE2ePorts({ E2E_API_PORT: "12345" });
  const ports = Object.values(got).map(Number);
  assert.ok(!ports.includes(12345));
  assert.deepEqual(ports, [20001, 20002, 20003, 20004, 20005, 20006, 20007]);
  assert.ok(made.every((s) => s.closes === 1));
});

test("equivalent numeric spellings of an explicit port also collide", async () => {
  for (const spelling of ["012345", " 12345 ", "1.2345e4", "12345.0"]) {
    fakeNet([12345, 20001, 20002, 20003, 20004, 20005, 20006, 20007]);
    const got = await freeE2ePorts({ E2E_WEB_PORT: spelling });
    assert.ok(!Object.values(got).map(Number).includes(12345), `spelling ${JSON.stringify(spelling)}`);
    assert.ok(!("E2E_WEB_PORT" in got));
    mock.restoreAll();
  }
});

test("returned ports are distinct even when the OS repeats one", async () => {
  fakeNet([20001, 20001, 20002, 20003, 20004, 20005, 20006, 20007, 20008]);
  const ports = Object.values(await freeE2ePorts({})).map(Number);
  assert.equal(ports.length, E2E_PORT_VARS.length);
  assert.equal(new Set(ports).size, ports.length);
});

test("explicit values stay unchanged and absent from the returned map", async () => {
  const env = { E2E_REVIEW_PORT: "4611", E2E_API_PORT: "12345" };
  fakeNet([12345, 20001, 20002, 20003, 20004, 20005, 20006]);
  const got = await freeE2ePorts(env);
  assert.deepEqual(Object.keys(got), ["E2E_WEB_PORT", "E2E_ADMIN_PORT", "E2E_DESKTOP_PORT", "E2E_PWA_PORT", "E2E_ESTATE_API_PORT", "E2E_GATEWAY_PORT"]);
  assert.deepEqual(env, { E2E_REVIEW_PORT: "4611", E2E_API_PORT: "12345" });
});

test("all-missing: every variable, in the exported order, distinct ports", async () => {
  const made = fakeNet([20001, 20002, 20003, 20004, 20005, 20006, 20007, 20008]);
  const got = await freeE2ePorts({});
  assert.deepEqual(Object.keys(got), E2E_PORT_VARS);
  assert.deepEqual(Object.values(got), ["20001", "20002", "20003", "20004", "20005", "20006", "20007", "20008"]);
  assert.ok(made.every((s) => s.closes === 1));
});

test("nothing missing: no socket is created", async () => {
  const made = fakeNet([]);
  const env = Object.fromEntries(E2E_PORT_VARS.map((v, i) => [v, String(4611 + i)]));
  assert.deepEqual(await freeE2ePorts(env), {});
  assert.equal(made.length, 0);
});

test("an allocation failure closes every socket this call created, once", async () => {
  const made = fakeNet([20001, 20002, "fail"]);
  await assert.rejects(freeE2ePorts({}), /EADDRINUSE/);
  const listening = made.filter((s) => s.port !== undefined);
  assert.equal(listening.length, 2);
  assert.ok(listening.every((s) => s.closes === 1));
});

test("repeated collision is bounded, rejects, and closes every socket once", async () => {
  const made = fakeNet(Array.from({ length: 1000 }, () => 12345));
  await assert.rejects(freeE2ePorts({ E2E_API_PORT: "12345" }));
  // The allocator's own bound is missing.length * 8 + 8, and no more than every variable is missing.
  const bound = E2E_PORT_VARS.length * 8 + 8;
  assert.ok(made.length <= bound, `allocation attempts must be bounded at ${bound}, made ${made.length}`);
  assert.ok(made.every((s) => s.closes === 1));
});
