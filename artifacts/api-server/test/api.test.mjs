/**
 * SignalGrid /v1 API integration test.
 *
 * Boots the built API server and exercises the real HTTP surface end to end:
 * the full decision flow plus the negative cases (auth, RBAC, cross-tenant) and
 * transport concerns (response envelope, status codes, rate-limit headers) that
 * the pure-core proof cannot reach. Public-safe: uses the in-memory core and the
 * synthetic demo keys only — no database, secrets, or live vendor calls.
 *
 * Run: `pnpm --filter @workspace/api-server run test:api`
 */
import { spawn } from "node:child_process";
import { createServer as netCreateServer } from "node:net";
import { createServer as netCreateHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, resolve } from "node:path";

// Every server this test boots binds an EPHEMERAL port. Fixed ports (5310, 5311, …)
// collided on the build Mac when the launchd tick's evidence run and a self-hosted
// runner job both ran this file at once (2026-09-25 20:4xZ: the tick's server lost the
// bind and its fetch read ECONNREFUSED). The OS hands out a free port; nothing here
// needs a known number.
// `handedOut` is the run's own ledger: freePort never repeats a number within one run
// (the OS may re-offer a just-closed probe port), and the port-hygiene check at the
// end reads this ledger instead of scanning the file's text for constants.
// The probe binds the WILDCARD address, the same one the server binds (`app.listen(port)`
// is 0.0.0.0 / ::), never a fixed 127.0.0.1. A port can be free on loopback and taken on
// the wildcard: an outbound connection from the box's own interface holds <eth0>:p, so
// bind(127.0.0.1:p) succeeds while the server's bind(0.0.0.0:p) reads EADDRINUSE and the
// test's fetch ECONNREFUSED. Measured 2026-10-02 23:0xZ on the cloud box: a sibling
// process held 15,509 ESTABLISHED sockets (55% of the ephemeral range) and every
// secondary server in this file lost its port in four runs out of four; probing the
// wildcard made the same file pass 486/486.
const handedOut = [];
// freePort(host) probes on the host its consumer binds: no host (wildcard) for ports handed
// to the api-server, "127.0.0.1" for the loopback Graph stubs. On a bindv6only host the two differ.
const freePort = (host) => new Promise((resolvePort) => {
  const probe = netCreateServer();
  probe.listen(...(host ? [0, host] : [0]), () => {
    const p = probe.address().port;
    probe.close(() => {
      if (handedOut.includes(p)) return resolvePort(freePort(host));
      handedOut.push(p);
      resolvePort(p);
    });
  });
});
const PORT = await freePort();
const BASE = `http://localhost:${PORT}/api`;
const here = dirname(fileURLToPath(import.meta.url));
const serverEntry = resolve(here, "../dist/index.mjs");
const shiftContextWarningMessage = "estate core: no shift reading is connected; no decision can be allow until one is connected. Set SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE=none only if this estate has no shift system; do not use none when a shift system needs checking.";
const jsonLogLines = (output) => output.split("\n").slice(0, -1)
  .filter((line) => line.trim() !== "")
  .map((line) => JSON.parse(line));
const shiftContextWarnings = (output) => jsonLogLines(output).filter((entry) => entry.msg === shiftContextWarningMessage);

const KEYS = {
  owner: "sgk_demo_northwind_owner",
  operator: "sgk_demo_northwind_operator",
  auditor: "sgk_demo_northwind_auditor",
  atlas: "sgk_demo_atlas_owner",
  vero: "sgk_demo_vero_owner",
  forge: "sgk_demo_forge_owner",
  orion: "sgk_demo_orion_owner",
};

let passed = 0;
const failures = [];

// Only the (static) assertion name is ever recorded/logged — never any value
// derived from an HTTP response — so response data is not written to logs.
function check(name, ok) {
  if (ok) {
    passed += 1;
  } else {
    failures.push(name);
  }
}

// Every (method, path) this test actually requests. Recorded here rather than
// grepped afterwards because only the caller knows the concrete URL, and mapping a
// concrete id back to a `:param` template by string matching is exactly what does
// NOT work — an attempt at it produced contradictory counts before this existed.
const requested = new Set();

async function req(method, path, { token, body } = {}) {
  requested.add(`${method.toUpperCase()} ${path.split("?")[0]}`);
  const headers = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json };
}

async function waitForReady(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/healthz`);
      if (res.ok) return true;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

// ── WebAuthn fixture crypto (mirrors scripts/src/webauthn-verify-proof.ts) ──
// A GENUINE ES256 ceremony: real P-256 keypair, real DER signature over
// authenticatorData ‖ SHA-256(clientDataJSON), UV flag set. Software-keyed, but
// the server code path exercised is the true hardware path — no stand-ins.
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";

function cborUint(n) {
  if (n < 24) return Buffer.from([n]);
  if (n < 256) return Buffer.from([0x18, n]);
  if (n < 65536) { const b = Buffer.alloc(3); b[0] = 0x19; b.writeUInt16BE(n, 1); return b; }
  const b = Buffer.alloc(5); b[0] = 0x1a; b.writeUInt32BE(n, 1); return b;
}
function cborInt(v) { if (v >= 0) return cborUint(v); const u = cborUint(-1 - v); u[0] = (u[0] & 0x1f) | 0x20; return u; }
function cborBytes(buf) { const h = cborUint(buf.length); h[0] = (h[0] & 0x1f) | 0x40; return Buffer.concat([h, buf]); }
function cborText(s) { const b = Buffer.from(s, "utf8"); const h = cborUint(b.length); h[0] = (h[0] & 0x1f) | 0x60; return Buffer.concat([h, b]); }
function cborMap(pairs) {
  const h = cborUint(pairs.length); h[0] = (h[0] & 0x1f) | 0xa0;
  return Buffer.concat([h, ...pairs.map(([k, v]) => Buffer.concat([typeof k === "number" ? cborInt(k) : cborText(k), v]))]);
}
const sha256 = (b) => createHash("sha256").update(b).digest();

function makeStepUpAuthenticator(rpId, origin) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const cose = cborMap([
    [1, cborInt(2)], [3, cborInt(-7)], [-1, cborInt(1)],
    [-2, cborBytes(Buffer.from(jwk.x, "base64url"))],
    [-3, cborBytes(Buffer.from(jwk.y, "base64url"))],
  ]);
  const credId = randomBytes(16);
  const credIdStr = credId.toString("base64url");
  const authData = (flags, signCount, attested) => {
    const head = Buffer.alloc(37);
    sha256(Buffer.from(rpId, "utf8")).copy(head, 0);
    head.writeUInt8(flags, 32);
    head.writeUInt32BE(signCount, 33);
    return attested ? Buffer.concat([head, attested]) : head;
  };
  const clientData = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin }), "utf8");
  return {
    credIdStr,
    registration(challenge) {
      const credIdLen = Buffer.alloc(2); credIdLen.writeUInt16BE(credId.length, 0);
      const attested = Buffer.concat([Buffer.alloc(16), credIdLen, credId, cose]);
      const attObj = cborMap([
        ["fmt", cborText("none")], ["attStmt", cborMap([])],
        ["authData", cborBytes(authData(0x45, 0, attested))], // UP+UV+AT
      ]);
      return {
        id: credIdStr, rawId: credIdStr, type: "public-key",
        response: {
          clientDataJSON: clientData("webauthn.create", challenge).toString("base64url"),
          attestationObject: attObj.toString("base64url"),
        },
      };
    },
    assertion(challenge, { signCount = 1, tamper = false } = {}) {
      const cd = clientData("webauthn.get", challenge);
      const ad = authData(0x05, signCount); // UP+UV
      let sig = createSign("SHA256").update(Buffer.concat([ad, sha256(cd)])).sign(privateKey);
      if (tamper) sig = Buffer.concat([sig.subarray(0, sig.length - 1), Buffer.from([sig[sig.length - 1] ^ 0xff])]);
      return {
        id: credIdStr, rawId: credIdStr, type: "public-key",
        response: {
          clientDataJSON: cd.toString("base64url"),
          authenticatorData: ad.toString("base64url"),
          signature: sig.toString("base64url"),
        },
      };
    },
  };
}

/**
 * The two app-workflow POSTs against ANY base URL: evaluate a held action, enroll a
 * credential, then complete the signed step-up. Used by the durable servers below, where
 * both decisions must reach the store and a refused write must fail both requests.
 * `beforeEvaluate` / `beforeComplete` run right before each POST.
 */
async function appWorkflowCeremony(base, { beforeEvaluate, beforeComplete } = {}) {
  const post = async (path, body) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const action = { integrationId: "bcma", identityRef: "nurse.baseline_drift", deviceRef: "ipad-ward-06" };
  const actionKey = "controlled.administer";
  await beforeEvaluate?.();
  const evaluated = await post("/v1/app-workflows/evaluate", action);
  const authenticator = makeStepUpAuthenticator("localhost", "http://localhost:3000");
  const options = await post("/v1/step-up/enroll/options", { identityRef: action.identityRef });
  const enrolled = await post("/v1/step-up/enroll/verify", {
    identityRef: action.identityRef,
    challengeId: options.json?.challengeId,
    response: authenticator.registration(options.json?.publicKey?.challenge),
  });
  const challenge = await post("/v1/step-up/challenge", { ...action, actionKey });
  await beforeComplete?.();
  const completed = await post("/v1/app-workflows/complete-step-up", {
    ...action, actionKey,
    challengeId: challenge.json?.challengeId,
    assertion: authenticator.assertion(challenge.json?.publicKey?.challenge, { signCount: 2 }),
  });
  return { evaluated, ceremonyReady: enrolled.status === 200 && challenge.status === 200, completed };
}

async function run() {
  // ── health + discovery ──────────────────────────────────────────────────
  const health = await req("GET", "/healthz");
  check("healthz returns 200 ok", health.status === 200 && health.json?.status === "ok");

  // ── error envelope: ONE flat shape for every error class ────────────────
  // {requestId, error, message} — the spec's own Error schema, asserted on the
  // BODY. Until now this suite checked `.status` ~20 times and never once what
  // a client actually parses, which is how a nested fence 404, a shape-less
  // 429 and an HTML unknown-route page all shipped unnoticed. Status-only
  // coverage is envelope-shaped nothing.
  const isEnvelope = (j) =>
    j !== null &&
    (typeof j.requestId === "string" || j.requestId === null) &&
    typeof j.error === "string" &&
    typeof j.message === "string";

  // Unknown path OUTSIDE any guarded prefix: the JSON catch-all answers.
  const unknownPath = await req("GET", "/zzz-definitely-not-a-route");
  check("unknown /api path → 404 JSON envelope, not framework HTML",
    unknownPath.status === 404 && isEnvelope(unknownPath.json) && unknownPath.json.error === "not_found");
  check("…and the 404 carries x-request-id for correlation",
    typeof unknownPath.headers.get("x-request-id") === "string");
  const unknownRoot = await fetch(`${BASE.replace(/\/api$/, "")}/zzz-definitely-not-a-root-route`);
  const unknownRootBody = await unknownRoot.json().catch(() => null);
  check("unknown ROOT path → 404 JSON envelope, not framework HTML",
    unknownRoot.status === 404 && /application\/json/.test(unknownRoot.headers.get("content-type") ?? "") && isEnvelope(unknownRootBody) && unknownRootBody.error === "not_found");

  // Unknown path UNDER /v1, anonymous: auth answers FIRST, deliberately — a
  // 404-vs-401 difference would let an unauthenticated prober enumerate which
  // routes exist. Same envelope either way.
  const unknownV1Anon = await req("GET", "/v1/zzz-definitely-not-a-route");
  check("unknown /v1 path without a bearer → 401 (no route enumeration), same envelope",
    unknownV1Anon.status === 401 && isEnvelope(unknownV1Anon.json));

  // …and AUTHENTICATED, the same unknown path falls through to the catch-all.
  const unknownV1Auth = await req("GET", "/v1/zzz-definitely-not-a-route", { token: KEYS.operator });
  check("unknown /v1 path with a valid bearer → 404 JSON envelope via the catch-all",
    unknownV1Auth.status === 404 && isEnvelope(unknownV1Auth.json) && unknownV1Auth.json.error === "not_found");

  const noBearer = await req("GET", "/v1/decisions");
  check("missing bearer → 401 in the same envelope",
    noBearer.status === 401 && isEnvelope(noBearer.json) && noBearer.json.error === "unauthorized");

  const badJsonRes = await fetch(`${BASE}/v1/decisions/evaluate`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
    body: "{this is not json",
  });
  requested.add("POST /v1/decisions/evaluate");
  const badJsonBody = await badJsonRes.json().catch(() => null);
  check("malformed JSON body → 400 in the same envelope (never a leaky 500)",
    badJsonRes.status === 400 && isEnvelope(badJsonBody) && badJsonBody.error === "bad_request");

  const keys = await req("GET", "/v1/keys");
  check("keys discovery is public (200)", keys.status === 200);
  check("keys lists the nine demo keys (incl. the government/civic tenant)", Array.isArray(keys.json?.keys) && keys.json.keys.length === 9);
  check("civic (government) owner key is discoverable", keys.json.keys.some((k) => k.token === "sgk_demo_civic_owner"));

  // ── public catalog + simulator routes ────────────────────────────────────
  const integrations = await req("GET", "/integrations");
  check("integrations catalog → 200", integrations.status === 200);
  check("integrations catalog is a non-empty array", Array.isArray(integrations.json?.integrations) && integrations.json.integrations.length > 0);
  // The immutable catalog is served cacheable (overriding the global no-store).
  check("integrations catalog is cacheable", (integrations.headers.get("cache-control") ?? "").includes("max-age"));
  const firstIntegrationId = integrations.json?.integrations?.[0]?.id;
  const oneIntegration = await req("GET", `/integrations/${firstIntegrationId}`);
  check("single integration fetch → 200", oneIntegration.status === 200);
  const badIntegration = await req("GET", "/integrations/does-not-exist-xyz");
  check("unknown integration → 404", badIntegration.status === 404);

  // ── monitoring surface (operator console + mobile dashboards) ─────────────
  const dash = await req("GET", "/metrics/dashboard");
  check("dashboard metrics → 200", dash.status === 200);
  check("dashboard metrics has totals + rates", typeof dash.json?.totalDecisions === "number" && typeof dash.json?.allowRate === "number");
  const series = await req("GET", "/metrics/decisions/series");
  check("decision series → 200 with points", series.status === 200 && Array.isArray(series.json?.series) && series.json.series.length > 0);
  check("series point shape", typeof (series.json?.series?.[0]?.allow) === "number" && typeof (series.json?.series?.[0]?.timestamp) === "string");
  const decisions = await req("GET", "/decisions?limit=5");
  check("decisions list → 200", decisions.status === 200 && Array.isArray(decisions.json?.decisions));
  check("decisions list honors limit + reports total", decisions.json.decisions.length <= 5 && typeof decisions.json?.total === "number");
  const oneDecision = await req("GET", `/decisions/${decisions.json?.decisions?.[0]?.id}`);
  check("single monitoring decision → 200", oneDecision.status === 200 && oneDecision.json?.id === decisions.json.decisions[0].id);
  const badDecision = await req("GET", "/decisions/does-not-exist-xyz");
  check("unknown monitoring decision → 404", badDecision.status === 404);
  const latest = await req("GET", "/signals/latest?limit=4");
  check("latest signals → 200 within limit", latest.status === 200 && Array.isArray(latest.json?.signals) && latest.json.signals.length <= 4);
  const idOnly = await req("GET", "/signals/latest?signalType=identity");
  check("signals filter by type", idOnly.status === 200 && (idOnly.json?.signals ?? []).every((s) => s.signalType === "identity"));
  const policies = await req("GET", "/policies");
  check("monitoring policies → 200 with rules", policies.status === 200 && Array.isArray(policies.json?.policies) && (policies.json.policies[0]?.rules?.length ?? 0) > 0);

  // ── smart-hospital sim: Trusted Room Entry (decision → orchestration) ─────
  const roomScenarios = await req("GET", "/sim/room-entry/scenarios");
  check("room-entry scenarios → 200 non-empty", roomScenarios.status === 200 && Array.isArray(roomScenarios.json?.scenarios) && roomScenarios.json.scenarios.length > 0);
  const allowEntry = await req("POST", "/sim/room-entry", { body: { scenarioId: "compliant-bedside" } });
  check("room-entry allow scenario → 200 with plan", allowEntry.status === 200 && Array.isArray(allowEntry.json?.plan?.actions));
  check("room-entry allow: sensitive display is assist, not auto",
    allowEntry.json?.plan?.actions?.find((a) => a.kind === "clinical.display.activate")?.disposition === "assist");
  check("room-entry allow: signals include custody + baseline + badge dimensions",
    allowEntry.json?.signals && "custodyState" in allowEntry.json.signals && "baselineCompliance" in allowEntry.json.signals && "badgeBinding" in allowEntry.json.signals);
  const denyEntry = await req("POST", "/sim/room-entry", { body: { scenarioId: "disabled-account" } });
  check("room-entry deny scenario → deny + all blocked",
    denyEntry.json?.decision?.outcome === "deny" && denyEntry.json?.plan?.mode === "deny" && denyEntry.json.plan.actions.every((a) => a.disposition === "blocked"));
  const confirmEntry = await req("POST", "/sim/room-entry", { body: { scenarioId: "compliant-bedside", confirmedActionIds: ["act-RM-418-clinical.display.activate"] } });
  check("room-entry confirm moves an assist action to applied",
    confirmEntry.json?.plan?.actions?.find((a) => a.kind === "clinical.display.activate")?.disposition === "applied");
  const badEntry = await req("POST", "/sim/room-entry", { body: { scenarioId: "does-not-exist" } });
  check("room-entry unknown scenario → 404", badEntry.status === 404);
  // step-up scenario holds, then completes on badge tap
  const stepHeld = await req("POST", "/sim/room-entry", { body: { scenarioId: "baseline-drift" } });
  check("room-entry step-up scenario holds gated actions", stepHeld.json?.plan?.mode === "step_up");
  const stepDone = await req("POST", "/sim/room-entry", { body: { scenarioId: "baseline-drift", stepUpSatisfied: true } });
  check("room-entry step-up completion releases the mobile session (auto)",
    stepDone.json?.plan?.mode !== "step_up" && stepDone.json?.plan?.actions?.find((a) => a.kind === "mobile.session.start")?.disposition === "auto");
  // controlled med room carries the extra clinical actions
  const medRoom = await req("POST", "/sim/room-entry", { body: { scenarioId: "compliant-medroom" } });
  check("controlled med room includes medication-cabinet action",
    (medRoom.json?.plan?.actions ?? []).some((a) => a.kind === "medication.cabinet.unlock"));

  // ── the SERVED console's signal colouring (the page at / and /console) ────────
  //
  // WHY THIS IS AN HTTP TEST AND NOT A UNIT TEST. `sigClass` lives inside the inline
  // <script> of `src/console-html.ts`; nothing imports it and no gate scanned it, so
  // it painted `deviceCompliance: non_compliant` — the signal that CAUSED a restrict
  // — in the ALLOW colour. The match was a substring scan over a positive vocabulary
  // and "non_compliant" contains "compliant". A reviewer read a `restrict` verdict
  // beside a green signal. The classifier is therefore extracted from the page THIS
  // SERVER SERVES, between the markers the source carries for exactly this purpose,
  // and run against the values the sim really emits. Same shape as
  // `scripts/build-room-console.mjs`, which tests the twin page the same way.
  {
    const page = await fetch(`${BASE.replace(/\/api$/, "")}/console`);
    const html = await page.text();
    check("the demo console is served at /console (200, html)", page.status === 200 && html.includes("<!doctype html>"));
    // ── the served COPY, which no claims gate could reach ────────────────────
    // `check-launch-claims.mjs` derives its scan roots from Dockerfile.web; the
    // api-server ships from Dockerfile.api, so this page — buyer-reachable at / and
    // /console — sat outside every claims gate. Two lines named DEFERRED families
    // (custody, badge binding) with no hedge on the line. THE FIX IS NEVER TO DELETE
    // THE TRUE SENTENCE, so this asserts both halves: the families are still named,
    // AND the line naming them carries the hedge the gate's HEDGES pattern reads.
    const HEDGE = /deferred|fixture|simulated|design target/i;
    const lead = /<p class="lead">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
    check("served copy: the lead paragraph still names the custody and badge families (the fix is a hedge, never a deletion)",
      /custody/i.test(lead) && /badge/i.test(lead));
    check("served copy: and hedges them in line — deferred families, shown from fixtures",
      HEDGE.test(lead) && /deferred/i.test(lead));
    const stepUpLabel = /Complete step-up[^<]*/.exec(html)?.[0] ?? "";
    check("served copy: the step-up button label hedges the badge tap it offers",
      /badge tap/i.test(stepUpLabel) && HEDGE.test(stepUpLabel));

    const sigSrc = /\/\*sigClass:start\*\/([\s\S]*?)\/\*sigClass:end\*\//.exec(html)?.[1] ?? null;
    // FAIL-CLOSED ON THE PARSE. If the markers move, this block must go red rather
    // than quietly assert nothing — a classifier test that found no classifier is
    // green about nothing.
    check("the served console exposes its signal classifier between the sigClass markers", typeof sigSrc === "string" && sigSrc.length > 200);
    const sigClass = typeof sigSrc === "string" ? new Function(`${sigSrc}; return sigClass;`)() : () => "ok";

    // Vectors. Every non-`ok` expectation is a value that MUST NOT render green.
    const vectors = [
      ["deviceCompliance", "compliant", "ok"],
      ["deviceCompliance", "non_compliant", "bad"],
      ["deviceCompliance", "unknown", "warn"],
      ["badgeBinding", "present", "ok"],
      ["badgeBinding", "removed", "bad"],
      ["badgeBinding", "unknown", "warn"],
      ["baselineCompliance", "drifted", "bad"],
      ["baselineCompliance", "aligned", "ok"],
      ["identityEnabled", false, "bad"],
      ["identityEnabled", true, "ok"],
      ["tamperState", "suspected", "warn"],
      ["tamperState", "confirmed", "bad"],
      ["managementHealthState", "broken", "bad"],
      ["localAuthorityState", "withheld", "bad"],
      ["shiftContext", "misfit", "bad"],
      ["dockEvidenceFreshness", "missing", "warn"],
      // Unrecognised in every shape: unknown value, unknown signal, blank, null.
      ["deviceCompliance", "brand_new_value", "warn"],
      ["aSignalNobodyHasAddedYet", "compliant", "warn"],
      ["deviceCompliance", "", "warn"],
      ["deviceCompliance", null, "warn"],
    ];
    const wrong = vectors.filter(([k, v, want]) => sigClass(k, v) !== want);
    check(
      `served console: every signal vector renders its true colour (${vectors.length} vectors, wrong=${wrong.length})`,
      wrong.length === 0,
    );
    for (const [k, v, want] of wrong) console.error(`  sigClass(${k}, ${JSON.stringify(v)}) = ${sigClass(k, v)} (want ${want})`);
    check(
      "served console: NOTHING that is not a known-good value renders in the allow colour",
      vectors.filter(([, , want]) => want !== "ok").every(([k, v]) => sigClass(k, v) !== "ok"),
    );

    // THE LIVE HALF: the scenario that caused the original defect, driven through the
    // real endpoint, so this cannot pass on a vector table that has drifted from what
    // the server emits. The signal VALUE is asserted first — without that, a scenario
    // that stopped emitting `non_compliant` would leave the colour assertion vacuous.
    const nonCompliant = await req("POST", "/sim/room-entry", { body: { scenarioId: "noncompliant-device" } });
    const dc = nonCompliant.json?.signals?.deviceCompliance;
    check("room-entry noncompliant-device still returns restrict with deviceCompliance=non_compliant",
      nonCompliant.json?.decision?.outcome === "restrict" && dc === "non_compliant");
    check("served console: the signal that CAUSED the restrict renders BAD, not the allow colour",
      sigClass("deviceCompliance", dc) === "bad");

    // Every distinct (signal, value) pair the whole scenario catalogue emits, classified.
    // Floored on both the pair count and the scenario count, because every assertion
    // below is an `.every()` over a derived set and an empty set satisfies all of them.
    const pairs = new Map();
    for (const sc of roomScenarios.json?.scenarios ?? []) {
      const r = await req("POST", "/sim/room-entry", { body: { scenarioId: sc.id } });
      for (const [k, v] of Object.entries(r.json?.signals ?? {})) pairs.set(`${k}=${JSON.stringify(v)}`, [k, v]);
    }
    const scenarioCount = (roomScenarios.json?.scenarios ?? []).length;
    check(`served console: the classification sweep is not vacuous (${scenarioCount} scenarios, ${pairs.size} distinct signal values)`,
      scenarioCount >= 15 && pairs.size >= 25);
    const classes = [...pairs.values()].map(([k, v]) => [k, v, sigClass(k, v)]);
    // The absent/negative vocabulary the old substring matcher rendered green or blank.
    const NEVER_GREEN = /^(unknown|unverified|missing|not_assessed|removed|forced|withheld|misfit|drifted|broken|failing|suspected|overdue|exception|maintenance|faulted|offline|expired|non_compliant|false)$/;
    const greenNegatives = classes.filter(([, v, c]) => c === "ok" && NEVER_GREEN.test(String(v).toLowerCase()));
    for (const [k, v] of greenNegatives) console.error(`  rendered green: ${k}=${JSON.stringify(v)}`);
    check("served console: no absent, withdrawn or negative value the sim emits renders in the allow colour",
      greenNegatives.length === 0);
    // POSITIVE CONTROL through the same predicate: a classifier that answered a
    // constant would satisfy every assertion above. All three classes must appear.
    const produced = new Set(classes.map(([, , c]) => c));
    check("served console: the classifier is discriminating — the live values produce ok, warn AND bad",
      produced.has("ok") && produced.has("warn") && produced.has("bad"));
  }

  // ── Signal Radar: new-signal detection ───────────────────────────────────
  const catalog = await req("GET", "/signals/catalog");
  check("signal catalog → 200 with 20 evaluated categories (15 + the two launch families the 2026-08-10 scan found unrepresented + the three DR-043 credential categories)", catalog.status === 200 && catalog.json?.evaluated?.length === 20);
  check(
    "signal catalog → shift_context is evaluated, not novel (the category the /v1 misfit rule reads)",
    (catalog.json?.evaluated ?? []).includes("shift_context"),
  );
  check(
    "signal catalog → benchmark_selection is evaluated, not novel (the category the /v1 misfit rule reads)",
    (catalog.json?.evaluated ?? []).includes("benchmark_selection"),
  );

  // ── /metrics: global aggregate, optionally bearer-gated, never tenant-labelled ──
  const metricsRes = await fetch(`${BASE.replace(/\/api$/, "")}/metrics`);
  const metricsText = await metricsRes.text();
  check("/metrics → 200 with no METRICS_TOKEN set (Prometheus convention preserved)",
    metricsRes.status === 200);
  check("/metrics → carries NO tenant label — the aggregate can never become a cross-tenant side channel",
    metricsText.length > 0 && !metricsText.includes("tenant"));
  // ── Metric cardinality is bounded by the ROUTE MATCHED, not the URL sent ──────
  //
  // The route label used to be `normalizeRoute(req.originalUrl)`, which collapsed
  // only recognised id shapes and let every other path become its own label in two
  // Maps that never evict. Measured before the fix: 150 unauthenticated GETs to
  // /api/junk-N created 150 label series and grew this exposition from 2,119 to
  // 185,583 bytes — 88x — with 1,824 histogram bucket lines. Reachable with no
  // credential under both profiles, because this middleware and GET /metrics sit
  // above the /api GA fence.
  //
  // Throttling could not cap it: 51 of those series were minted by requests the
  // limiter had ALREADY rejected with a 429, since metricsMiddleware is registered
  // above globalRateLimiter — deliberately, so throttled requests are still
  // counted. Counting them is right; letting each mint a permanent label is not.
  //
  // 40 distinct junk paths here rather than 150: enough that an unbounded label
  // would show unmistakably, few enough to keep this suite fast.
  const OTHER_ROUTE_LABEL = "other";
  const junkPaths = 40;
  const seriesLine = /^signalgrid_http_requests_total\{/;
  const countSeries = (text) => text.split("\n").filter((l) => seriesLine.test(l)).length;

  // Exercise the ERROR-HANDLER path FIRST, so its (legitimate) series is part of
  // the baseline rather than counted as junk growth. It has to happen before the
  // baseline is taken: it is the only way the mount-prefix assertion further down
  // is reachable, and it adds a real label of its own.
  await req("GET", "/v1/decisions/dec_does_not_exist", { token: KEYS.operator });
  const baselineText = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
  const seriesBefore = countSeries(baselineText);

  for (let i = 0; i < junkPaths; i += 1) {
    await fetch(`${BASE}/cardinality-probe-${i}`);
  }
  const afterText = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
  const seriesAfter = countSeries(afterText);

  check(
    `/metrics → ${junkPaths} unmatched paths add at most ONE label series (was one per path)`,
    seriesAfter - seriesBefore <= 1,
  );
  check(
    "/metrics → no unmatched path appears in a label, verbatim or otherwise",
    !afterText.includes("cardinality-probe-"),
  );
  // NON-VACUITY. Every check above asserts an ABSENCE, and a /metrics that returned
  // an error, or a server that stopped recording, would satisfy all of them. This
  // asserts the instrument is still LIVE and still labelling real routes.
  // EVERY route label is app-absolute, however the response was produced.
  //
  // The first version of the matched-route fix read `req.baseUrl`, and Express
  // restores that as the router stack unwinds — so a response produced by the
  // app-level error handler had already lost the mount while one produced inside
  // the router still had it. `/api/healthz` came out fully qualified and
  // `/api/v1/decisions/:id` came out as `/v1/decisions/:id`: two labels for one
  // mount, depending on HOW the response was made rather than which route matched.
  // The prefix is now derived from `originalUrl`, which is never rewritten.
  //
  // `proof:observability` pins the error-handler side (it asserts the by-id 404
  // label). This pins the direct side and the invariant they share.
  const routeLabels = [...afterText.matchAll(/route="([^"]*)"/g)].map((m) => m[1]);
  const mountedLabels = routeLabels.filter((r) => r !== OTHER_ROUTE_LABEL && r.length > 0);
  // NOT "every label starts with /api/" — that was the first draft of this
  // assertion and it is FALSE: `/metrics` and the demo console are mounted at the
  // app root and correctly label as `/metrics`. The true invariant is narrower:
  // anything under the /api mount must CARRY that mount. That is precisely the bug
  // above, and it stays catchable without asserting something untrue about the
  // root-level routes.
  const apiSurfaceLabels = mountedLabels.filter((r) => r.includes("/v1/") || r.endsWith("/healthz"));
  check(
    "/metrics → labels under the /api mount carry it, however the response was produced",
    apiSurfaceLabels.length > 0 && apiSurfaceLabels.every((r) => r.startsWith("/api/")),
  );

  check(
    "/metrics → still records matched routes, so the checks above are not passing on silence",
    seriesAfter >= 1 && /route="\/api\/healthz"|route="\/healthz"/.test(afterText),
  );

  check(
    "signal catalog → battery_health is evaluated, not novel",
    (catalog.json?.evaluated ?? []).includes("battery_health"),
  );
  const radar = await req("POST", "/signals/radar", { body: { signals: [
    { category: "identity_state" },
    { category: "rtls_location" },
    { category: "smart_bed_occupancy", sourceReference: "bed-42" },
  ] } });
  check("radar → 200 flags the novel signal", radar.status === 200 && radar.json?.novel?.some((o) => o.category === "smart_bed_occupancy"));
  check("radar does not flag an evaluated signal as novel", !radar.json?.novel?.some((o) => o.category === "identity_state"));
  check("radar raises a first-seen alert for the novel signal", (radar.json?.alerts ?? []).some((a) => a.includes("smart_bed_occupancy")));
  // A body with NO signals array is malformed, not an empty scan: it used to be
  // substituted with [] and answered "All observed signals are already evaluated".
  const noSignals = await req("POST", "/signals/radar", { body: {} });
  check("radar without a signals array → 400 (a dropped body is not a covered grid)", noSignals.status === 400 && noSignals.json?.error === "validation");
  const stringSignals = await req("POST", "/signals/radar", { body: { signals: "all" } });
  check("radar with a non-array signals field → 400", stringSignals.status === 400);
  const emptyRadar = await req("POST", "/signals/radar", { body: { signals: [] } });
  check("radar with an explicit empty batch → 200, scanned 0, and the summary says coverage is UNKNOWN, never 'already evaluated'",
    emptyRadar.status === 200 && emptyRadar.json?.scanned === 0 && Array.isArray(emptyRadar.json?.observations) && emptyRadar.json.observations.length === 0
    && typeof emptyRadar.json?.summary === "string" && emptyRadar.json.summary.includes("coverage unknown") && !emptyRadar.json.summary.includes("already evaluated"));
  check("radar reports how many signals it scanned", radar.json?.scanned === 3);

  const scenarios = await req("GET", "/simulator/scenarios");
  check("simulator scenarios → 200", scenarios.status === 200 && Array.isArray(scenarios.json?.scenarios));
  const simRun = await req("POST", "/simulator/run", { body: { scenarioId: (scenarios.json?.scenarios ?? [])[0]?.id } });
  check("simulator run → 200 with audit evidence", simRun.status === 200 && Array.isArray(simRun.json?.auditEvidence));
  const simBad = await req("POST", "/simulator/run", { body: {} });
  check("simulator run without scenarioId → 400", simBad.status === 400);
  const simUnknown = await req("POST", "/simulator/run", { body: { scenarioId: "no-such-scenario" } });
  check("simulator run with an unknown scenarioId → 404 not_found, decided by lookup (not by whatever the run threw)", simUnknown.status === 404 && simUnknown.json?.error === "not_found");
  const simReset = await req("POST", "/simulator/reset", { body: {} });
  check("simulator reset → 200", simReset.status === 200 && Array.isArray(simReset.json?.auditEvidence));

  // ── Row 99: both demo routers speak the envelope's requestId — the SAME one ──
  // the header carries. /api/simulator/* minted a fresh uuid per body (a caller's
  // x-request-id echoed in the header, contradicted in the body) and /api/sim/*
  // carried none at all while forwarding the room-sim library's raw error text.
  {
    const demoCall = async (method, path, body) => {
      const r = await fetch(`${BASE}${path}`, {
        method,
        headers: { "x-request-id": "row99-caller-id", ...(body ? { "content-type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, header: r.headers.get("x-request-id"), json: await r.json().catch(() => null) };
    };
    const firstSim = (scenarios.json?.scenarios ?? [])[0]?.id;
    const cases = [
      ["GET", "/simulator/scenarios", undefined],
      ["POST", "/simulator/run", { scenarioId: firstSim }],
      ["POST", "/simulator/run", { scenarioId: "no-such-scenario" }],
      ["GET", "/sim/room-entry/scenarios", undefined],
      ["POST", "/sim/room-entry", { scenarioId: "compliant-bedside" }],
      ["POST", "/sim/room-entry", { scenarioId: "does-not-exist" }],
    ];
    for (const [method, path, body] of cases) {
      const r = await demoCall(method, path, body);
      check(`demo envelope: ${method} ${path} (${r.status}) body requestId is the header's x-request-id`,
        r.header === "row99-caller-id" && r.json?.requestId === "row99-caller-id");
    }
    const unknownRoom = await demoCall("POST", "/sim/room-entry", { scenarioId: "does-not-exist" });
    check("demo envelope: an unknown room-entry scenario is a fixed not_found message, not the library's error string",
      unknownRoom.status === 404 && unknownRoom.json?.error === "not_found" &&
      unknownRoom.json?.message === "Room-entry scenario not found." &&
      !String(unknownRoom.json?.message).includes("does-not-exist"));
  }

  // ── auth fails closed ───────────────────────────────────────────────────
  const noAuth = await req("GET", "/v1/decisions");
  check("unauthenticated request is 401", noAuth.status === 401);

  const badToken = await req("GET", "/v1/decisions", { token: "sgk_not_real" });
  check("unknown token is 401", badToken.status === 401);

  // ── evaluate: allow ─────────────────────────────────────────────────────
  const allow = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("evaluate compliant → 200", allow.status === 200);
  check("evaluate response is enveloped", typeof allow.json?.requestId !== "undefined" && typeof allow.json?.timestamp === "string");
  check("evaluate returns decision under `decision`", allow.json?.decision?.decisionId !== undefined);
  check("evaluate names the subject that was asked for (`decision.subjectId`)", allow.json?.decision?.subjectId === "nurse.compliant");
  check("compliant outcome is allow", allow.json?.decision?.outcome === "allow");
  const allowId = allow.json?.decision?.decisionId;

  // ── the Assist wire: POST /v1/authorize (DR-007 declared the gap, DR-023 closed it) ──
  // The SAME decision as evaluate, in the shape the Kotlin/Rust host-app SDKs obey:
  // top-level `assist` from the four-word vocabulary, `decisionId`, `reasons`. The
  // shared conformance vectors bind the CLIENT side; these bind the SERVER side.
  const ASSIST_VOCAB = new Set(["allow", "step_up", "restrict", "deny"]);
  const authz = await req("POST", "/v1/authorize", {
    token: KEYS.operator,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("authorize compliant → 200", authz.status === 200);
  check("authorize is enveloped (requestId + timestamp ride along at top level)",
    typeof authz.json?.requestId !== "undefined" && typeof authz.json?.timestamp === "string");
  check("authorize returns TOP-LEVEL `assist` (the field the SDKs parse), not a nested decision",
    typeof authz.json?.assist === "string" && authz.json?.decision === undefined);
  check("authorize `assist` is inside the four-word Assist vocabulary", ASSIST_VOCAB.has(authz.json?.assist));
  check("authorize compliant → assist is allow, agreeing with evaluate's outcome for the same input",
    authz.json?.assist === "allow" && authz.json?.assist === allow.json?.decision?.outcome);
  check("authorize carries a decisionId (a real persisted decision, not a synthetic answer)",
    typeof authz.json?.decisionId === "string" && authz.json.decisionId.length > 0);
  check("authorize `reasons` is an array (reasonCodes verbatim)", Array.isArray(authz.json?.reasons));

  const authzRestrict = await req("POST", "/v1/authorize", {
    token: KEYS.operator,
    body: { identityRef: "nurse.noncompliant", deviceRef: "ipad-ward-02", workflowKey: "clinical-session" },
  });
  check("authorize non-compliant → assist is restrict (the ceiling, not a denial)", authzRestrict.json?.assist === "restrict");
  check("authorize restrict carries at least one reason (a restrict with no reason is unexplainable)",
    Array.isArray(authzRestrict.json?.reasons) && authzRestrict.json.reasons.length > 0);

  // Authorization is the core's decision:evaluate — an auditor cannot mint a decision
  // through the Assist wire any more than through evaluate.
  const authzAuditor = await req("POST", "/v1/authorize", {
    token: KEYS.auditor,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("authorize as auditor → 403 (decision:evaluate is enforced on the Assist wire too)", authzAuditor.status === 403);
  const authzNoToken = await req("POST", "/v1/authorize", {
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("authorize with no token → 401", authzNoToken.status === 401);
  const authzBad = await req("POST", "/v1/authorize", { token: KEYS.operator, body: { identityRef: "x" } });
  check("authorize with a malformed body → 400 (same validation as evaluate)", authzBad.status === 400);

  // What an answer rests on (`basis`), asked of the core itself on a clock moved by hand.
  // The estate below is the same each time; only what happened to its READ differs.
  {
    const { build } = await import("esbuild");
    const { outputFiles } = await build({
      stdin: { resolveDir: new URL("..", import.meta.url).pathname, loader: "ts", contents: `export * from "@workspace/signalgrid-core";` },
      bundle: true, format: "esm", platform: "node", write: false,
    });
    const { SignalGridCore } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);
    const HOUR = 3_600_000;
    const T = "basis-owner-token-0123456789";
    const estate = (mode, custody) => {
      let ms = Date.parse("2026-06-16T12:00:00.000Z");
      const clock = { now: () => new Date(ms) };
      const posture = (extra) => ({ identityEnabled: true, managed: true, compliance: "compliant", encrypted: true, osSupported: true,
        lastSyncAt: clock.now().toISOString(), sourceReference: "estate:managedDevices#1", ...extra });
      const source = (m) => ({ mode: m, sourceDescription: "test", permissionScope: "read-only", credentialRef: "none" });
      const built = SignalGridCore.fromEstate(clock, {
        tenant: { id: "tenant_basis", slug: "basis", name: "Basis" },
        principals: [{ role: "owner", token: T, subjectId: "user_basis" }],
        connector: source(mode), ...(custody ? { custody: source(custody) } : {}), shiftContextSource: "none",
        subjects: [{ identity: { externalRef: "p1", displayName: "p1", state: "enabled", assignedRole: "unassigned" },
          device: { externalRef: "d1", name: "d1", osPlatform: "ios", osVersion: "18.0", ownerType: "corporate", managementAgent: "intune" },
          posture: posture() }],
      });
      return {
        core: built, wait: (h) => { ms += h * HOUR; },
        read: (records) => built.refreshEstatePosture(records ?? [{ deviceRef: "d1", identityRef: "p1", ownerType: "corporate", ...posture() }]),
        ask: () => {
          const r = built.evaluate(T, { identityRef: "p1", deviceRef: "d1", workflowKey: "shared-device-session" });
          return `${r.outcome}/${built.decisionBasis(T, r.decisionId)}`;
        },
      };
    };
    const cases = [
      ["a live estate just read", "live", () => {}, "allow/live"],
      ["the same estate from committed fixtures", "fixture", () => {}, "allow/sample"],
      ["a live estate whose last read failed keeps deciding, and stops saying live", "live", (e) => e.core.noteEstateReadMissed(), "allow/unknown"],
      ["a live estate that was read again after a failure", "live", (e) => { e.core.noteEstateReadMissed(); e.wait(1); e.read(); }, "allow/live"],
      ["a live read that is 24 hours old", "live", (e) => e.wait(24), "allow/live"],
      ["a live read that is too old", "live", (e) => e.wait(24.01), "step_up/unknown"],
      ["an old live read cannot be refreshed by a refused manual sync", "live", (e) => {
        e.wait(23);
        const connectorId = e.core.listConnectors(T)[0].id;
        const before = JSON.stringify({ connectors: e.core.listConnectors(T), runs: e.core.listSyncRuns(T, connectorId) });
        let refusal;
        try { e.core.syncConnector(T, connectorId); } catch (err) { refusal = err; }
        check("basis: a manual live sync refuses with connector_unavailable (503)",
          refusal?.code === "connector_unavailable" && refusal.status === 503);
        check("basis: a refused manual sync leaves the connector and its runs unchanged",
          JSON.stringify({ connectors: e.core.listConnectors(T), runs: e.core.listSyncRuns(T, connectorId) }) === before);
        e.wait(1.5);
      }, "step_up/unknown"],
      ["a live estate whose last read no longer lists the device", "live", (e) => { e.wait(1); e.read([]); }, "restrict/unknown"],
    ];
    for (const [name, mode, act, want] of cases) {
      const e = estate(mode);
      act(e);
      const got = e.ask();
      check(`basis: ${name} answers ${want} (got ${got})`, got === want);
    }
    const mixed = estate("live", "fixture");
    mixed.core.refreshEstateCustody([{ deviceRef: "d1", eventType: "check_in", batteryPercent: 80, tamper: false, observedAt: "2026-06-16T12:00:00.000Z", sourceReference: "dock#1" }]);
    const got = mixed.ask().split("/")[1];
    check(`basis: one sample signal under a live estate makes the answer sample (got ${got})`, got === "sample");
  }

  // The strict client parse landed (#1145): every Assist client (Kotlin, Rust, Swift)
  // denies a 2xx whose decisionId is missing, not a string, or blank, or whose reasons
  // is present but not a list of strings (absent reasons is accepted: allow-no-reasons)
  // — native/shared/assist-wire-conformance.json is the shared vector file all three run
  // against. A regression here would have every host app refuse its workers. The server
  // emits both on every outcome, and this four-outcome assertion pins it. Inputs
  // measured on a fresh demo core (tenant_northwind).
  for (const [deviceRef, want] of [
    ["ipad-ward-01", "allow"], ["ipad-ward-03", "step_up"], ["ipad-ward-02", "restrict"], ["ipad-badge-02", "deny"],
  ]) {
    const r = await req("POST", "/v1/authorize", {
      token: KEYS.operator,
      body: { identityRef: "nurse.compliant", deviceRef, workflowKey: "clinical-session" },
    });
    check(`authorize ${want}: a non-blank string decisionId and string-only reasons (what every Assist client requires)`,
      r.status === 200 && r.json?.assist === want &&
      typeof r.json?.decisionId === "string" && r.json.decisionId.trim() !== "" &&
      Array.isArray(r.json?.reasons) && r.json.reasons.every((x) => typeof x === "string"));
    check(`authorize ${want}: the demo core says its answer rests on sample data`, r.json?.basis === "sample");
  }

  // ── evaluate: restrict + stale ──────────────────────────────────────────
  const restrict = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.noncompliant", deviceRef: "ipad-ward-02", workflowKey: "clinical-session" },
  });
  check("non-compliant outcome is restrict", restrict.json?.decision?.outcome === "restrict");

  const stale = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.stale", deviceRef: "ipad-ward-03", workflowKey: "clinical-session" },
  });
  check("stale posture outcome is step_up", stale.json?.decision?.outcome === "step_up");
  const staleId = stale.json?.decision?.decisionId;

  // ── /v1/audit names its source (DR-025): no Postgres here, so "memory", never "durable" ──
  const auditSrc = await req("GET", "/v1/audit", { token: KEYS.owner }); // audit:read is owner/auditor, not operator
  check("/v1/audit says which ledger answered (memory without Postgres)", auditSrc.json?.source === "memory");
  check("...and still returns a chain verdict, not a bare list", typeof auditSrc.json?.chain === "object" && auditSrc.json?.chain !== null);

  // ── requestContext value cap (F5): an over-long value is dropped, a short one kept ──
  // requestContext is persisted whole into a store with no deletion path, so the cap is
  // the only thing standing between a pasted record and a durable row. Dropped, never
  // truncated: a truncated identifier is still an identifier.
  const capped = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session",
      requestContext: { pasted: "x".repeat(300), ref: "ticket-4411" } },
  });
  const cappedRow = await req("GET", `/v1/decisions/${capped.json?.decision?.decisionId}`, { token: KEYS.operator });
  const rc = cappedRow.json?.decision?.requestContext ?? {};
  check("an over-long requestContext value is NOT persisted (dropped, not truncated)", rc.pasted === undefined);
  check("...while a short reference in the same request is kept", rc.ref === "ticket-4411");

  // ── app-workflows: gate application actions ─────────────────────────────
  const appList = await req("GET", "/v1/app-workflows/integrations?vertical=healthcare", { token: KEYS.operator });
  check("app-workflows catalog (healthcare) → 200 with EMR", appList.status === 200 && appList.json?.integrations?.some((i) => i.id === "emr-chart"));
  const gateEmr = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.operator,
    body: { integrationId: "emr-chart", identityRef: "nurse.compliant", deviceRef: "ipad-ward-01" },
  });
  check("app-workflows EMR gate → 200 allow", gateEmr.status === 200 && gateEmr.json?.decision?.outcome === "allow");
  check("app-workflows: sensitive med order is assist, not auto",
    gateEmr.json?.plan?.actions?.find((a) => a.key === "order.place")?.disposition === "assist");
  const gateUnknown = await req("POST", "/v1/app-workflows/evaluate", { token: KEYS.operator, body: { integrationId: "nope", identityRef: "nurse.compliant", deviceRef: "ipad-ward-01" } });
  check("app-workflows unknown integration → 404", gateUnknown.status === 404);

  // ── Reconciliation: which decision wins after a partition ──────────────────
  //
  // The wire arm of `reconcileDecisions`. The cases below are the ones a wire
  // surface can get wrong that the library proof cannot see: a route that
  // defaults the two provenance booleans, a route that truncates an oversized
  // set, and a route that treats a posed bound with no stated ages as no bound.
  const prov = (over = {}) => ({
    policyVersion: 1,
    evaluatedOffline: false,
    policyKnownSuperseded: false,
    ...over,
  });

  // The headline: an offline device holding the NEWER policy says allow; the
  // connected control plane said deny. The deny stands.
  const partitioned = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: [
        { id: "cloud", outcome: "deny", provenance: prov({ policyVersion: 7, coreNormalizationVersion: 2 }) },
        { id: "device", outcome: "allow", provenance: prov({ policyVersion: 8, coreNormalizationVersion: 2, evaluatedOffline: true }) },
      ],
    },
  });
  check("reconcile: offline authority cannot relax a connected deny",
    partitioned.status === 200 && partitioned.json?.reconciliation?.outcome === "deny");
  check("reconcile: the veto is named in the response",
    partitioned.json?.reconciliation?.reasonCodes?.includes("OFFLINE_AUTHORITY_CANNOT_RELAX") === true);
  check("reconcile: the device is still reported as the provenance authority",
    JSON.stringify(partitioned.json?.reconciliation?.authorityIds) === JSON.stringify(["device"]));

  // The un-stick path — the same shape with the authority CONNECTED.
  const unstuck = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: [
        { id: "stale-device", outcome: "deny", provenance: prov({ policyVersion: 7, coreNormalizationVersion: 2 }) },
        { id: "cloud", outcome: "allow", provenance: prov({ policyVersion: 8, coreNormalizationVersion: 2 }) },
      ],
    },
  });
  check("reconcile: a connected newer policy DOES relax a stale deny",
    unstuck.json?.reconciliation?.outcome === "allow" &&
    unstuck.json?.reconciliation?.reasonCodes?.includes("NEWER_PROVENANCE_RELAXED_STALE_DECISION") === true);

  // Order-independence, over the wire rather than in-process: the same set sent
  // in the reverse order must produce the same answer.
  const reversed = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: [
        { id: "device", outcome: "allow", provenance: prov({ policyVersion: 8, coreNormalizationVersion: 2, evaluatedOffline: true }) },
        { id: "cloud", outcome: "deny", provenance: prov({ policyVersion: 7, coreNormalizationVersion: 2 }) },
      ],
    },
  });
  check("reconcile: reversing the record order does not move the answer",
    JSON.stringify(reversed.json?.reconciliation) === JSON.stringify(partitioned.json?.reconciliation));

  // THE ROUTE MUST NOT DEFAULT EITHER PROVENANCE BOOLEAN. A `?? false` in the
  // parser would turn each of these into a 200, and the request that was
  // silently completed would be indistinguishable from an honest one.
  const noOffline = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: { records: [{ id: "x", outcome: "allow", provenance: { policyVersion: 1, policyKnownSuperseded: false } }] },
  });
  check("reconcile: an omitted evaluatedOffline is a 400, not an 'online'", noOffline.status === 400);
  const noSuperseded = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: { records: [{ id: "x", outcome: "allow", provenance: { policyVersion: 1, evaluatedOffline: false } }] },
  });
  check("reconcile: an omitted policyKnownSuperseded is a 400, not a 'current'", noSuperseded.status === 400);

  // A posed bound with NO stated ages expires every offline record — it does not
  // quietly become "no bound".
  const unstated = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: [{ id: "device", outcome: "allow", provenance: prov({ policyVersion: 8, coreNormalizationVersion: 2, evaluatedOffline: true }) }],
      standingBound: { maxStandingSeconds: 3600 },
    },
  });
  check("reconcile: a bound with no stated ages expires the offline record",
    unstated.json?.reconciliation?.outcome === "step_up" &&
    unstated.json?.reconciliation?.reasonCodes?.includes("OFFLINE_STANDING_AGE_UNSTATED") === true);

  // Refusals the route owns rather than the library.
  const empty = await req("POST", "/v1/decisions/reconcile", { token: KEYS.operator, body: { records: [] } });
  check("reconcile: an empty record set is refused, not defaulted", empty.status === 400);
  const notArray = await req("POST", "/v1/decisions/reconcile", { token: KEYS.operator, body: { records: "two" } });
  check("reconcile: a non-array records field is a 400", notArray.status === 400);
  const oversized = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: Array.from({ length: 65 }, (_, i) => ({
        id: `r${i}`, outcome: "allow", provenance: prov({ policyVersion: 1, coreNormalizationVersion: 1 }),
      })),
    },
  });
  check("reconcile: an oversized set is REFUSED rather than truncated", oversized.status === 400);
  const atCap = await req("POST", "/v1/decisions/reconcile", {
    token: KEYS.operator,
    body: {
      records: Array.from({ length: 64 }, (_, i) => ({
        id: `r${i}`, outcome: "allow", provenance: prov({ policyVersion: 1, coreNormalizationVersion: 1 }),
      })),
    },
  });
  check("reconcile: a set exactly at the cap is accepted (the bound is not off by one)",
    atCap.status === 200 && atCap.json?.reconciliation?.considered === 64);

  // Registration ORDER, not just registration: `/v1/keys` sits deliberately ABOVE
  // the auth guard, so a new route added in the wrong place would be served
  // unauthenticated and nothing else in this suite would notice.
  const unauthed = await req("POST", "/v1/decisions/reconcile", {
    body: { records: [{ id: "x", outcome: "allow", provenance: prov() }] },
  });
  check("reconcile: sits BELOW the auth guard (no token → 401)", unauthed.status === 401);

  // Reconciliation stores nothing — the decision list is unchanged by all of the above.
  const afterReconcile = await req("GET", "/v1/decisions", { token: KEYS.operator });
  check("reconcile: minted no decision record (the route stores nothing)",
    afterReconcile.status === 200 && Array.isArray(afterReconcile.json?.decisions));
  check("decision list: without a database it says it came from memory",
    afterReconcile.json?.source === "memory" && afterReconcile.json?.total === afterReconcile.json?.decisions?.length);

  // A step_up keeps its high-assurance actions held — the product API never
  // releases them from a request-supplied signal (real completion requires a
  // hardware-backed WebAuthn assertion; see docs/EMBEDDED_UX_PRINCIPLE.md).
  const bcmaHeld = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.operator,
    body: { integrationId: "bcma", identityRef: "nurse.baseline_drift", deviceRef: "ipad-ward-06" },
  });
  check("app-workflows BCMA baseline-drift → step_up, controlled admin held",
    bcmaHeld.json?.decision?.outcome === "step_up" &&
    bcmaHeld.json?.plan?.actions?.find((a) => a.key === "controlled.administer")?.disposition === "step_up");

  // Retail + industrial now gate LIVE against their own seeded tenants (not
  // catalog-only): the POS and MES/SCADA-HMI catalogs run a real decision.
  const posGate = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.vero,
    body: { integrationId: "restricted-sale", identityRef: "cashier.compliant", deviceRef: "pos-station-01" },
  });
  check("app-workflows retail (Vero) restricted-sale → 200 allow", posGate.status === 200 && posGate.json?.decision?.outcome === "allow");
  check("app-workflows: retail age-restricted approval is assist, not auto (sensitive)",
    posGate.json?.plan?.actions?.find((a) => a.key === "agerestricted.approve")?.disposition === "assist");
  const mesGate = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.forge,
    body: { integrationId: "mes-scada", identityRef: "operator.baseline_drift", deviceRef: "hmi-panel-06" },
  });
  check("app-workflows industrial (Forge) MES baseline-drift → step_up, interlock bypass held",
    mesGate.json?.decision?.outcome === "step_up" &&
    mesGate.json?.plan?.actions?.find((a) => a.key === "interlock.bypass")?.disposition === "step_up");

  // Data-center / NOC now gates LIVE against its own seeded tenant (Orion),
  // completing the six-vertical story: uptime-affecting actions are held.
  const nocGate = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.orion,
    body: { integrationId: "network-config", identityRef: "noc.compliant", deviceRef: "noc-console-01" },
  });
  check("app-workflows data-center (Orion) network-config → 200 allow", nocGate.status === 200 && nocGate.json?.decision?.outcome === "allow");
  check("app-workflows: NOC config push is assist, not auto (uptime-critical)",
    nocGate.json?.plan?.actions?.find((a) => a.key === "config.push")?.disposition === "assist");
  const powerGate = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.orion,
    body: { integrationId: "power-pdu", identityRef: "noc.noncompliant", deviceRef: "noc-console-02" },
  });
  check("app-workflows: NOC power-cycle blocked under restriction (non-compliant console)",
    powerGate.json?.decision?.outcome === "restrict" &&
    powerGate.json?.plan?.actions?.find((a) => a.key === "rack.powercycle")?.disposition === "blocked");

  // ── validation error ────────────────────────────────────────────────────
  const badBody = await req("POST", "/v1/decisions/evaluate", { token: KEYS.operator, body: { identityRef: "x" } });
  check("missing fields → 400", badBody.status === 400);

  // AN EMPTY BINDING IS NOT A BINDING, and it is refused AT THE BOUNDARY — not only
  // by the core behind it. `parseEvaluate` used to accept `""` for all three refs on
  // a `typeof === "string"` test; the core's validateRequest still 400'd, so this was
  // never a live fail-open, but a boundary that accepts a shape it cannot bind to
  // anything is one refactor away from being the only check that was there.
  // Whitespace counts as empty — a ref of " " names no identity, device or workflow.
  //
  // The assertion is on the BOUNDARY's message, not merely on 400: the core's
  // validateRequest refuses the same bodies with `Field "identityRef" is required…`,
  // so a status-only check passes with the boundary guard deleted and proves nothing
  // about the layer this row is about.
  const BOUNDARY_REFUSAL = /required non-empty strings/;
  for (const [label, body] of [
    ["identityRef", { identityRef: "", deviceRef: "dev_ward_01", workflowKey: "ehr_access" }],
    ["deviceRef", { identityRef: "user_nurse_01", deviceRef: "", workflowKey: "ehr_access" }],
    ["workflowKey", { identityRef: "user_nurse_01", deviceRef: "dev_ward_01", workflowKey: "" }],
    ["whitespace identityRef", { identityRef: "   ", deviceRef: "dev_ward_01", workflowKey: "ehr_access" }],
  ]) {
    const ev = await req("POST", "/v1/decisions/evaluate", { token: KEYS.operator, body });
    check(`evaluate with an empty ${label} → 400 AT THE BOUNDARY (an empty binding is not a binding)`,
      ev.status === 400 && ev.json?.error === "validation" && BOUNDARY_REFUSAL.test(ev.json?.message ?? ""));
    const az = await req("POST", "/v1/authorize", { token: KEYS.operator, body });
    check(`authorize with an empty ${label} → 400 — the SAME parse, so both routes refuse`,
      az.status === 400 && az.json?.error === "validation" && BOUNDARY_REFUSAL.test(az.json?.message ?? ""));
  }

  // ── evidence + integrity ────────────────────────────────────────────────
  const evidence = await req("GET", `/v1/decisions/${allowId}/evidence`, { token: KEYS.operator });
  check("evidence fetch → 200", evidence.status === 200);
  check("evidence snapshot verifies", evidence.json?.verified === true);

  // ── simulate stale decision against v2 → restrict ───────────────────────
  const sim = await req("POST", `/v1/decisions/${staleId}/simulate`, {
    token: KEYS.operator,
    body: { policyVersionId: "pol_tenant_northwind_shared_device_v2" },
  });
  check("simulate → 200", sim.status === 200);
  check("stale decision escalates to restrict under v2", sim.json?.simulation?.simulatedOutcome === "restrict" && sim.json?.simulation?.changed === true);

  // ── resolution assistant ────────────────────────────────────────────────
  const resolution = await req("GET", `/v1/decisions/${staleId}/resolution`, { token: KEYS.operator });
  check("resolution plan → 200", resolution.status === 200);
  check("stale decision is self-service", resolution.json?.resolution?.path === "self_service" && resolution.json?.resolution?.autoResolvable === true);
  const resolve = await req("POST", `/v1/decisions/${staleId}/resolve`, { token: KEYS.operator });
  check("resolve simulation → 200", resolve.status === 200);
  check("simulated resolution reaches allow", resolve.json?.simulation?.resolved === true && resolve.json?.simulation?.projectedOutcome === "allow");

  // ── metrics ─────────────────────────────────────────────────────────────
  const metrics = await req("GET", "/v1/metrics", { token: KEYS.operator });
  check("metrics → 200", metrics.status === 200);
  check("metrics count all evaluations", (metrics.json?.metrics?.totalDecisions ?? 0) >= 3);
  check("metrics report p95 latency", typeof metrics.json?.metrics?.p95LatencyMs === "number");
  // The WINDOW the numbers were computed over. On the default server nothing has
  // been evicted, so this is the honest "you are seeing everything" half; the
  // capped half is proven on its own server below (PORT8), because reaching the
  // 5,000 default here would cost 5,000 evaluates a run.
  check("metrics carry a window naming what they were computed over",
    typeof metrics.json?.metrics?.window?.decisionsConsidered === "number" &&
    typeof metrics.json?.metrics?.window?.maxPerTenant === "number");
  check("metrics window: an uncapped server reports capped=false", metrics.json?.metrics?.window?.capped === false);
  check("metrics window: decisionsConsidered agrees with totalDecisions",
    metrics.json?.metrics?.window?.decisionsConsidered === metrics.json?.metrics?.totalDecisions);

  // ── audit chain ─────────────────────────────────────────────────────────
  const audit = await req("GET", "/v1/audit", { token: KEYS.owner });
  check("audit → 200", audit.status === 200);
  check("audit chain is verified", audit.json?.chain?.valid === true);

  const auditByOperator = await req("GET", "/v1/audit", { token: KEYS.operator });
  check("operator cannot read audit (403)", auditByOperator.status === 403);

  // ── policy tests + versions ─────────────────────────────────────────────
  const tests = await req("GET", "/v1/policies/pol_tenant_northwind_shared_device/tests", { token: KEYS.owner });
  check("policy tests pass", tests.status === 200 && tests.json?.passed === true);

  // ── security hardening: untrusted policy rules are validated (no deferred DoS)
  const malformedRule = await req("POST", "/v1/policies/pol_tenant_northwind_shared_device/versions", {
    token: KEYS.owner,
    body: { rules: [{ id: "x", description: "d", outcome: "allow", reasonCode: "R", severity: "low" }] },
  });
  check("malformed policy rule (no match) → 400 not 500", malformedRule.status === 400);

  const badField = await req("POST", "/v1/policies/pol_tenant_northwind_shared_device/versions", {
    token: KEYS.owner,
    body: { rules: [{ id: "x", description: "d", match: [{ field: "notAField", equals: true }], outcome: "allow", reasonCode: "R", severity: "low" }] },
  });
  check("policy rule with unknown condition field → 400", badField.status === 400);

  // A deeply-nested rules payload is rejected as a client error, never a 500.
  let nested = 0;
  for (let i = 0; i < 400; i++) nested = [nested];
  const deepRules = await req("POST", "/v1/policies/pol_tenant_northwind_shared_device/versions", {
    token: KEYS.owner,
    body: { rules: [{ id: "x", description: "d", match: nested, outcome: "allow", reasonCode: "R", severity: "low" }] },
  });
  check("deeply-nested rules payload → 4xx not 500", deepRules.status >= 400 && deepRules.status < 500);

  // A valid authored draft still activates and evaluates cleanly afterwards.
  // Capture the currently-active version so we can restore it — activating a
  // new version is global state and later assertions depend on the seed policy.
  const policiesBefore = await req("GET", "/v1/policies", { token: KEYS.owner });
  const sharedPolicy = (policiesBefore.json?.policies ?? []).find(
    (p) => p.id === "pol_tenant_northwind_shared_device",
  );
  const originalActiveVersionId = sharedPolicy?.activeVersionId;

  const goodDraft = await req("POST", "/v1/policies/pol_tenant_northwind_shared_device/versions", {
    token: KEYS.owner,
    body: { rules: [{ id: "sec-rule", description: "d", match: [{ field: "deviceManaged", equals: false }], outcome: "restrict", reasonCode: "SEC", severity: "high" }] },
  });
  check("valid authored policy draft → 201", goodDraft.status === 201);
  const activateGood = await req("POST", `/v1/policies/pol_tenant_northwind_shared_device/versions/${goodDraft.json?.version?.id}/activate`, { token: KEYS.owner });
  check("valid draft activates → 200", activateGood.status === 200);
  const postActivateEval = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("evaluation after activating a validated draft still succeeds (no brick)", postActivateEval.status === 200);

  // Restore the seed policy so downstream assertions see the original engine.
  if (originalActiveVersionId) {
    await req("POST", `/v1/policies/pol_tenant_northwind_shared_device/versions/${originalActiveVersionId}/activate`, { token: KEYS.owner });
  }

  // Malformed JSON body is a client error (400), not a server fault (500).
  const brokenJson = await fetch(`${BASE}/v1/decisions/evaluate`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
    body: "{ not valid json",
  });
  check("malformed JSON body → 400 not 500", brokenJson.status === 400);

  // ── connectors (posture + DockBridge custody) ───────────────────────────
  const connectors = await req("GET", "/v1/connectors", { token: KEYS.owner });
  check("connectors listed", connectors.status === 200 && Array.isArray(connectors.json?.connectors));
  check("dockbridge custody connector present", (connectors.json?.connectors ?? []).some((c) => c.kind === "dockbridge-custody"));

  // Overdue-custody decision carries the dock state and is self-service.
  const overdue = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.overdue", deviceRef: "ipad-loan-01", workflowKey: "clinical-session" },
  });
  check("overdue custody → restrict", overdue.json?.decision?.outcome === "restrict");
  const overdueRes = await req("GET", `/v1/decisions/${overdue.json?.decision?.decisionId}/resolution`, { token: KEYS.operator });
  check("overdue return is self-service", overdueRes.json?.resolution?.path === "self_service");

  // ── security-baseline (CIS/hardening) posture as a decision dimension ─────
  const baselineDrift = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.baseline_drift", deviceRef: "ipad-ward-06", workflowKey: "clinical-session" },
  });
  check("baseline drift → step_up", baselineDrift.json?.decision?.outcome === "step_up");
  check("baseline drift reason surfaced", (baselineDrift.json?.decision?.reasonCodes ?? []).includes("BASELINE_DRIFTED"));
  const driftId = baselineDrift.json?.decision?.decisionId;
  const driftEvidence = await req("GET", `/v1/decisions/${driftId}/evidence`, { token: KEYS.operator });
  check("baseline state is exposed in decision evidence", driftEvidence.json?.evidence?.evidence?.baselineCompliance === "drifted");
  const driftRes = await req("GET", `/v1/decisions/${driftId}/resolution`, { token: KEYS.operator });
  // Northwind runs policy V3 (#263, DR-071): this fixture carries no badge read, so
  // BADGE_NOT_PRESENT joins the drift and has no self-service step. The drift's own
  // step stays self-service; the missing badge escalates the plan to a person.
  const driftSteps = driftRes.json?.resolution?.steps ?? [];
  check("baseline drift is self-service (re-apply hardening profile)",
    driftSteps.some((s) => s.reasonCode === "BASELINE_DRIFTED" && s.audience === "worker" && s.resolutionClass === "auto_proposed"));
  check("baseline drift with no badge read escalates the missing badge (V3, fail-closed)",
    driftRes.json?.resolution?.path === "escalation" && (driftRes.json?.resolution?.unresolvedCodes ?? []).includes("BADGE_NOT_PRESENT"));

  // ── badge-reader case: identity↔device binding as a decision dimension ────
  const badgeOut = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.badge_removed", deviceRef: "ipad-badge-01", workflowKey: "clinical-session" },
  });
  check("badge withdrawn → restrict", badgeOut.json?.decision?.outcome === "restrict");
  check("badge-removed reason surfaced", (badgeOut.json?.decision?.reasonCodes ?? []).includes("BADGE_REMOVED"));
  const badgeId = badgeOut.json?.decision?.decisionId;
  const badgeEvidence = await req("GET", `/v1/decisions/${badgeId}/evidence`, { token: KEYS.operator });
  check("badge binding is exposed in decision evidence", badgeEvidence.json?.evidence?.evidence?.badgeBinding === "removed");
  const badgeRes = await req("GET", `/v1/decisions/${badgeId}/resolution`, { token: KEYS.operator });
  check("badge withdrawn is self-service (re-insert badge)", badgeRes.json?.resolution?.path === "self_service");
  const badgeForced = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.badge_forced", deviceRef: "ipad-badge-02", workflowKey: "clinical-session" },
  });
  check("badge forced removal → deny", badgeForced.json?.decision?.outcome === "deny" && (badgeForced.json?.decision?.reasonCodes ?? []).includes("BADGE_FORCED_REMOVAL"));

  // ── SmartDock: the embedded dock's own hardware state drives decisions ────
  const dockFaulted = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.dock_faulted", deviceRef: "ipad-dock-01", workflowKey: "clinical-session" },
  });
  check("faulted SmartDock → restrict", dockFaulted.json?.decision?.outcome === "restrict");
  check("dock-faulted reason surfaced", (dockFaulted.json?.decision?.reasonCodes ?? []).includes("DOCK_FAULTED"));
  const dockFaultedId = dockFaulted.json?.decision?.decisionId;
  const dockEvidence = await req("GET", `/v1/decisions/${dockFaultedId}/evidence`, { token: KEYS.operator });
  check("dock hardware state is exposed in decision evidence", dockEvidence.json?.evidence?.evidence?.dockState === "faulted");
  const dockOffline = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.operator,
    body: { identityRef: "nurse.dock_offline", deviceRef: "ipad-dock-02", workflowKey: "clinical-session" },
  });
  check("offline SmartDock → step-up", dockOffline.json?.decision?.outcome === "step_up" && (dockOffline.json?.decision?.reasonCodes ?? []).includes("DOCK_OFFLINE"));
  const smartdockConnectors = await req("GET", "/v1/connectors", { token: KEYS.owner });
  check("embedded SmartDock connector is present", (smartdockConnectors.json?.connectors ?? []).some((c) => c.ingestionMode === "embedded_smartdock"));

  // ── connector + webhooks ────────────────────────────────────────────────
  const deliveries = await req("GET", "/v1/webhooks/deliveries", { token: KEYS.owner });
  check("webhook deliveries listed", deliveries.status === 200 && Array.isArray(deliveries.json?.deliveries));
  check("some deliveries succeeded", (deliveries.json?.deliveries ?? []).some((d) => d.status === "delivered"));

  // ── remediation: approval-gated, simulated ──────────────────────────────
  const remediation = await req("GET", "/v1/remediation", { token: KEYS.operator });
  check("remediation listed", remediation.status === 200 && Array.isArray(remediation.json?.actions));
  const pending = (remediation.json?.actions ?? []).find((a) => a.status === "requires_approval");
  check("a pending remediation exists", Boolean(pending));
  check("remediation is approval-required and simulated", pending?.approvalRequired === true && pending?.simulatedOnly === true);

  if (pending) {
    const denyApprove = await req("POST", `/v1/remediation/${pending.id}/approve`, { token: KEYS.operator });
    check("operator cannot approve remediation (403)", denyApprove.status === 403);

    const approve = await req("POST", `/v1/remediation/${pending.id}/approve`, { token: KEYS.owner });
    check("owner approves remediation (200)", approve.status === 200);
    check("approval is simulated only", approve.json?.action?.status === "approved_simulated");
  }

  // ── RBAC + cross-tenant isolation ───────────────────────────────────────
  const auditorEval = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.auditor,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("auditor cannot evaluate (403)", auditorEval.status === 403);

  const crossTenant = await req("GET", `/v1/decisions/${allowId}`, { token: KEYS.atlas });
  check("cross-tenant read is 404", crossTenant.status === 404);

  const atlasEval = await req("POST", "/v1/decisions/evaluate", {
    token: KEYS.atlas,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  check("atlas key cannot resolve northwind subjects (404)", atlasEval.status === 404);

  // ── DDM (macOS 27) — enforcement-currency fail-safe ──────────────────────
  // Telemetry UP: an unreadable count is a malformed report, never a measured zero.
  const telBad = await req("POST", "/cp/v1/telemetry", { body: { nodeId: "edge_nw_general", windowMins: 60, decisions: "many", allow: 1, stepUp: 0, restrict: 0, deny: 0 } });
  check("telemetry with a non-numeric count → 400 naming the field (not ingested as zero)", telBad.status === 400 && /decisions/.test(telBad.json?.message ?? ""));
  const telMissing = await req("POST", "/cp/v1/telemetry", { body: { nodeId: "edge_nw_general", windowMins: 60, decisions: 3, allow: 1, stepUp: 1, restrict: 1 } });
  check("telemetry with a MISSING count → 400 naming the field", telMissing.status === 400 && /deny/.test(telMissing.json?.message ?? ""));
  const telOk = await req("POST", "/cp/v1/telemetry", { body: { nodeId: "edge_nw_general", windowMins: 60, decisions: 3, allow: 1, stepUp: 1, restrict: 1, deny: 0 } });
  check("telemetry with every count readable → 200 ingested (the two refusals above are not the route being closed)", telOk.status === 200 && telOk.json?.ingested !== undefined);
  const telUnknown = await req("POST", "/cp/v1/telemetry", { body: { nodeId: "node-test", windowMins: 60, decisions: 3, allow: 1, stepUp: 1, restrict: 1, deny: 0 } });
  check("telemetry from a nodeId that is not a seeded edge node → 404, not ingested", telUnknown.status === 404 && telUnknown.json?.error === "not_found");
  const telHuge = await req("POST", "/cp/v1/telemetry", { body: { nodeId: "x".repeat(60000), windowMins: 60, decisions: 3, allow: 1, stepUp: 1, restrict: 1, deny: 0 } });
  check("telemetry with a 60,000-character nodeId → 404 (no unbounded growth)", telHuge.status === 404);
  const ddm = await req("GET", "/cp/v1/ddm");
  check("ddm surfaces update-enforcement currency + a dead-enforcement count", ddm.status === 200 && typeof ddm.json?.summary?.enforcementDead === "number" && ddm.json.summary.enforcementDead >= 1);
  const deadEnf = (ddm.json?.signals ?? []).find((s) => s.enforcementCurrency === "dead");
  check("ddm: a device with dead update enforcement raises step-up (not trusted as patched)", deadEnf && deadEnf.assurance === "raise_step_up");

  // ── Fleet MDM (osquery) — fixture host posture, fail-closed assurance ──────
  // Contract coverage for GET /cp/v1/fleet-mdm: without this the route could change its
  // serialized shape or disappear while every deterministic gate stayed green, and the
  // native client silently degrades a failure to an empty Fleet view (review finding).
  const fleetMdm = await req("GET", "/cp/v1/fleet-mdm");
  check("fleet-mdm returns normalized host posture: summary.hosts + a signals row per host", fleetMdm.status === 200 && typeof fleetMdm.json?.summary?.hosts === "number" && Array.isArray(fleetMdm.json?.signals) && fleetMdm.json.signals.length === fleetMdm.json.summary.hosts);
  check("fleet-mdm: only the fully-healthy+supervised host is 'standard' — every weak/unsupervised host raises assurance", (fleetMdm.json?.summary?.raiseStepUp ?? 0) >= 1 && (fleetMdm.json?.signals ?? []).filter((s) => s.assurance === "standard").length === (fleetMdm.json.summary.hosts - fleetMdm.json.summary.raiseStepUp));
  const unsupervisedHost = (fleetMdm.json?.signals ?? []).find((s) => s.enforceable === false);
  check("fleet-mdm: an unenforceable (unsupervised) host raises step-up, never trusted as standard", unsupervisedHost && unsupervisedHost.assurance === "raise_step_up");
  // ── self-audit: the plain-language administrative health surface ─────────
  const selfAudit = await req("GET", "/cp/v1/self-audit");
  check("self-audit responds 200 with plain + report + proposedHeals",
    selfAudit.status === 200 && !!selfAudit.json?.plain && !!selfAudit.json?.report && Array.isArray(selfAudit.json?.proposedHeals));
  check("self-audit fixture snapshot reads as the all-clear 'just works' state",
    selfAudit.json?.plain?.allClear === true && selfAudit.json?.plain?.headline === "Everything is working." && selfAudit.json?.plain?.attentionCount === 0);
  check("self-audit healthy fixture proposes no heals (nothing to fix)",
    selfAudit.json?.proposedHeals?.length === 0);
  check("self-audit plain lines never leak an internal status enum word",
    !/\b(healthy|drifted|broken|unknown)\b/.test((selfAudit.json?.plain?.lines ?? []).map((l) => `${l.state} ${l.sentence}`).join(" ")));

  // ── reliability: SLO / error-budget for the decision plane ───────────────
  const reliability = await req("GET", "/cp/v1/reliability");
  check("reliability responds 200 with plain + report", reliability.status === 200 && !!reliability.json?.plain && !!reliability.json?.report);
  check("reliability healthy fixture is on track", reliability.json?.plain?.allOnTrack === true && reliability.json?.plain?.headline === "Reliability is on track.");
  check("reliability includes the zero-tolerance fail-closed-integrity SLO with no budget",
    (reliability.json?.report?.budgets ?? []).some((b) => b.slo?.id === "fail-closed-integrity" && b.slo?.zeroTolerance === true && b.budgetEvents === 0));
  check("reliability plain lines never leak the raw status enum",
    !/\b(healthy|at_risk|exhausted)\b/.test((reliability.json?.plain?.lines ?? []).map((l) => l.state).join(" ")));

  // ── build-the-grid control-plane surface (decision-fabric layer, live) ───
  const coverage = await req("GET", "/cp/v1/grid/coverage");
  check("grid coverage responds 200", coverage.status === 200);
  check("grid coverage handles every situation (fixture fully sourced)", coverage.json?.coverage?.coveragePct === 100);
  check("grid coverage reports sourcing (some grid-lifted)", coverage.json?.sourcing?.gridCollected > 0);

  const sourcing = await req("GET", "/cp/v1/grid/sourcing");
  check("grid sourcing responds with per-signal rows + summary", sourcing.status === 200 && Array.isArray(sourcing.json?.signals) && typeof sourcing.json?.summary?.total === "number");
  const srcSignals = sourcing.json?.signals ?? [];
  const gap = srcSignals.find((r) => r.method === "unavailable");
  check("grid sourcing surfaces a gap (unavailable → not wireable, no fidelity)", gap?.wireable === false && gap?.fidelity === "none");
  check("grid sourcing marks vendor-integrated signals high fidelity + not grid-lifted", srcSignals.filter((r) => r.method === "api" || r.method === "native").every((r) => r.fidelity === "high" && r.wireable === true && r.gridLifted === false));
  check("grid sourcing marks grid-collected as the Grid doing the lifting", srcSignals.filter((r) => r.method === "grid_collected").every((r) => r.gridLifted === true && r.wireable === true));

  // ── evidence-coverage: the design-partner artifact ──────────────────────────
  const covEmpty = await req("GET", "/cp/v1/grid/evidence-coverage");
  check("evidence-coverage responds 200 with no planes declared", covEmpty.status === 200);
  check("evidence-coverage on an empty estate answers ZERO axes", covEmpty.json?.report?.answerable === 0);
  check("evidence-coverage on an empty estate reports silent holes (silence looking like health)", covEmpty.json?.report?.silentHoles > 0);
  check("evidence-coverage names the recognised planes so a 400 is actionable", Array.isArray(covEmpty.json?.knownPlanes) && covEmpty.json.knownPlanes.length > 0);

  const covWedge = await req("GET", "/cp/v1/grid/evidence-coverage?planes=identity,device_management");
  check("evidence-coverage with a declared estate answers MORE axes than the empty one", covWedge.json?.report?.answerable > covEmpty.json?.report?.answerable);
  check("evidence-coverage with a declared estate has FEWER silent holes", covWedge.json?.report?.silentHoles < covEmpty.json?.report?.silentHoles);
  check("evidence-coverage echoes the declared planes it actually used", Array.isArray(covWedge.json?.report?.declaredPlanes) && covWedge.json.report.declaredPlanes.length === 2);
  check("evidence-coverage wedge responds 200", covWedge.status === 200);
  // NOT `answerable < totalAxes` — that was a TAUTOLOGY. Two axes (workflowRiskTier,
  // criticalSignalsPresent) have no source plane at all, so `answerable` can never
  // reach 18 for ANY input; the assertion could not fail even if silentHoles were
  // hardcoded to zero. Pin the real numbers against the engine instead.
  check("evidence-coverage wedge pins the measured counts (13 answerable, 5 silent holes — #263 grades absent badges under the active seeded V3 policy; 6 → 5 when DR-075 made an unverified labor plane step up; 24 axes)", covWedge.json?.report?.answerable === 13 && covWedge.json?.report?.silentHoles === 5);
  check("evidence-coverage empty estate pins the measured hole count (13 of 24 axes — 14 until DR-075 graded shiftContext)", covEmpty.json?.report?.silentHoles === 13);
  // The `note` is prose the CLIENT receives, so a stale number in it is a published
  // contradiction, not an internal comment. It said "18" as a literal beside a
  // `totalAxes` that computes the same thing; a nineteenth axis would have shipped a
  // response arguing with itself. Pinned to the payload rather than to a number here.
  check(
    "evidence-coverage note states the SAME axis count the payload reports",
    String(covWedge.json?.note ?? "").includes(`${covWedge.json?.report?.totalAxes} decision evidence axes`),
  );
  // The three coverage buckets partition the axis table. Every surface leads with
  // `silentHoles`, which is a SUBSET of `needsInstrumentation` — so a reader given all
  // four numbers and no denominator cannot tell which ones are meant to add up.
  check(
    "evidence-coverage buckets partition the axis total, and silentHoles is a subset of the dark ones",
    covWedge.json?.report?.answerable +
      covWedge.json?.report?.needsInstrumentation +
      covWedge.json?.report?.notSourced ===
      covWedge.json?.report?.totalAxes &&
      covWedge.json?.report?.silentHoles <= covWedge.json?.report?.needsInstrumentation,
  );

  // REPEATED PARAMS ARE THE OTHER STANDARD SERIALISATION AND MUST NOT BE DROPPED.
  // Express hands these back as an array; the first draft coerced that to undefined
  // and returned a full empty-estate report attributed to a two-plane estate.
  const covRepeated = await req("GET", "/cp/v1/grid/evidence-coverage?planes=identity&planes=device_management");
  check("evidence-coverage accepts repeated ?planes= params (200)", covRepeated.status === 200);
  check("evidence-coverage repeated params match the comma form EXACTLY — no silent drop", covRepeated.json?.report?.answerable === covWedge.json?.report?.answerable && covRepeated.json?.report?.silentHoles === covWedge.json?.report?.silentHoles);
  check("evidence-coverage repeated params are NOT read as an empty estate", covRepeated.json?.report?.answerable > covEmpty.json?.report?.answerable);

  // AN UNRECOGNISED PLANE IS REFUSED, NOT DROPPED. Dropping it would understate what
  // the estate can answer, and the prospect could never catch that error.
  const covBad = await req("GET", "/cp/v1/grid/evidence-coverage?planes=identity,teleportation");
  check("evidence-coverage REFUSES an unrecognised plane (400)", covBad.status === 400);
  check("evidence-coverage names the offending plane rather than silently ignoring it", String(covBad.json?.message ?? "").includes("teleportation"));
  check("evidence-coverage 400 still lists the valid planes", Array.isArray(covBad.json?.knownPlanes) && covBad.json.knownPlanes.length > 0);

  const gridConfig = await req("GET", "/cp/v1/grid/config");
  check("grid config validates clean", gridConfig.status === 200 && gridConfig.json?.valid === true);
  check("grid config warns on the unwired gap signal (surfaced, not blocking)", (gridConfig.json?.summary?.warnings ?? 0) >= 1);
  check("grid config surfaces a governance scorecard (ownership + accountability)", typeof gridConfig.json?.governance?.workflows === "number" && gridConfig.json.governance.owned === gridConfig.json.governance.workflows && gridConfig.json.governance.complete === true);
  check("grid config workflows carry owner + accountable governance fields", (gridConfig.json?.config?.workflows ?? []).every((w) => "owner" in w && "accountable" in w));
  check("grid config returns the declarative artifact (signals + workflows + situations)", Array.isArray(gridConfig.json?.config?.signals) && gridConfig.json.config.signals.length > 0 && Array.isArray(gridConfig.json?.config?.workflows) && gridConfig.json.config.workflows.length > 0 && Array.isArray(gridConfig.json?.config?.situations));
  check("grid config workflows carry required signals + approval-gated actions", (gridConfig.json?.config?.workflows ?? []).every((w) => Array.isArray(w.requiredSignals) && Array.isArray(w.actions) && w.actions.every((a) => typeof a.approval === "string")));

  const provisioning = await req("GET", "/cp/v1/grid/provisioning");
  check("provisioning plan is simulated (nothing auto-applies)", provisioning.status === 200 && provisioning.json?.plan?.willApplyAnything === false && provisioning.json?.plan?.matched === true);
  check("provisioning surfaces the recording + its validation", provisioning.json?.recordingValid === true && Array.isArray(provisioning.json?.issues));
  check("provisioning exposes preset devices for the Designer preview", Array.isArray(provisioning.json?.devices) && provisioning.json.devices.length >= 2);
  const provMatch = await req("GET", "/cp/v1/grid/provisioning?serial=CLIN-00042");
  check("provisioning matches a device with the recording's serial prefix", provMatch.json?.plan?.matched === true && provMatch.json?.plan?.steps?.length > 0);
  const provNoMatch = await req("GET", "/cp/v1/grid/provisioning?serial=WARE-88120");
  check("provisioning never touches a non-matching device (fail-safe)", provNoMatch.json?.plan?.matched === false && provNoMatch.json?.plan?.steps?.length === 0 && provNoMatch.json?.plan?.willApplyAnything === false);
  const provProto = await req("GET", "/cp/v1/grid/provisioning?serial=constructor");
  check("provisioning serial lookup is prototype-safe (constructor is an ad-hoc, non-matching device)", provProto.status === 200 && provProto.json?.device?.serial === "constructor" && provProto.json?.plan?.matched === false);

  const resilience = await req("GET", "/cp/v1/apps/resilience");
  check("app resilience rollup responds with a fleet", resilience.status === 200 && typeof resilience.json?.fleet?.total === "number");
  const resApps = resilience.json?.fleet?.apps ?? [];
  const phiBlocked = resApps.find((a) => a.appId === "billing");
  // Endpoint-level fail-safe: a PHI app in outage with a fallback but NO safety
  // nets is blocked, never a workaround. (The general "PHI never on a fallback
  // without nets, at any availability" invariant is pinned by proof:app-resilience;
  // the response shape here doesn't carry handlesPhi, so we assert the concrete
  // blocked case rather than a shape-fragile all-fallbacks predicate.)
  check("app resilience blocks a PHI app in outage with no safety nets (fail-safe)", phiBlocked?.mode === "blocked_no_fallback" && phiBlocked?.canProceed === false && phiBlocked?.requiredSafetyNets?.length === 0);
  check("app resilience surfaces a per-app reason", resApps.length > 0 && resApps.every((a) => typeof a.reason === "string" && a.reason.length > 0));

  // ── step-up completion: real WebAuthn ceremony, fail-closed everywhere ────
  // The one path that may release a held step_up action: enroll → challenge →
  // genuinely-signed ES256 assertion (UV set) → verify → re-plan. Everything
  // else — no enrollment, tampered signature, replayed challenge, request-body
  // flags, cross-tenant credentials — must hold or 403, never release.
  const authenticator = makeStepUpAuthenticator("localhost", "http://localhost:3000");

  // Route-level audit rows are witnessed at /metrics (the ledger has no HTTP route; see
  // "admin actions leave an audit trail" below). The webauthn lib's OWN rows are not
  // counted there, so a delta in this counter is exactly the route's refusal rows.
  const auditCount = async (eventType) => {
    const text = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
    // A plain prefix match, no regex built from the event name: nothing to escape.
    const prefix = `signalgrid_audit_events_total{event_type="${eventType}"} `;
    const line = text.split("\n").find((l) => l.startsWith(prefix));
    return line ? Number(line.slice(prefix.length)) : 0;
  };
  const suIdentity = "nurse.baseline_drift";
  const suDevice = "ipad-ward-06";

  // Fail-closed before enrollment: no credential ⇒ no challenge.
  const noCred = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" },
  });
  check("step-up challenge without enrollment → 409 (fail closed)", noCred.status === 409);

  // NEGATIVE CONTROL (enrollment RBAC): enrolling a credential FOR an identity is an
  // operator/owner ceremony — an auditor key must be refused before any WebAuthn work.
  const auditorEnroll = await req("POST", "/v1/step-up/enroll/options", {
    token: KEYS.auditor, body: { identityRef: suIdentity },
  });
  check("auditor key cannot enroll a step-up credential (403)", auditorEnroll.status === 403);

  // Enroll.
  const enrollOpts = await req("POST", "/v1/step-up/enroll/options", {
    token: KEYS.operator, body: { identityRef: suIdentity },
  });
  check("step-up enroll options → 200 with challenge", enrollOpts.status === 200 && typeof enrollOpts.json?.challengeId === "string" && typeof enrollOpts.json?.publicKey?.challenge === "string");
  // Truthful framing (review finding): with no out-of-band secret configured, the
  // ceremony IS self-service (the role gate is satisfiable with the published demo
  // keys), and the response must say so rather than presenting a real privileged gate.
  check("enroll options carries the self-service demo note (secret unset)", typeof enrollOpts.json?.demoNote === "string" && enrollOpts.json.demoNote.includes("simulated") && enrollOpts.json.demoNote.includes("SIGNALGRID_ENROLLMENT_SECRET"));
  // Principal binding (review finding): the ceremony was minted by the OPERATOR key;
  // a different authorized principal (owner) presenting the same challengeId must be
  // refused BEFORE any WebAuthn work — and the challenge must remain unconsumed, so
  // the legitimate verify below still succeeds.
  const crossPrincipalVerify = await req("POST", "/v1/step-up/enroll/verify", {
    token: KEYS.owner,
    body: {
      identityRef: suIdentity,
      challengeId: enrollOpts.json.challengeId,
      response: authenticator.registration(enrollOpts.json.publicKey.challenge),
    },
  });
  check("a different principal cannot complete another's enrollment ceremony (403)", crossPrincipalVerify.status === 403);

  const enrollVerify = await req("POST", "/v1/step-up/enroll/verify", {
    token: KEYS.operator,
    body: {
      identityRef: suIdentity,
      challengeId: enrollOpts.json.challengeId,
      response: authenticator.registration(enrollOpts.json.publicKey.challenge),
    },
  });
  check("step-up enrollment verifies a genuine attestation", enrollVerify.status === 200 && enrollVerify.json?.enrolled === true);
  check("enrollment is attributed to the minting principal", enrollVerify.json?.enrolledByRef === "user_northwind_operator");
  check("a first enrollment is not reported as alreadyEnrolled", enrollVerify.json?.alreadyEnrolled === false);
  // Re-enrolling the SAME credential id: the ceremony verifies, the store keeps the
  // existing key, and the route says so — `enrolled: false, alreadyEnrolled: true`
  // rather than an unearned second "enrolled" (2026-09-05).
  {
    const opts2 = await req("POST", "/v1/step-up/enroll/options", { token: KEYS.operator, body: { identityRef: suIdentity } });
    const again = await req("POST", "/v1/step-up/enroll/verify", {
      token: KEYS.operator,
      body: { identityRef: suIdentity, challengeId: opts2.json?.challengeId, response: authenticator.registration(opts2.json?.publicKey?.challenge) },
    });
    check("re-enrolling an already-enrolled credential id → 200 with enrolled:false, alreadyEnrolled:true", again.status === 200 && again.json?.enrolled === false && again.json?.alreadyEnrolled === true);
  }

  // ── revocation: the missing half of enrollment (BUILD_BACKLOG.md / security
  // roster row 82) — its own identity, so revoking here cannot disturb suIdentity's
  // credential, which the challenge/verify tests below still need enrolled.
  {
    const revokeIdentity = "nurse.revoke_target";
    const rOpts = await req("POST", "/v1/step-up/enroll/options", { token: KEYS.operator, body: { identityRef: revokeIdentity } });
    const rVerify = await req("POST", "/v1/step-up/enroll/verify", {
      token: KEYS.operator,
      body: { identityRef: revokeIdentity, challengeId: rOpts.json?.challengeId, response: authenticator.registration(rOpts.json?.publicKey?.challenge) },
    });
    const credentialId = rVerify.json?.credentialId;
    check("revoke fixture enrolled a credential to revoke", rVerify.status === 200 && typeof credentialId === "string");
    // Revocation is audited like enrollment is; /v1/audit here is the core's in-memory
    // chain, so the row is witnessed by the counter beside the route's appendAuditRecord.
    const revokedAudited = async () => {
      const text = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
      const m = text.match(/signalgrid_audit_events_total\{event_type="security\.webauthn\.revoked"\} (\d+)/);
      return m ? Number(m[1]) : 0;
    };
    const revokedBefore = await revokedAudited();

    // NEGATIVE CONTROL (revocation RBAC): same privilege as enrolling — an auditor
    // key must be refused before any store work happens.
    const auditorRevoke = await req("POST", "/v1/step-up/enroll/revoke", {
      token: KEYS.auditor, body: { identityRef: revokeIdentity, credentialId },
    });
    check("auditor key cannot revoke a step-up credential (403)", auditorRevoke.status === 403);

    // Validation: both fields are required.
    const missingField = await req("POST", "/v1/step-up/enroll/revoke", { token: KEYS.operator, body: { identityRef: revokeIdentity } });
    check("revoke without credentialId → 400 (validation)", missingField.status === 400);

    // Revoking a credential id that was never enrolled is fail-closed and idempotent:
    // a normal 200 with revoked:false, never a 404 that would let a caller
    // distinguish "wrong id" from "already revoked".
    const unknownCred = await req("POST", "/v1/step-up/enroll/revoke", {
      token: KEYS.operator, body: { identityRef: revokeIdentity, credentialId: "cred-never-enrolled" },
    });
    check("revoking an unknown credential id → 200 with revoked:false (fail-closed, not a 404 oracle)", unknownCred.status === 200 && unknownCred.json?.revoked === false);
    check("...and a revocation that did not happen writes no security.webauthn.revoked row", (await revokedAudited()) === revokedBefore);

    // The real revoke.
    const revoke = await req("POST", "/v1/step-up/enroll/revoke", {
      token: KEYS.operator, body: { identityRef: revokeIdentity, credentialId },
    });
    check("revoking the enrolled credential → 200 with revoked:true", revoke.status === 200 && revoke.json?.revoked === true);
    check("the real revocation writes exactly one security.webauthn.revoked audit row", (await revokedAudited()) === revokedBefore + 1);

    // Effect proven end to end: a step-up challenge for this identity now fails
    // closed exactly like an identity that was never enrolled at all.
    const challengeAfterRevoke = await req("POST", "/v1/step-up/challenge", {
      token: KEYS.operator, body: { identityRef: revokeIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" },
    });
    check("step-up challenge after revocation → 409, same as never enrolled (fail closed)", challengeAfterRevoke.status === 409);

    // Revoking the same credential a second time: nothing left to remove, still
    // a fail-closed 200, never an error over an already-completed revocation.
    const revokeAgain = await req("POST", "/v1/step-up/enroll/revoke", {
      token: KEYS.operator, body: { identityRef: revokeIdentity, credentialId },
    });
    check("revoking an already-revoked credential id → 200 with revoked:false", revokeAgain.status === 200 && revokeAgain.json?.revoked === false);

    // A revoked credential stays revoked (PR #1314): the SAME authenticator, brought back
    // through a fresh enrolment ceremony, is refused — and the identity stays unenrolled.
    const reOpts = await req("POST", "/v1/step-up/enroll/options", { token: KEYS.operator, body: { identityRef: revokeIdentity } });
    const reEnrol = await req("POST", "/v1/step-up/enroll/verify", {
      token: KEYS.operator,
      body: { identityRef: revokeIdentity, challengeId: reOpts.json?.challengeId, response: authenticator.registration(reOpts.json?.publicKey?.challenge) },
    });
    check("re-enrolling a revoked credential through a fresh ceremony → 403 (it does not come back)", reEnrol.status === 403);
    const challengeAfterReEnrol = await req("POST", "/v1/step-up/challenge", {
      token: KEYS.operator, body: { identityRef: revokeIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" },
    });
    check("…and the identity is still unenrolled: a step-up challenge → 409", challengeAfterReEnrol.status === 409);
  }

  // The evaluate route must NEVER release from a request flag, even enrolled.
  const flagSmuggled = await req("POST", "/v1/app-workflows/evaluate", {
    token: KEYS.operator,
    body: { integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, stepUpSatisfied: true },
  });
  check("evaluate ignores request-body stepUpSatisfied (still held)",
    flagSmuggled.json?.decision?.outcome === "step_up" &&
    flagSmuggled.json?.plan?.actions?.find((a) => a.key === "controlled.administer")?.disposition === "step_up");

  // Tampered signature → 403, and no plan escapes with the error.
  const chalBad = await req("POST", "/v1/step-up/challenge", { token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" } });
  const tampered = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: {
      integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, actionKey: "controlled.administer",
      challengeId: chalBad.json.challengeId,
      assertion: authenticator.assertion(chalBad.json.publicKey.challenge, { tamper: true }),
    },
  });
  check("tampered assertion → 403 with no plan", tampered.status === 403 && tampered.json?.plan === undefined);

  // The genuine ceremony releases the held action.
  const chalGood = await req("POST", "/v1/step-up/challenge", { token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" } });
  check("step-up auth challenge → 200 (enrolled)", chalGood.status === 200 && typeof chalGood.json?.challengeId === "string");
  const goodAssertion = authenticator.assertion(chalGood.json.publicKey.challenge, { signCount: 2 });

  // NEGATIVE CONTROLS (challenge→action binding): the challenge above was minted for
  // (nurse.baseline_drift, bcma, ipad-ward-06). A signed gesture must release ONLY
  // that action — a different integration, identity, or device is refused BEFORE the
  // cryptographic verify, leaving the challenge unconsumed.
  const wrongIntegration = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: { integrationId: "emr-chart", identityRef: suIdentity, deviceRef: suDevice, actionKey: "controlled.administer", challengeId: chalGood.json.challengeId, assertion: goodAssertion },
  });
  check("challenge minted for bcma cannot release emr-chart (403)", wrongIntegration.status === 403 && wrongIntegration.json?.plan === undefined);
  const wrongIdentity = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: { integrationId: "bcma", identityRef: "nurse.compliant", deviceRef: suDevice, actionKey: "controlled.administer", challengeId: chalGood.json.challengeId, assertion: goodAssertion },
  });
  check("challenge minted for one identity cannot release another's action (403)", wrongIdentity.status === 403);
  const wrongDevice = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: { integrationId: "bcma", identityRef: suIdentity, deviceRef: "ipad-ward-01", actionKey: "controlled.administer", challengeId: chalGood.json.challengeId, assertion: goodAssertion },
  });
  check("challenge minted for one device cannot release another's action (403)", wrongDevice.status === 403);

  // SCOPED release (Codex finding): the challenge above was minted for
  // controlled.administer. A completion claiming a DIFFERENT action of the SAME
  // integration is refused before the cryptographic verify.
  const wrongAction = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: { integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, actionKey: "dose.override", challengeId: chalGood.json.challengeId, assertion: goodAssertion },
  });
  check("challenge minted for one action cannot release a different action of the same integration (403)", wrongAction.status === 403 && wrongAction.json?.plan === undefined);
  // An unknown action key has nothing to bind to — no challenge is minted.
  const unknownAction = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "no.such.action" },
  });
  check("challenge for an unknown action key → 404 (nothing to bind to)", unknownAction.status === 404);
  // A KNOWN action that the planner never holds is refused too (review finding). Only
  // `gatedByStepUp || sensitive` actions are held; `note.document` is standard-tier, so
  // it stays `auto` even under a step_up decision. Minting a challenge for it produced a
  // record asserting `released: true` over something that was never withheld — a
  // ceremony proving nothing, written into the audit trail as though it authorized
  // access. Rejecting at mint time is what keeps the record truthful.
  const notHeld = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "emr-chart", deviceRef: suDevice, actionKey: "note.document" },
  });
  check("challenge for a known but never-held action → 400 (it would release nothing)",
    notHeld.status === 400 && notHeld.json?.challengeId === undefined);
  // Control: the same integration's genuinely gated action still mints, so the guard
  // above rejects for being un-held rather than by rejecting emr-chart wholesale.
  const heldSameIntegration = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.operator, body: { identityRef: suIdentity, integrationId: "emr-chart", deviceRef: suDevice, actionKey: "order.place" },
  });
  check("control: a held action of the SAME integration still mints a challenge",
    heldSameIntegration.status === 200 && typeof heldSameIntegration.json?.challengeId === "string");

  // AUTHORIZATION: minting a step-up challenge is part of the action-release flow and
  // requires decision:evaluate. A read-only `auditor` (no decision:evaluate) must be
  // refused BEFORE any enrollment probe — otherwise 409-vs-200 leaks whether an
  // identity has an enrolled credential. Regression for the ECC-role review finding
  // (2026-09-01): the endpoint previously authenticated only.
  const auditorChallenge = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.auditor, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" },
  });
  check("step-up challenge refuses a read-only auditor → 403 (no decision:evaluate)",
    auditorChallenge.status === 403 && auditorChallenge.json?.challengeId === undefined);

  // AUTHORIZATION BEFORE WEBAUTHN on the COMPLETION route (backlog: "complete-step-up
  // runs WebAuthn verification before the decision:evaluate authorization check").
  // The mint sibling above refuses an auditor before touching WebAuthn; completion must
  // run the SAME check first. An auditor (decision:read, no decision:evaluate) submits
  // the legitimate holder's validly-signed assertion against the holder's pending
  // challenge. It must be refused on authorization, and because verify fetches-and-
  // deletes the challenge and advances the counter, the holder's own completion below
  // (the SAME challenge and the SAME assertion) succeeding is the proof that WebAuthn
  // was never reached. Before the fix the auditor's attempt consumed the challenge and
  // the holder got "Unknown or expired".
  const refusalsBeforeWorkflow = await auditCount("security.webauthn.step_up.failure");
  const auditorComplete = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.auditor,
    body: {
      integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, actionKey: "controlled.administer",
      challengeId: chalGood.json.challengeId, assertion: goodAssertion,
    },
  });
  check("complete-step-up refuses a read-only auditor on decision:evaluate → 403, no plan",
    auditorComplete.status === 403 && auditorComplete.json?.plan === undefined &&
    /decision:evaluate/.test(auditorComplete.json?.message ?? ""));
  check("...and the refused attempt is audited as a step-up FAILURE (refused, never success)",
    (await auditCount("security.webauthn.step_up.failure")) === refusalsBeforeWorkflow + 1);

  const completed = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: {
      integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, actionKey: "controlled.administer",
      challengeId: chalGood.json.challengeId, assertion: goodAssertion,
    },
  });
  check("the holder's challenge SURVIVED the auditor's attempt (same challenge + assertion still complete → 200)",
    completed.status === 200);
  check("verified assertion releases the BOUND action (no longer held)",
    completed.status === 200 && completed.json?.stepUp?.released === true &&
    completed.json?.stepUp?.actionKey === "controlled.administer" &&
    completed.json?.plan?.actions?.find((a) => a.key === "controlled.administer")?.disposition !== "step_up");
  // THE scoped-release invariant: the gesture was bound to controlled.administer, so
  // every OTHER gated action of the integration stays held and the plan honestly
  // remains in step_up mode. Before the fix, one gesture released them all.
  check("...and the integration's OTHER gated actions stay held (scoped, not integration-wide)",
    completed.json?.plan?.actions?.find((a) => a.key === "dose.override")?.disposition === "step_up" &&
    completed.json?.plan?.actions?.find((a) => a.key === "witness.cosign")?.disposition === "step_up" &&
    completed.json?.plan?.mode === "step_up");
  check("completion reports the webauthn method + credential", completed.json?.stepUp?.method === "webauthn" && typeof completed.json?.stepUp?.credentialId === "string");

  // Replay: the same challenge is single-use.
  const replay = await req("POST", "/v1/app-workflows/complete-step-up", {
    token: KEYS.operator,
    body: {
      integrationId: "bcma", identityRef: suIdentity, deviceRef: suDevice, actionKey: "controlled.administer",
      challengeId: chalGood.json.challengeId, assertion: goodAssertion,
    },
  });
  check("replayed challenge → 403 (single-use)", replay.status === 403);

  // Cross-tenant isolation: the credential lives under northwind's tenant key;
  // another tenant's token sees no enrollment at all.
  const stepUpCrossTenant = await req("POST", "/v1/step-up/challenge", {
    token: KEYS.atlas, body: { identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" },
  });
  check("step-up credentials are tenant-scoped (other tenant → 409)", stepUpCrossTenant.status === 409);

  // ── RUNTIME launch status: what this process is actually doing ───────────
  // Blocker 10 at runtime. The three labels lived only in scripts/launch-profile.mjs,
  // so an operator could read the INTENT and never ask the server. These assertions
  // pin the two properties that make the route worth serving: every field tracks the
  // connectors the core holds, and `enforced` is reported unreachable rather than
  // left to be inferred from an enum that lists it.
  {
    const ls = await req("GET", "/v1/launch-status", { token: KEYS.operator });
    check("launch-status → 200 with per-family rows", ls.status === 200 && Array.isArray(ls.json?.families) && ls.json.families.length > 0);
    check("launch-status: every family carries one of the three labels and a real count",
      ls.json.families.every((f) => ["enforced", "observed", "simulated"].includes(f.status) &&
        typeof f.category === "string" && Number.isInteger(f.signalsHeld) && f.signalsHeld > 0));
    check("launch-status: on the fixture demo core EVERY family reads simulated — the label tracks the connectors, not a wish",
      ls.json.families.every((f) => f.status === "simulated" && f.connectorModes.every((m) => m === "fixture")));
    check("launch-status: the three LAUNCH families are among the ones reported (the report is not scanning nothing)",
      ["device_compliance", "posture_freshness", "device_management_health"].every((c) => ls.json.families.some((f) => f.category === c)));
    check("launch-status: `enforced` is reported UNREACHABLE, with the reason, rather than left to be inferred",
      ls.json?.enforced?.reachable === false && typeof ls.json?.enforced?.because === "string" &&
      ls.json.enforced.because.length > 40 && !ls.json.families.some((f) => f.status === "enforced"));
    const lsCtx = await req("GET", "/v1/context", { token: KEYS.operator });
    check("launch-status: it agrees with the assurance posture it is derived from",
      ls.json?.process?.signalSource === lsCtx.json?.assurance?.signalSource &&
      ls.json?.process?.verdictEffect === "advisory");
    // AGGREGATE AND ANONYMOUS: no id, ref, subject or tenant may cross this surface.
    const lsText = JSON.stringify(ls.json);
    check("launch-status: the report carries no connector id, subject ref or tenant id",
      !/conn_|tenant_|dev_|id_|ipad-ward|nurse\./.test(lsText));
    // The permission is `connector:read`, which owner/operator/auditor/connector all
    // hold — so this route is readable by every seeded role, deliberately: an
    // auditor who cannot ask what the deployment is doing is an auditor who has to
    // take the answer on trust. Asserted rather than assumed, because "authorized"
    // with no assertion is indistinguishable from "unauthorized and nobody looked".
    // The anonymous case is covered by the derived 401 sweep further down.
    const lsAuditor = await req("GET", "/v1/launch-status", { token: KEYS.auditor });
    check("launch-status is readable by a read-only auditor (connector:read) — the operability answer is not owner-only",
      lsAuditor.status === 200 && Array.isArray(lsAuditor.json?.families));
  }

  // ── ANSWERING a step_up DECISION (the launch route, end to end) ──────────
  // The gate returns four words; until 2026-09-18 only three could be acted on. This
  // is the whole ceremony against the wire: evaluate → a step_up decision → a
  // challenge BOUND to that decision → a genuinely-signed UV assertion → the answer
  // recorded beside the decision. Every refusal below is asserted too, because the
  // value of this route is entirely in what it will not accept.
  {
    const evalStepUp = await req("POST", "/v1/decisions/evaluate", {
      token: KEYS.operator,
      body: { identityRef: suIdentity, deviceRef: suDevice, workflowKey: "clinical-session" },
    });
    check("a seeded subject actually produces a step_up decision to answer (non-vacuity)",
      evalStepUp.status === 200 && evalStepUp.json?.decision?.outcome === "step_up" && typeof evalStepUp.json?.decision?.decisionId === "string");
    const stepUpDecisionId = evalStepUp.json?.decision?.decisionId;

    // Before the answer: the decision detail says UNANSWERED, explicitly. A host app
    // must be able to read "unresolved" rather than infer it from a missing key.
    const before = await req("GET", `/v1/decisions/${stepUpDecisionId}`, { token: KEYS.operator });
    check("an unanswered step_up decision reports stepUp: null (absent is not inferred)",
      before.status === 200 && before.json?.stepUp === null);

    // A decision that is NOT step_up has nothing to challenge — answering an allow
    // would record a ceremony that released nothing.
    const allowEval = await req("POST", "/v1/decisions/evaluate", {
      token: KEYS.operator, body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
    });
    const allowChallenge = await req("POST", `/v1/decisions/${allowEval.json?.decision?.decisionId}/step-up/challenge`, { token: KEYS.operator, body: {} });
    check("a challenge for a non-step_up decision → 409 (nothing to answer)",
      allowEval.json?.decision?.outcome === "allow" && allowChallenge.status === 409);

    // A decision this tenant does not hold is the same 404 a nonexistent id gets.
    const foreignChallenge = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up/challenge`, { token: KEYS.atlas, body: {} });
    check("a challenge for another tenant's decision → 404 (same answer a nonexistent id gets)", foreignChallenge.status === 404);

    // A read-only auditor holds decision:read but not decision:evaluate; minting is
    // part of the release flow, so it must refuse BEFORE probing enrollment.
    const auditorDecisionChallenge = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up/challenge`, { token: KEYS.auditor, body: {} });
    check("a decision step-up challenge refuses a read-only auditor → 403",
      auditorDecisionChallenge.status === 403 && auditorDecisionChallenge.json?.challengeId === undefined);

    // An identity with no enrolled credential cannot be challenged — fail closed,
    // never a weaker completion path.
    const unenrolledEval = await req("POST", "/v1/decisions/evaluate", {
      token: KEYS.operator, body: { identityRef: "nurse.stale", deviceRef: "ipad-ward-03", workflowKey: "clinical-session" },
    });
    if (unenrolledEval.json?.decision?.outcome === "step_up") {
      const unenrolledChallenge = await req("POST", `/v1/decisions/${unenrolledEval.json.decision.decisionId}/step-up/challenge`, { token: KEYS.operator, body: {} });
      check("a step_up decision whose identity has no enrolled credential → 409 (enroll first)", unenrolledChallenge.status === 409);
    } else {
      check("a step_up decision whose identity has no enrolled credential → 409 (enroll first)", false);
    }

    const decisionChallenge = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up/challenge`, { token: KEYS.operator, body: {} });
    check("a decision step-up challenge → 200 with a challengeId and UV-required options",
      decisionChallenge.status === 200 && typeof decisionChallenge.json?.challengeId === "string" &&
      decisionChallenge.json?.publicKey?.userVerification === "required" &&
      decisionChallenge.json?.decisionId === stepUpDecisionId);

    // A challenge minted for THIS decision, answered against ANOTHER decision: the
    // stored binding refuses before any cryptography runs, and leaves the challenge
    // unconsumed (the legitimate answer below still succeeds).
    const secondStepUp = await req("POST", "/v1/decisions/evaluate", {
      token: KEYS.operator, body: { identityRef: suIdentity, deviceRef: suDevice, workflowKey: "clinical-session" },
    });
    const misbound = await req("POST", `/v1/decisions/${secondStepUp.json?.decision?.decisionId}/step-up`, {
      token: KEYS.operator,
      body: { challengeId: decisionChallenge.json.challengeId, assertion: authenticator.assertion(decisionChallenge.json.publicKey.challenge, { signCount: 40 }) },
    });
    check("a challenge minted for one decision cannot answer another → 403",
      secondStepUp.json?.decision?.decisionId !== stepUpDecisionId && misbound.status === 403);

    // An unknown challenge id is refused the same way an expired one is — the store
    // cannot tell them apart and neither can the caller.
    const unknownChallenge = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up`, {
      token: KEYS.operator, body: { challengeId: "chal_nothing_here", assertion: authenticator.assertion("x") },
    });
    check("an unknown or expired challenge → 403 (fail closed, nothing recorded)", unknownChallenge.status === 403);

    // A tampered signature: real challenge, real credential, one flipped byte.
    const tamperedAnswer = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up`, {
      token: KEYS.operator,
      body: { challengeId: decisionChallenge.json.challengeId, assertion: authenticator.assertion(decisionChallenge.json.publicKey.challenge, { signCount: 41, tamper: true }) },
    });
    check("a tampered assertion → 403 and no answer is recorded", tamperedAnswer.status === 403);
    const stillUnanswered = await req("GET", `/v1/decisions/${stepUpDecisionId}`, { token: KEYS.operator });
    check("...and the decision is STILL unanswered after the refusal", stillUnanswered.json?.stepUp === null);

    // THE ANSWER. A fresh challenge (the tampered attempt consumed the last one),
    // a genuinely signed UV assertion.
    const goodChallenge = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up/challenge`, { token: KEYS.operator, body: {} });
    const goodDecisionAssertion = authenticator.assertion(goodChallenge.json.publicKey.challenge, { signCount: 50 });

    // AUTHORIZATION BEFORE WEBAUTHN on the decision answer route, exactly as the mint
    // sibling (/step-up/challenge) runs it. An auditor holds decision:read — enough to
    // read the decision — but not decision:evaluate. Its attempt with the holder's
    // validly-signed assertion must be refused BEFORE verify, so the holder's answer
    // below (same challenge, same assertion) still succeeds; before the fix the auditor
    // consumed the challenge, advanced the counter and left a success row in the ledger.
    const refusalsBeforeDecision = await auditCount("security.webauthn.step_up.failure");
    const successBeforeDecision = await auditCount("security.webauthn.step_up.success");
    const auditorAnswer = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up`, {
      token: KEYS.auditor,
      body: { challengeId: goodChallenge.json.challengeId, assertion: goodDecisionAssertion },
    });
    check("decision step-up answer refuses a read-only auditor on decision:evaluate → 403, nothing recorded",
      auditorAnswer.status === 403 && auditorAnswer.json?.stepUp === undefined &&
      /decision:evaluate/.test(auditorAnswer.json?.message ?? ""));
    check("...and the refused attempt is audited as a step-up FAILURE, with no success row",
      (await auditCount("security.webauthn.step_up.failure")) === refusalsBeforeDecision + 1 &&
      (await auditCount("security.webauthn.step_up.success")) === successBeforeDecision);
    const unansweredAfterAuditor = await req("GET", `/v1/decisions/${stepUpDecisionId}`, { token: KEYS.operator });
    check("...and the decision is STILL unanswered after the auditor's refusal", unansweredAfterAuditor.json?.stepUp === null);

    const answered = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up`, {
      token: KEYS.operator,
      body: { challengeId: goodChallenge.json.challengeId, assertion: goodDecisionAssertion },
    });
    check("the holder's decision challenge SURVIVED the auditor's attempt (same challenge + assertion → 200)",
      answered.status === 200);
    check("a verified assertion ANSWERS the step_up → 200 with the recorded answer",
      answered.status === 200 && answered.json?.stepUp?.decisionId === stepUpDecisionId &&
      answered.json?.stepUp?.method === "webauthn" && typeof answered.json?.stepUp?.answeredAt === "string");
    check("the answer carries a MASKED credential reference, never the credential",
      typeof answered.json?.stepUp?.credentialReference === "string" &&
      answered.json.stepUp.credentialReference.length < 16 &&
      answered.json.stepUp.credentialReference !== authenticator.credIdStr);
    check("the DECISION is not rewritten — a step_up stays a step_up",
      answered.json?.decision?.outcome === "step_up");
    const after = await req("GET", `/v1/decisions/${stepUpDecisionId}`, { token: KEYS.operator });
    check("the decision detail now shows the step-up as answered",
      after.json?.stepUp?.id === answered.json?.stepUp?.id && after.json?.stepUp?.decisionId === stepUpDecisionId);
    check("the answer is about the identity the DECISION was about, not one the request named",
      after.json?.stepUp?.identityId === after.json?.decision?.identityId);

    // The audit chain carries it, and still verifies.
    const auditAfter = await req("GET", "/v1/audit", { token: KEYS.auditor });
    check("the audit chain records the step-up answer and still verifies",
      auditAfter.json?.chain?.valid === true &&
      (auditAfter.json?.events ?? []).some((e) => e.type === "decision.step_up_answered"));

    // Replay, twice over: the challenge is single-use AND one answer per decision.
    const replayedAnswer = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up`, {
      token: KEYS.operator,
      body: { challengeId: goodChallenge.json.challengeId, assertion: authenticator.assertion(goodChallenge.json.publicKey.challenge, { signCount: 51 }) },
    });
    check("replaying the same challenge → 403 (single-use)", replayedAnswer.status === 403);
    const secondCeremony = await req("POST", `/v1/decisions/${stepUpDecisionId}/step-up/challenge`, { token: KEYS.operator, body: {} });
    check("an already-answered decision cannot be challenged again → 409", secondCeremony.status === 409);
  }

  // ── out-of-band enrollment authorization (secret-configured mode) ────────
  // The block above proved the DEMO mode honest. This proves the REAL mode closed:
  // with SIGNALGRID_ENROLLMENT_SECRET configured, a published demo owner token alone
  // must no longer authorize enrollment — the x-enrollment-authorization header must
  // carry the secret (which /v1/keys does not publish), and the role gate still holds
  // independently. Runs against a second, short-lived server so the main server's
  // self-service coverage above is untouched.
  {
    const PORT2 = await freePort();
    const BASE2 = `http://localhost:${PORT2}/api`;
    const SECRET = "test-out-of-band-enrollment-secret";
    const server2 = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT2), NODE_ENV: "production", LOG_LEVEL: "silent", SIGNALGRID_ENROLLMENT_SECRET: SECRET, CORS_ALLOWED_ORIGINS: "http://console.example" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready2 = false;
      const start2 = Date.now();
      while (Date.now() - start2 < 15000) {
        try { if ((await fetch(`${BASE2}/healthz`)).ok) { ready2 = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("secret-mode server becomes ready", ready2 === true);
      const enroll2 = async (headers) => {
        const res = await fetch(`${BASE2}/v1/step-up/enroll/options`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify({ identityRef: suIdentity }),
        });
        let json = null;
        try { json = await res.json(); } catch { json = null; }
        return { status: res.status, json };
      };
      const ownerAuth = { authorization: `Bearer ${KEYS.owner}` };
      const noHeader = await enroll2(ownerAuth);
      check("secret mode: published owner token WITHOUT the out-of-band header → 403 (self-service closed)", noHeader.status === 403);
      const wrongHeader = await enroll2({ ...ownerAuth, "x-enrollment-authorization": "guess" });
      check("secret mode: wrong out-of-band value → 403 (fail closed)", wrongHeader.status === 403);
      const rightHeader = await enroll2({ ...ownerAuth, "x-enrollment-authorization": SECRET });
      check("secret mode: owner token + correct out-of-band header → 200", rightHeader.status === 200 && typeof rightHeader.json?.challengeId === "string");
      check("secret mode: the self-service demo note is ABSENT (no longer self-service)", rightHeader.json?.demoNote === undefined);
      const auditorWithSecret = await enroll2({ authorization: `Bearer ${KEYS.auditor}`, "x-enrollment-authorization": SECRET });
      check("secret mode: the secret does not override the role gate (auditor still 403)", auditorWithSecret.status === 403);
      // Cross-origin flow (review finding): a browser console on an allowed origin
      // sends a CORS preflight naming x-enrollment-authorization. If the CORS
      // allowedHeaders list omits it, the browser blocks every correctly-authorized
      // enrollment BEFORE the server-side check can run. server2 was spawned with an
      // allowed origin, so the preflight must echo the header back.
      const preflight = await fetch(`${BASE2}/v1/step-up/enroll/options`, {
        method: "OPTIONS",
        headers: {
          origin: "http://console.example",
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,content-type,x-enrollment-authorization",
        },
      });
      const allowedHdrs = (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase();
      check("secret mode: CORS preflight permits x-enrollment-authorization for an allowed origin", preflight.headers.get("access-control-allow-origin") === "http://console.example" && allowedHdrs.includes("x-enrollment-authorization"));
      // The same defect one header along, found in the same sweep. The server READS
      // idempotency-key (middlewares/idempotency.ts) and lib/api-spec/v1-openapi.yaml
      // documents it as the opt-in exactly-once mechanism for POST /v1 — but it was
      // missing from allowedHeaders, so a browser had every retry-safe POST rejected at
      // preflight, before the idempotency middleware could run. The documented safe way
      // to retry was the one way a browser could not use it.
      const preflightIdem = await fetch(`${BASE2}/v1/step-up/enroll/options`, {
        method: "OPTIONS",
        headers: {
          origin: "http://console.example",
          "access-control-request-method": "POST",
          "access-control-request-headers": "authorization,content-type,idempotency-key",
        },
      });
      const idemHdrs = (preflightIdem.headers.get("access-control-allow-headers") ?? "").toLowerCase();
      check("CORS preflight permits idempotency-key for an allowed origin (the documented retry-safe POST)", preflightIdem.headers.get("access-control-allow-origin") === "http://console.example" && idemHdrs.includes("idempotency-key"));
    } finally {
      server2.kill("SIGTERM");
    }
  }

  // ── store unavailability is an error, never an empty credential set ──────
  // (Review finding.) With Redis CONFIGURED but unreachable, getUser used to
  // swallow the failure into the same `null` that means "this user has no
  // credentials" — so /v1/step-up/challenge answered a definitive 409 "no
  // enrolled credential" from a FAILED read, and an enrollment racing a Redis
  // blip could rebuild the user with only the new credential, silently wiping
  // every previously enrolled one once Redis recovered. The read failure must
  // propagate: a 5xx, and specifically NEVER the 409 that asserts an empty
  // credential set it could not actually observe. Third short-lived server so
  // the main (no-Redis) coverage above is untouched.
  {
    const PORT3 = await freePort();
    const BASE3 = `http://localhost:${PORT3}/api`;
    const server3 = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT3), NODE_ENV: "production", LOG_LEVEL: "silent", REDIS_URL: "redis://127.0.0.1:1" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready3 = false;
      const start3 = Date.now();
      while (Date.now() - start3 < 15000) {
        try { if ((await fetch(`${BASE3}/healthz`)).ok) { ready3 = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("redis-down server becomes ready", ready3 === true);
      const res3 = await fetch(`${BASE3}/v1/step-up/challenge`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${KEYS.owner}` },
        body: JSON.stringify({ identityRef: suIdentity, integrationId: "bcma", deviceRef: suDevice, actionKey: "controlled.administer" }),
      });
      check("unreachable credential store → 5xx, never 409's definitive 'no enrolled credential'", res3.status >= 500);
    } finally {
      server3.kill("SIGTERM");
    }
  }

  // ── PRODUCT PROFILE: the gateway must refuse what the demo publishes ─────
  //
  // Everything above runs in the DEFAULT (review-demo) profile, and asserts the demo
  // surfaces work — including that /v1/keys is public. That is correct for a public
  // review deployment and it is the half a production switch could silently break, so
  // it stays exactly as it was.
  //
  // What was missing is the other half. An audit found /v1/keys registered ABOVE the
  // auth guard, publishing the RAW owner bearer for all seven seeded tenants to
  // anonymous callers — and THIS SUITE asserted that as correct while spawning the
  // server with NODE_ENV=production. The suite did not miss the leak; it certified it.
  // NODE_ENV was never the signal: it says how Node should behave, not whether a
  // customer is on the other end.
  //
  // Fourth short-lived server, in the gateway profile, so the demo coverage above is
  // untouched and both halves are proven in one run.
  {
    const PORT4 = await freePort();
    const BASE4 = `http://localhost:${PORT4}/api`;
    const server4 = spawn("node", [serverEntry], {
      env: {
        ...process.env,
        PORT: String(PORT4),
        NODE_ENV: "production",
        LOG_LEVEL: "silent",
        SIGNALGRID_PRODUCT_PROFILE: "shared-device-gateway",
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready4 = false;
      const start4 = Date.now();
      while (Date.now() - start4 < 15000) {
        try { if ((await fetch(`${BASE4}/healthz`)).ok) { ready4 = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("gateway-profile server becomes ready (the profile does not break boot)", ready4 === true);

      // 404 now, and it USED TO BE 401. The change is deliberate and is an improvement:
      // with only the route unregistered, `/v1/keys` fell under the `/v1` auth guard and
      // answered 401 — which still confirms to an anonymous caller that a keys endpoint
      // exists here. The GA allowlist 404s it instead, so the response is indistinguishable
      // from a path that was never built. Either way it no longer hands out a bearer; this
      // is the difference between refusing to answer and declining to acknowledge.
      const gwKeys = await fetch(`${BASE4}/v1/keys`);
      check("gateway: /v1/keys is not acknowledged at all (404, was 401)", gwKeys.status === 404);
      // The fence 404 must speak the SAME flat envelope as every other error —
      // it answered {error:{code,message}} (nested, violating the spec's own
      // Error schema) until 2026-08-16, on exactly the path an integrator who
      // misread the GA allowlist hits first.
      const gwKeysBody = await gwKeys.json().catch(() => null);
      check("gateway: the fence 404 uses the flat {requestId,error,message} envelope",
        gwKeysBody !== null && typeof gwKeysBody.error === "string" && gwKeysBody.error === "not_found" &&
        typeof gwKeysBody.message === "string" && "requestId" in gwKeysBody);

      const gwSim = await fetch(`${BASE4}/sim/room-entry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenarioId: "compliant-bedside" }),
      });
      check("gateway: the unauthenticated simulator is NOT mounted (no anonymous write path)", gwSim.status === 404);

      const gwCp = await fetch(`${BASE4}/cp/v1/tenants`);
      check("gateway: the unauthenticated control plane is NOT mounted (no tenant roster)", gwCp.status === 404);

      // ── THE GA SERVED SURFACE, both halves ────────────────────────────────────
      //
      // A fence proven in one direction is not proven. Asserting only that deferred
      // routes 404 would pass just as well if the server had failed to start, or if
      // the allowlist were empty and EVERYTHING 404'd — which would be a broken
      // product reported as a hardened one. So both halves run in the same server:
      // every launch path must still ANSWER, and every deferred path must not.
      //
      // "Answers" means "is not 404". A 401 from `/v1/context` is the route working:
      // it is reachable and demanding a credential, which is exactly right.
      for (const p of ["/healthz", "/readyz", "/v1/context", "/v1/decisions", "/v1/audit", "/v1/metrics"]) {
        const r = await fetch(`${BASE4}${p}`);
        check(`gateway ALLOWS the launch path ${p} (${r.status}, not 404)`, r.status !== 404);
      }
      // The two POST launch paths, probed with their METHOD. The fence is keyed on
      // method+path, so a GET to a POST-only route is a fenced 404 by design and
      // the loop above cannot prove them. An unauthenticated POST that answers 401
      // is the route working: reachable, and demanding a credential. This is the
      // probe that would have caught /v1/authorize being classified `launch` while
      // absent from the fence (contract-drift sweep, 2026-09-01).
      for (const p of ["/v1/decisions/evaluate", "/v1/authorize"]) {
        const r = await fetch(`${BASE4}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        check(`gateway ALLOWS the launch POST path ${p} (${r.status}, not 404)`, r.status !== 404);
      }

      // One per deferred router plus a spread of deferred /v1 paths. Not exhaustive
      // by design — the allowlist is fail-closed, so a route absent from this list is
      // denied by construction rather than by having been remembered here.
      for (const p of [
        // /v1/policies moved to the launch fence (wireframe screen 5, read-only);
        // the deferred simulate arm stands in as the policies-adjacent denial.
        "/v1/decisions/dec_x/simulate",
        "/v1/webhooks",
        "/v1/remediation",
        "/v1/app-workflows/evaluate",
        "/v1/step-up/challenge",
        "/integrations",
        "/decisions",
        "/simulator/scenarios",
        "/signals/catalog",
        "/metrics/dashboard",
      ]) {
        const r = await fetch(`${BASE4}${p}`);
        check(`gateway DENIES the deferred path ${p} (404)`, r.status === 404);
      }

      // Checked with its REAL method. `POST /v1/decisions/reconcile` is the deferred
      // route; a GET on that path is just `GET /v1/decisions/:id` with a decision id
      // that happens to read "reconcile", which resolves to "no such decision" under
      // auth. Asserting the wrong verb here would have been testing a route that does
      // not exist and calling the result a fence.
      const gwReconcile = await fetch(`${BASE4}/v1/decisions/reconcile`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      check("gateway DENIES the deferred POST /v1/decisions/reconcile (404)", gwReconcile.status === 404);

      // The gateway half of the assurance assertion, REWRITTEN 2026-09-18 when the
      // `step-up-answerability` gap closed. It used to read "no served route can answer
      // a step_up (shadow mode, 404)" and that is no longer true, so the assertion says
      // what IS true and pins the boundary between the two ceremonies: the DECISION-scoped
      // answer is served (not 404 — it needs a credential, which under this profile the
      // demo bearers cannot supply, so 401 is the honest result), while the app-workflows
      // variant stays deferred with the integration catalog it belongs to.
      const gwStepUp = await fetch(`${BASE4}/v1/step-up/challenge`, { method: "POST" });
      check("gateway: the app-workflows step-up challenge stays deferred (404)", gwStepUp.status === 404);
      const gwAnswer = await fetch(`${BASE4}/v1/decisions/dec_x/step-up`, {
        method: "POST", headers: { "content-type": "application/json" }, body: "{}",
      });
      check("gateway: the DECISION step-up answer IS served — the gate's fourth verdict is actionable at launch (401, not 404)",
        gwAnswer.status === 401);

      // The demo console is not served at the root either — it renders verdicts with
      // no enforced/observed label, which is Blocker 10 in rendered form.
      const gwConsole = await fetch(`http://localhost:${PORT4}/console`);
      check("gateway: the demo console is not served at the root (404)", gwConsole.status === 404);
      const gwRoot = await fetch(`http://localhost:${PORT4}/`);
      const gwRootBody = await gwRoot.json().catch(() => null);
      check("gateway: GET / is a 404 JSON envelope, not Express's HTML page", gwRoot.status === 404 && /application\/json/.test(gwRoot.headers.get("content-type") ?? "") && gwRootBody?.error === "not_found");

      const gwDemoToken = await fetch(`${BASE4}/v1/context`, {
        headers: { authorization: `Bearer ${KEYS.owner}` },
      });
      check("gateway: a demo bearer is refused — no fallback to fixture credentials", gwDemoToken.status === 401);

      // ── THE FENCE'S REACH, ASSERTED RATHER THAN ASSUMED ──────────────────────
      //
      // The allowlist is registered INSIDE the router (routes/index.ts) and that
      // router is mounted at /api (app.ts), so its reach ends at /api — anything
      // registered directly on the app above the mount never meets it. `GET /metrics`
      // is one of those, is NOT in GA_ALLOWED_ROUTES, and is served under this
      // profile. That is a decision (an orchestrator that cannot scrape a customer
      // deployment is one nobody can operate; the endpoint is global-aggregate only,
      // no tenant label, bearer-gatable via METRICS_TOKEN) and `launch-profile.mjs`
      // records it as a gap — but nothing asserted it, and profile.ts's own comment
      // claimed "everything outside it 404s" without qualification. Both halves are
      // pinned here so neither the carve-out nor the fence can move unnoticed.
      // THE UPTIME ASSERTION BELOW NEEDS THIS TO BE THE PROCESS'S FIRST SCRAPE, and
      // it needs the process to be measurably old — so wait out the difference here
      // rather than scraping twice. Scraping twice is what let the old defect pass:
      // the second scrape of a lazily-started clock reads the gap between the two
      // scrapes, which looks exactly like uptime.
      while (Date.now() - start4 < 900) await new Promise((r) => setTimeout(r, 50));
      const gwMetrics = await fetch(`http://localhost:${PORT4}/metrics`);
      const gwMetricsBody = await gwMetrics.text();
      check("gateway: /metrics is OUTSIDE the fence and is still served (200) — the allowlist governs /api",
        gwMetrics.status === 200 && gwMetricsBody.includes("signalgrid_http_requests_total"));
      const gwMetricsUnderApi = await fetch(`${BASE4}/metrics`);
      check("gateway: /api/metrics — the same name UNDER the mount — is 404, so the fence's reach is exactly /api",
        gwMetricsUnderApi.status === 404);

      // ── the two metrics whose HELP text used to disagree with what they computed ──
      // `signalgrid_up` was set at module IMPORT, so its only reachable value was 1:
      // a green light wired to the switch rather than the circuit. It is now set from
      // the listen callback, and this is the first scrape of this process.
      check("metrics: signalgrid_up reads 1 on a process that is genuinely serving",
        /^signalgrid_up 1$/m.test(gwMetricsBody));
      // `signalgrid_process_uptime_seconds` started its clock on the FIRST SCRAPE, so
      // it reported 0 on the first scrape of a process of any age, and measured
      // time-since-a-scraper-arrived thereafter — an alert on
      // `signalgrid_process_uptime_seconds < N`, the restart-loop alert this metric
      // exists for, fired once per new scraper and never for an actual restart. The
      // scrape read here is this process's FIRST, taken after it has demonstrably been
      // alive for most of a second, so 0 is not a rounding error: it is the defect.
      const uptime = Number(/^signalgrid_process_uptime_seconds ([0-9.]+)$/m.exec(gwMetricsBody)?.[1] ?? "-1");
      check(`metrics: process uptime measures the PROCESS, not the scraper (first scrape of a >0.9s-old server read ${uptime}s)`,
        uptime >= 0.7);

      // ── Row 95: HEAD is served wherever GET is, and nowhere else ────────────
      // Express answers HEAD from the GET handler, but the fence matched the verb
      // literally and 404'd first — a healthy instance reporting 404 to a
      // load-balancer probe that defaults to HEAD. Both halves, like the fence above.
      const gwHeadHealth = await fetch(`${BASE4}/healthz`, { method: "HEAD" });
      check(`gateway: HEAD /healthz is served as GET is (${gwHeadHealth.status}, was 404)`, gwHeadHealth.status === 200);
      const gwHeadContext = await fetch(`${BASE4}/v1/context`, { method: "HEAD" });
      check(`gateway: HEAD on the allowlisted GET /v1/context reaches the route and demands a credential (${gwHeadContext.status}, want 401)`,
        gwHeadContext.status === 401);
      const gwHeadKeys = await fetch(`${BASE4}/v1/keys`, { method: "HEAD" });
      check("gateway: HEAD on an unlisted route is still fenced (404)", gwHeadKeys.status === 404);
      // /v1/authorize is POST-only with no GET sibling pattern (unlike
      // /v1/decisions/evaluate, which GET /v1/decisions/:id also matches).
      const gwHeadAuthorize = await fetch(`${BASE4}/v1/authorize`, { method: "HEAD" });
      check("gateway: HEAD on a POST-only launch route is still fenced (404) — only HEAD→GET is folded",
        gwHeadAuthorize.status === 404);

      // NON-VACUITY. Every check above asserts an ABSENCE, and a server that failed to
      // boot, or a wrong base URL, would satisfy all of them. Something must still be
      // served, or these prove nothing.
      const gwHealth = await fetch(`${BASE4}/healthz`);
      check("gateway: the server is genuinely up — the 404s above are refusals, not a dead port",
        gwHealth.status === 200);
    } finally {
      server4.kill("SIGTERM");
    }
  }

  // ── readiness vs liveness: the DB-loss distinction, exercised live ────────
  // /healthz is pure liveness by contract (eleven callers treat it as
  // is-the-port-open); /readyz answers "should this instance take traffic?".
  // The two diverge in exactly one state — durable store CONFIGURED and
  // UNREACHABLE — and that divergence is the whole reason /readyz exists, so
  // it is the state this section manufactures.
  {
    // The MAIN server runs with no DATABASE_URL: durable persistence is off BY
    // DESIGN (fixture-safe default, the core is in-memory), so it is ready —
    // and the body says durableStore:"none" so this green can never be quoted
    // as evidence that persistence is up.
    const readyNone = await fetch(`${BASE}/readyz`);
    const readyNoneBody = await readyNone.json().catch(() => null);
    check("readyz: no durable store configured → ready, and honest about there being none",
      readyNone.status === 200 && readyNoneBody?.status === "ready" && readyNoneBody?.durableStore === "none");

    // Fifth short-lived server: DATABASE_URL configured and pointing at a port
    // that answers nothing. The process must still boot (nothing constructs a
    // store until a request needs one) and liveness must stay green — a DB
    // outage reported as a dead process would restart-loop a working server.
    // Readiness must go 503, in the same flat envelope as every other error:
    // fail-closed, not fail-quiet.
    const PORT5 = await freePort();
    const BASE5 = `http://localhost:${PORT5}/api`;
    const server5 = spawn("node", [serverEntry], {
      env: {
        ...process.env,
        PORT: String(PORT5),
        NODE_ENV: "production",
        LOG_LEVEL: "silent",
        DATABASE_URL: "postgres://nobody:nothing@127.0.0.1:1/absent",
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready5 = false;
      const start5 = Date.now();
      while (Date.now() - start5 < 15000) {
        try { if ((await fetch(`${BASE5}/healthz`)).ok) { ready5 = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("DB-loss: the process boots and LIVENESS stays green — an outage is not a dead process", ready5 === true);

      const notReady = await fetch(`${BASE5}/readyz`);
      const notReadyBody = await notReady.json().catch(() => null);
      check("DB-loss: READINESS answers 503 — configured-but-unreachable takes no traffic",
        notReady.status === 503);
      check("DB-loss: the 503 speaks the flat {requestId,error,message} envelope",
        notReadyBody !== null && isEnvelope(notReadyBody) && notReadyBody.error === "not_ready");

      // Non-vacuity for the 503: the same server still answers liveness AFTER
      // the failed readiness probe — the 503 was a verdict, not a crash.
      const stillAlive = await fetch(`${BASE5}/healthz`);
      check("DB-loss: liveness still green after the failed readiness probe", stillAlive.status === 200);

      // PROBE COALESCING (2026-09-05): /readyz is unauthenticated and exempt from
      // both limiters, and each uncoalesced call cost seven database round-trips.
      // N concurrent calls inside one TTL window must share ONE probe — observable
      // as one `probedAt` instant across all of them — and a call after the window
      // must probe again.
      await new Promise((r) => setTimeout(r, 1100));
      const burst = await Promise.all(Array.from({ length: 8 }, () => fetch(`${BASE5}/readyz`).then((x) => x.json().catch(() => null))));
      const instants = new Set(burst.map((b) => b?.probedAt));
      check("readyz: 8 concurrent calls share ONE probe (one probedAt across the burst)", burst.every((b) => typeof b?.probedAt === "string") && instants.size === 1);
      await new Promise((r) => setTimeout(r, 1100));
      const later = await fetch(`${BASE5}/readyz`).then((x) => x.json().catch(() => null));
      check("readyz: after the TTL the probe runs again (a fresh probedAt) — coalescing is not caching forever", typeof later?.probedAt === "string" && !instants.has(later.probedAt));
    } finally {
      server5.kill("SIGTERM");
    }

    // A SET-BUT-BLANK DATABASE_URL (whitespace only). The selectors refuse it
    // rather than read it as "no durable store" (durableDatabaseUrl in
    // @workspace/audit) — so readiness must say NOT READY through its own
    // contract: 503 + not_ready, never a 500 `internal`, and never a 200 that
    // reports durableStore:"none" for a deployment that asked for a database.
    const PORT5b = await freePort();
    const BASE5b = `http://localhost:${PORT5b}/api`;
    const server5b = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT5b), NODE_ENV: "production", LOG_LEVEL: "silent", DATABASE_URL: "  \t " },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let up = false;
      const t0 = Date.now();
      while (Date.now() - t0 < 15000) {
        try { if ((await fetch(`${BASE5b}/healthz`)).ok) { up = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("blank DATABASE_URL: the process boots and liveness stays green", up === true);
      const blank = await fetch(`${BASE5b}/readyz`);
      const blankBody = await blank.json().catch(() => null);
      check("blank DATABASE_URL: READINESS answers 503 not_ready (not 500 internal, not 200 'none')",
        blank.status === 503 && blankBody !== null && isEnvelope(blankBody) && blankBody.error === "not_ready");
      check("blank DATABASE_URL: the not-ready reason names the variable (demo profile is verbose)",
        typeof blankBody?.message === "string" && blankBody.message.includes("DATABASE_URL"));
    } finally {
      server5b.kill("SIGTERM");
    }
  }

  // ── Deprecation/Sunset: the mechanism is served, the registry is empty ────
  // docs/API_VERSIONING_POLICY.md promises machine-readable warning headers
  // before any route is removed. Both halves of that promise are asserted:
  // nothing is deprecated TODAY (an empty registry that nobody checks could
  // grow an entry silently), and the mechanism actually SERVES the documented
  // wire format when an entry exists (a policy naming headers nothing can
  // serve is a promise with no delivery path).
  {
    const undeprecated = await fetch(`${BASE}/v1/context`, { headers: { authorization: `Bearer ${KEYS.operator}` } });
    check("deprecation: no route is deprecated today — /v1/context carries no Deprecation header",
      undeprecated.status === 200 && undeprecated.headers.get("deprecation") === null &&
      undeprecated.headers.get("sunset") === null);

    // Sixth short-lived server with a registry entry injected through the
    // operator env lever — deprecating GET /v1/audit for this process only,
    // nothing in source. The dates are fixed so the wire assertions are exact.
    const PORT6 = await freePort();
    const BASE6 = `http://localhost:${PORT6}/api`;
    const server6 = spawn("node", [serverEntry], {
      env: {
        ...process.env,
        PORT: String(PORT6),
        NODE_ENV: "production",
        LOG_LEVEL: "silent",
        SIGNALGRID_DEPRECATED_ROUTES: JSON.stringify([
          { method: "GET", path: "/v1/audit", since: "2026-08-16T00:00:00Z", sunset: "2027-02-04T00:00:00Z", link: "https://example.invalid/deprecation" },
        ]),
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready6 = false;
      const start6 = Date.now();
      while (Date.now() - start6 < 15000) {
        try { if ((await fetch(`${BASE6}/healthz`)).ok) { ready6 = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("deprecation: server with an injected registry entry boots", ready6 === true);

      // The deprecated route serves the documented wire formats: RFC 9745
      // Deprecation ("@" + unix seconds) and RFC 8594 Sunset (HTTP-date).
      // Headers arrive even on the 401 this anonymous request earns — a
      // throttled or unauthenticated caller still deserves the warning.
      const dep = await fetch(`${BASE6}/v1/audit`);
      check("deprecation: the deprecated route carries Deprecation as @unix-seconds (RFC 9745)",
        dep.headers.get("deprecation") === `@${Math.floor(Date.parse("2026-08-16T00:00:00Z") / 1000)}`);
      check("deprecation: …and Sunset as an HTTP-date (RFC 8594)",
        dep.headers.get("sunset") === new Date("2027-02-04T00:00:00Z").toUTCString());
      check("deprecation: …and a Link rel=\"deprecation\" pointer",
        (dep.headers.get("link") ?? "").includes('rel="deprecation"'));

      // Scoped to the entry: the sibling route on the same server is untouched.
      const sibling = await fetch(`${BASE6}/v1/context`);
      check("deprecation: the injected entry deprecates ONLY its route — /v1/context stays clean",
        sibling.headers.get("deprecation") === null && sibling.headers.get("sunset") === null);
    } finally {
      server6.kill("SIGTERM");
    }
  }

  // ── evaluate names the RECORDED subject, not the requested one ─────────────
  // Every ref the fixtures hold resolves to an identity with that same ref, so the
  // check on the main server cannot tell a subject read back from the decision from
  // one copied out of the request. This server's directory also answers to an alias:
  // a preload makes the core's identity lookup of `alias.nurse` find nurse.compliant.
  // The real route and the real core run; only the lookup key is changed.
  {
    const PORT6B = await freePort();
    const BASE6B = `http://localhost:${PORT6B}/api`;
    const aliasDirectory = `
      const get = Map.prototype.get;
      Map.prototype.get = function (key) {
        return get.call(this, key === "tenant_northwind|alias.nurse" ? "tenant_northwind|nurse.compliant" : key);
      };`;
    const server6b = spawn("node", ["--import", `data:text/javascript,${encodeURIComponent(aliasDirectory)}`, serverEntry], {
      env: { ...process.env, PORT: String(PORT6B), NODE_ENV: "production", LOG_LEVEL: "silent" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      let ready6b = false;
      const start6b = Date.now();
      while (Date.now() - start6b < 15000) {
        try { if ((await fetch(`${BASE6B}/healthz`)).ok) { ready6b = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("recorded subject: the server whose directory knows an alias becomes ready", ready6b === true);
      const aliased = await fetch(`${BASE6B}/v1/decisions/evaluate`, {
        method: "POST",
        headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
        body: JSON.stringify({ identityRef: "alias.nurse", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" }),
      });
      const aliasedBody = await aliased.json().catch(() => null);
      check("recorded subject: asked about an alias, evaluate names the identity the decision was recorded for",
        aliased.status === 200 && aliasedBody?.decision?.subjectId === "nurse.compliant");
    } finally {
      server6b.kill("SIGTERM");
    }
  }

  // ── durable GET /v1/audit verifies the WHOLE chain (DR-025 item 3) ─────────
  // The route's durable branch used verifyLedger()'s capped first-10,000-row
  // read, so on a longer ledger chain.count froze at 10,000, chain.truncated
  // went true and tampering past row 10,000 went unchecked — while DR-025 says
  // "the chain is verified whole and the response says so". Two more short-lived
  // servers: DATABASE_URL set, `pg` answered by test/fixtures/fake-pg (a resolve
  // hook; `pg` is external in the bundle), seeded with CAP+1 rows minted by the
  // real appendAuditRecord so every hash is genuine. The real
  // PostgresAuditBackend and the real route run; only the wire is faked.
  {
    const { build: esbuildBuild } = await import("esbuild");
    const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { spawnSync } = await import("node:child_process");
    const { resolve: pathResolve } = await import("node:path"); // `resolve` is shadowed in this scope
    const CAP = 10000; // verifyLedger()'s default limit — the cap this section must exceed
    const SEEDED = CAP + 1;
    const TENANT_ROWS = 11; // every 1000th row is northwind's: the tenant read view has rows to show
    const work = await mkdtemp(pathResolve(tmpdir(), "sg-durable-audit-"));
    const PORT7A = await freePort();
    const BASE7A = `http://localhost:${PORT7A}/api`;
    let server7a;
    let server7b;
    let server7c;
    let server7d;
    let server7e;
    let server7f;
    let server7g;
    let server7h;
    try {
      // Mint the seed with the ONE implementation of the chain (@workspace/audit's
      // appendAuditRecord over its in-memory backend), bundled on the fly so this
      // .mjs suite needs no TypeScript runtime and no second hash definition.
      const minter = pathResolve(work, "mint.mjs");
      const seed = pathResolve(work, "seed.ndjson");
      await esbuildBuild({
        stdin: {
          resolveDir: pathResolve(here, ".."),
          loader: "ts",
          contents: `
            import { appendAuditRecord, getAuditRecords } from "@workspace/audit";
            import { writeFileSync } from "node:fs";
            const [n, out] = [Number(process.argv[2]), process.argv[3]];
            for (let i = 0; i < n; i++) {
              await appendAuditRecord("admin.access", { type: "system" }, {
                meta: { i },
                ...(i % 1000 === 0 ? { tenantId: "tenant_northwind" } : {}),
              });
            }
            const rows = (await getAuditRecords(n + 1, 0)).map((r) => JSON.stringify({
              id: r.id, ts: r.ts, request_id: r.requestId ?? null, actor: r.actor,
              event_type: r.eventType, target: r.target ?? null, meta: r.meta ?? null,
              tenant_id: r.tenantId ?? null, prev_hash: r.prevHash, hash: r.hash,
            }));
            writeFileSync(out, rows.join("\\n") + "\\n");
          `,
        },
        bundle: true,
        platform: "node",
        format: "esm",
        outfile: minter,
        logLevel: "silent",
      });
      const { DATABASE_URL: _unset, ...mintEnv } = process.env;
      const mint = spawnSync("node", [minter, String(SEEDED), seed], { env: mintEnv, stdio: ["ignore", "ignore", "inherit"] });
      const seededLines = mint.status === 0 ? (await readFile(seed, "utf8")).split("\n").filter(Boolean).length : -1;
      check("durable audit: the seed holds more rows than verifyLedger()'s 10,000 cap", seededLines === SEEDED);

      const bootFakePg = async (port, seedFile, extraEnv = {}, register = pathResolve(here, "fixtures/fake-pg/register.mjs")) => {
        const child = spawn("node", ["--import", register, serverEntry], {
          env: {
            ...process.env,
            PORT: String(port),
            NODE_ENV: "production",
            LOG_LEVEL: "silent",
            DATABASE_URL: "postgres://fake-pg@127.0.0.1:1/never-dialled",
            SIGNALGRID_FAKE_PG_SEED: seedFile,
            ...extraEnv,
          },
          stdio: ["ignore", "ignore", "inherit"],
        });
        let up = false;
        const t0 = Date.now();
        while (Date.now() - t0 < 15000) {
          try { if ((await fetch(`http://localhost:${port}/api/healthz`)).ok) { up = true; break; } } catch { /* not up yet */ }
          await new Promise((r) => setTimeout(r, 250));
        }
        return { child, up };
      };
      const booted = await bootFakePg(PORT7A, seed);
      server7a = booted.child;
      check("durable audit: the fake-pg server boots", booted.up === true);

      const durable = await fetch(`${BASE7A}/v1/audit`, { headers: { authorization: `Bearer ${KEYS.owner}` } });
      const durableBody = await durable.json().catch(() => null);
      check("durable audit: GET /v1/audit → 200 from the DURABLE ledger",
        durable.status === 200 && durableBody?.source === "durable" && durableBody?.chain?.scope === "global-ledger");
      // THE ROW'S CHECK (docs/BUILD_BACKLOG.md, B67): red on the capped read
      // (count 10,000, truncated true), green only on a whole-chain walk.
      check("durable audit: chain.count equals the seeded total past the 10,000 cap (the whole chain was read)",
        durableBody?.chain?.count === SEEDED);
      check("durable audit: chain.truncated is false — nothing was left unverified",
        durableBody?.chain?.truncated === false);
      check("durable audit: the whole-chain verdict is intact, headed at the LAST seeded row",
        durableBody?.chain?.ok === true && typeof durableBody?.chain?.headHash === "string" &&
        durableBody.chain.headHash === JSON.parse((await readFile(seed, "utf8")).trim().split("\n").at(-1)).hash);
      check("durable audit: the tenant view is still a READ slice of the one chain (northwind's rows only)",
        Array.isArray(durableBody?.events) && durableBody.events.length === TENANT_ROWS &&
        durableBody.events.every((e) => e.tenantId === "tenant_northwind"));
      const seedRows = new Map((await readFile(seed, "utf8")).trim().split("\n").map((line) => {
        const row = JSON.parse(line); return [row.id, row];
      }));
      check("durable audit: display fields decode in web/iOS while original hashes keep their global-ledger provenance",
        durableBody?.events?.length > 0 && durableBody.events.every((event) => {
          const original = seedRows.get(event.id);
          return original && event.seq === null && typeof event.actor === "string" &&
            typeof event.type === "string" && typeof event.summary === "string" && Array.isArray(event.references) &&
            event.recordedAt === original.ts && event.digest === original.hash &&
            event.prevDigest === original.prev_hash && event.digestScope === "global-ledger" &&
            event.ledgerRecord?.hash === original.hash && event.ledgerRecord?.eventType === original.event_type;
        }));
      server7a.kill("SIGTERM");
      server7a = undefined;

      // Non-vacuity, and the reason the cap mattered: tamper with the ONE row
      // past the cap (index 10,000). The capped read never saw it and answered
      // ok:true; the whole-chain walk must localize it.
      const lines = (await readFile(seed, "utf8")).trim().split("\n");
      const last = JSON.parse(lines[CAP]);
      lines[CAP] = JSON.stringify({ ...last, meta: { ...last.meta, i: -1 } });
      const tampered = pathResolve(work, "tampered.ndjson");
      await writeFile(tampered, lines.join("\n") + "\n");
      const PORT7B = await freePort();
      const bootedB = await bootFakePg(PORT7B, tampered);
      server7b = bootedB.child;
      const tamperedRes = await fetch(`http://localhost:${PORT7B}/api/v1/audit`, { headers: { authorization: `Bearer ${KEYS.owner}` } });
      const tamperedBody = await tamperedRes.json().catch(() => null);
      check("durable audit: a row tampered PAST the 10,000 cap fails the chain verdict, localized at its index",
        bootedB.up === true && tamperedRes.status === 200 && tamperedBody?.chain?.ok === false &&
        tamperedBody?.chain?.brokenAtIndex === CAP);
      server7b.kill("SIGTERM");
      server7b = undefined;

      const getAudit = (port, init = {}) =>
        fetch(`http://localhost:${port}/api/v1/audit`, { ...init, headers: { authorization: `Bearer ${KEYS.owner}` } });

      // FAIL-CLOSED: the database errors mid-walk (a page past seq 5,000 throws).
      // The verdict must be an error, never a chain at all — above all never an
      // all-clear over the half that was read.
      const PORT7C = await freePort();
      const bootedC = await bootFakePg(PORT7C, seed, { SIGNALGRID_FAKE_PG_FAIL_AFTER_SEQ: "5000" });
      server7c = bootedC.child;
      const failedRes = await getAudit(PORT7C);
      const failedBody = await failedRes.json().catch(() => null);
      check("durable audit: a database error MID-WALK fails closed — a 5xx and no chain verdict, never ok:true",
        bootedC.up === true && failedRes.status >= 500 && failedBody?.chain === undefined);
      server7c.kill("SIGTERM");
      server7c = undefined;

      // ONE WALK FOR MANY CALLERS, and an abandoned walk stops. Each page now
      // answers after 60ms (a walk takes ~0.7s) and is logged, so the number of
      // walks the server ran is countable: 10,001 rows in pages of 1,000 is 11
      // page reads per walk.
      const PAGES_PER_WALK = 11;
      const readLogFile = pathResolve(work, "reads.log");
      await writeFile(readLogFile, "");
      const pagesRead = async () => (await readFile(readLogFile, "utf8")).split("\n").filter(Boolean).length;
      const PORT7D = await freePort();
      const bootedD = await bootFakePg(PORT7D, seed, { SIGNALGRID_FAKE_PG_PAGE_DELAY_MS: "60", SIGNALGRID_FAKE_PG_READ_LOG: readLogFile });
      server7d = bootedD.child;
      const burst = await Promise.all(Array.from({ length: 6 }, () =>
        getAudit(PORT7D).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }))));
      check("durable audit: 6 concurrent requests each get the whole-chain verdict",
        bootedD.up === true && burst.every((b) => b.status === 200 && b.body?.chain?.ok === true && b.body.chain.count === SEEDED));
      check("durable audit: …from ONE shared walk (11 page reads, not 66) — concurrent callers do not multiply the work",
        (await pagesRead()) === PAGES_PER_WALK);

      const beforeAbort = await pagesRead();
      const ac = new AbortController();
      const abandoned = getAudit(PORT7D, { signal: ac.signal }).catch(() => "aborted");
      await new Promise((r) => setTimeout(r, 150));
      ac.abort();
      await abandoned;
      await new Promise((r) => setTimeout(r, 1500)); // > a whole walk: an unaborted walk would have finished by now
      const readByAbandoned = (await pagesRead()) - beforeAbort;
      check("durable audit: a walk whose only client disconnected STOPS early (fewer pages than a whole walk)",
        readByAbandoned >= 1 && readByAbandoned < PAGES_PER_WALK);
      const afterAbortRes = await getAudit(PORT7D);
      const afterAbortBody = await afterAbortRes.json().catch(() => null);
      check("durable audit: the next request after an aborted walk gets a fresh, whole verdict",
        afterAbortRes.status === 200 && afterAbortBody?.chain?.ok === true && afterAbortBody.chain.count === SEEDED);

      // One waiter leaving must NOT abort a walk another waiter still needs: A starts
      // the walk, B joins it, A disconnects mid-walk — B still gets the whole verdict.
      const acA = new AbortController();
      const waiterA = getAudit(PORT7D, { signal: acA.signal }).catch(() => "aborted");
      await new Promise((r) => setTimeout(r, 100));
      const waiterB = getAudit(PORT7D).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
      await new Promise((r) => setTimeout(r, 150));
      acA.abort();
      await waiterA;
      const resultB = await waiterB;
      check("durable audit: a walk survives one waiter disconnecting while another still waits",
        resultB.status === 200 && resultB.body?.chain?.ok === true && resultB.body.chain.count === SEEDED);
      server7d.kill("SIGTERM");
      server7d = undefined;

      // EARLY DISCONNECT: a client that leaves before the route reaches the walk (here,
      // during a tenant read held for 400ms) must not start one — nobody would ever be
      // left to abort it. Its request never joins, so no page is read at all.
      const earlyLogFile = pathResolve(work, "reads-early.log");
      await writeFile(earlyLogFile, "");
      const PORT7E = await freePort();
      const bootedE = await bootFakePg(PORT7E, seed, {
        SIGNALGRID_FAKE_PG_PAGE_DELAY_MS: "60",
        SIGNALGRID_FAKE_PG_TENANT_DELAY_MS: "400",
        SIGNALGRID_FAKE_PG_READ_LOG: earlyLogFile,
      });
      server7e = bootedE.child;
      const acEarly = new AbortController();
      const early = getAudit(PORT7E, { signal: acEarly.signal }).catch(() => "aborted");
      await new Promise((r) => setTimeout(r, 150));
      acEarly.abort();
      await early;
      await new Promise((r) => setTimeout(r, 1500)); // past the tenant read and a whole walk
      const earlyReads = (await readFile(earlyLogFile, "utf8")).split("\n").filter(Boolean).length;
      check("durable audit: a client gone BEFORE the walk starts no walk (0 page reads)",
        bootedE.up === true && earlyReads === 0);

      // SESSION START RECORDS WHY (#47, #154): the session.start ledger row carried only
      // workflowKey, deviceRef and outcome, so the audit trail said a session was gated
      // "allow" without the reason codes or the evidence snapshot behind it. The ledger
      // has no HTTP route of its own, but the fake-pg server serves it through the real
      // GET /v1/audit durable branch (ledgerRecord is the row as hashed), so the row's meta
      // is readable here.
      const PORT7F = await freePort();
      const bootedF = await bootFakePg(PORT7F, seed);
      server7f = bootedF.child;
      const startedF = await fetch(`http://localhost:${PORT7F}/api/v1/sessions/start`, {
        method: "POST",
        headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
        body: JSON.stringify({ identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session", ttlSeconds: 600 }),
      });
      const startedFBody = await startedF.json().catch(() => null);
      const auditF = await getAudit(PORT7F);
      const auditFBody = await auditF.json().catch(() => null);
      const startRow = (auditFBody?.events ?? []).find((e) => e.type === "session.start" && e.subject === startedFBody?.session?.id);
      check("session start audit: the durable server starts a session and serves its session.start row",
        bootedF.up === true && startedF.status === 200 && typeof startedFBody?.session?.id === "string" && startRow !== undefined);
      // The exact workflowKey field is public routing metadata; the outcome matrix
      // below checks that the durable ledger keeps it readable (#2098).
      check("session start audit: the row keeps deviceRef and outcome",
        startRow?.ledgerRecord?.meta?.deviceRef === "ipad-ward-01" &&
        startRow?.ledgerRecord?.meta?.outcome === startedFBody?.decision?.outcome);
      check("session start audit: the row records the gating decision's reason codes and evidence snapshot id",
        Array.isArray(startedFBody?.decision?.reasonCodes) &&
        JSON.stringify(startRow?.ledgerRecord?.meta?.reasonCodes) === JSON.stringify(startedFBody.decision.reasonCodes) &&
        typeof startedFBody?.decision?.evidenceSnapshotId === "string" &&
        startRow?.ledgerRecord?.meta?.evidenceSnapshotId === startedFBody.decision.evidenceSnapshotId);

      for (const [identityRef, deviceRef, outcome] of [
        ["nurse.compliant", "ipad-ward-01", "allow"],
        ["nurse.stale", "ipad-ward-03", "step_up"],
        ["nurse.noncompliant", "ipad-ward-02", "restrict"],
        ["nurse.badge_forced", "ipad-badge-02", "deny"],
      ]) {
        const response = await fetch(`http://localhost:${PORT7F}/api/v1/sessions/start`, {
          method: "POST",
          headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
          body: JSON.stringify({ identityRef, deviceRef, workflowKey: "clinical-session", ttlSeconds: 600 }),
        });
        const body = await response.json().catch(() => null);
        const decisionId = body?.decision?.decisionId;
        check(`session start audit (${outcome}): the fixture returns its expected outcome and a nonempty decision id`,
          response.status === 200 && body?.decision?.outcome === outcome &&
          typeof decisionId === "string" && decisionId.trim() !== "");
        const audit = await getAudit(PORT7F);
        const auditBody = await audit.json().catch(() => null);
        const row = (auditBody?.events ?? []).find((event) =>
          event.type === "session.start" && event.ledgerRecord?.meta?.decisionId === decisionId);
        check(`session start audit (${outcome}): the decision locates a row with readable workflowKey and the session subject`,
          audit.status === 200 && typeof decisionId === "string" && decisionId.trim() !== "" &&
          row?.ledgerRecord?.meta?.workflowKey === "clinical-session" &&
          typeof body?.session?.id === "string" && body.session.id.trim() !== "" &&
          row?.subject === body.session.id);
      }

      // SESSION START SAVES ITS GATING DECISION (#155): on the durable server the
      // session's decisionId must resolve at GET /v1/decisions/:id and /evidence in its
      // own tenant (the real-Postgres twin lives in proof:decision-store-pg).
      const decF = await fetch(`http://localhost:${PORT7F}/api/v1/decisions/${startedFBody?.session?.decisionId}`, {
        headers: { authorization: `Bearer ${KEYS.operator}` },
      });
      const decFBody = await decF.json().catch(() => null);
      const evF = await fetch(`http://localhost:${PORT7F}/api/v1/decisions/${startedFBody?.session?.decisionId}/evidence`, {
        headers: { authorization: `Bearer ${KEYS.operator}` },
      });
      const evFBody = await evF.json().catch(() => null);
      check("session start (durable): the gating decision and its evidence are saved and readable (#155)",
        decF.status === 200 && decFBody?.decision?.id === startedFBody?.session?.decisionId &&
        evF.status === 200 && evFBody?.verified === true);

      // THE APP-WORKFLOW ROUTES SAVE THEIR DECISIONS TOO: both POSTs answered with a
      // decision id the durable server could not resolve. The real-Postgres twin of this
      // block (list, total, refused insert) is below, behind SIGNALGRID_TEST_DATABASE_URL.
      const savedF = async (id) => {
        const get = async (path) => {
          const res = await fetch(`http://localhost:${PORT7F}/api/v1/decisions/${id}${path}`, { headers: { authorization: `Bearer ${KEYS.operator}` } });
          return { status: res.status, json: await res.json().catch(() => null) };
        };
        const [decision, evidence] = [await get(""), await get("/evidence")];
        return typeof id === "string" && decision.status === 200 && decision.json?.decision?.id === id &&
          evidence.status === 200 && evidence.json?.verified === true;
      };
      const flowF = await appWorkflowCeremony(`http://localhost:${PORT7F}/api`);
      check("app-workflow evaluate (durable): the decision and its evidence are saved and readable",
        flowF.evaluated.status === 200 && flowF.evaluated.json?.decision?.outcome === "step_up" &&
        await savedF(flowF.evaluated.json?.decision?.decisionId));
      check("app-workflow complete-step-up (durable): the releasing decision and its evidence are saved and readable",
        flowF.ceremonyReady && flowF.completed.status === 200 && flowF.completed.json?.stepUp?.released === true &&
        await savedF(flowF.completed.json?.decision?.decisionId));
      server7f.kill("SIGTERM");
      server7f = undefined;

      // FAIL-CLOSED (#155): when the durable decision store cannot be written, the
      // session start FAILS — no session is handed out and no session.start row is
      // appended for a gate whose decision was never recorded.
      const PORT7G = await freePort();
      const bootedG = await bootFakePg(PORT7G, seed, { SIGNALGRID_FAKE_PG_FAIL_DECISION_WRITE: "1" });
      server7g = bootedG.child;
      const startedG = await fetch(`http://localhost:${PORT7G}/api/v1/sessions/start`, {
        method: "POST",
        headers: { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" },
        body: JSON.stringify({ identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session", ttlSeconds: 600 }),
      });
      const startedGBody = await startedG.json().catch(() => null);
      const auditG = await getAudit(PORT7G);
      const auditGBody = await auditG.json().catch(() => null);
      check("session start (durable, unwritable decision store): the start FAILS and hands out no session (#155)",
        bootedG.up === true && startedG.status >= 500 && startedGBody?.session === undefined);
      check("session start (durable, unwritable decision store): no session.start audit row is appended (#155)",
        auditG.status === 200 && !(auditGBody?.events ?? []).some((e) => e.type === "session.start"));
      const flowG = await appWorkflowCeremony(`http://localhost:${PORT7G}/api`);
      check("app-workflow evaluate (durable, unwritable decision store): 500, no decision and no plan",
        flowG.evaluated.status === 500 && flowG.evaluated.json?.decision === undefined && flowG.evaluated.json?.plan === undefined);
      check("app-workflow complete-step-up (durable, unwritable decision store): 500, nothing released",
        flowG.ceremonyReady && flowG.completed.status === 500 && flowG.completed.json?.decision === undefined &&
        flowG.completed.json?.plan === undefined && flowG.completed.json?.stepUp === undefined);
      server7g.kill("SIGTERM");
      server7g = undefined;

      // THE DECISION LIST NAMES ITS SOURCE: a reader must know whether the memory's cap says
      // anything about the list. fake-pg does not answer the two list statements, so a thin
      // Pool over it does, from the rows the server itself inserted.
      const fakePgUrl = new URL("./fixtures/fake-pg/fake-pg.mjs", import.meta.url).href;
      const listPool = pathResolve(work, "list-pool.mjs");
      await writeFile(listPool, `
        import { Pool as FakePool } from ${JSON.stringify(fakePgUrl)};
        const saved = [];
        export class Pool extends FakePool {
          async query(sql, params) { return answer(sql, params, () => super.query(sql, params)); }
          async connect() {
            const client = await super.connect();
            return { ...client, query: (sql, params) => answer(sql, params, () => client.query(sql, params)) };
          }
        }
        async function answer(sql, params, otherwise) {
          const of = () => saved.filter((row) => row.tenant === params[0]);
          if (/^SELECT data FROM ONLY public\\.decisions WHERE tenant_id = \\$1 ORDER BY/.test(sql)) return { rows: of().reverse().slice(0, params[1]).map((row) => ({ data: row.data })) };
          if (/^SELECT COUNT\\(\\*\\)::int AS n FROM ONLY public\\.decisions WHERE tenant_id = \\$1/.test(sql)) return { rows: [{ n: of().length }] };
          const done = await otherwise();
          if (/^\\s*INSERT INTO public\\.decisions/.test(sql)) saved.push({ tenant: params[1], data: JSON.parse(params[4]) });
          return done;
        }
        export default { Pool };
      `);
      const listHooks = pathResolve(work, "list-hooks.mjs");
      await writeFile(listHooks, `
        export async function resolve(specifier, context, next) {
          return specifier === "pg" ? { url: ${JSON.stringify(pathToFileURL(listPool).href)}, shortCircuit: true } : next(specifier, context);
        }
      `);
      const listRegister = pathResolve(work, "list-register.mjs");
      await writeFile(listRegister, `
        import { register } from "node:module";
        register(${JSON.stringify(pathToFileURL(listHooks).href)});
      `);
      const PORT7H = await freePort();
      const bootedH = await bootFakePg(PORT7H, seed, {}, listRegister);
      server7h = bootedH.child;
      const asOperator = { authorization: `Bearer ${KEYS.operator}`, "content-type": "application/json" };
      const savedH = await fetch(`http://localhost:${PORT7H}/api/v1/decisions/evaluate`, {
        method: "POST",
        headers: asOperator,
        body: JSON.stringify({ identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" }),
      });
      const savedHBody = await savedH.json().catch(() => null);
      const listH = await fetch(`http://localhost:${PORT7H}/api/v1/decisions`, { headers: asOperator });
      const listHBody = await listH.json().catch(() => null);
      check("decision list (durable): it holds the saved decision and says it came from the database",
        bootedH.up === true && savedH.status === 200 && listH.status === 200 &&
        listHBody?.total === 1 && listHBody?.decisions?.[0]?.id === savedHBody?.decision?.decisionId &&
        listHBody?.source === "durable");
      server7h.kill("SIGTERM");
      server7h = undefined;
    } finally {
      server7a?.kill("SIGTERM");
      server7b?.kill("SIGTERM");
      server7c?.kill("SIGTERM");
      server7d?.kill("SIGTERM");
      server7h?.kill("SIGTERM");
      server7e?.kill("SIGTERM");
      server7f?.kill("SIGTERM");
      server7g?.kill("SIGTERM");
      await rm(work, { recursive: true, force: true });
    }
  }

  // ── idempotency replay: the retry that must not double ───────────────────
  // A frontline device re-sends after connectivity drops mid-response. With
  // Idempotency-Key set, the repeat must replay the FIRST outcome — same
  // decision id, marked as a replay — not mint a second decision. Scoping is
  // asserted from three sides: same key + same caller replays, a different
  // key executes fresh, and the same key under a DIFFERENT bearer executes
  // fresh (one tenant's key must never serve another tenant's response).
  {
    const evalBody = { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" };
    const post = (token, key) => fetch(`${BASE}/v1/decisions/evaluate`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        ...(key ? { "idempotency-key": key } : {}),
      },
      body: JSON.stringify(evalBody),
    });

    const first = await post(KEYS.operator, "retry-abc");
    const firstJson = await first.json();
    const replay = await post(KEYS.operator, "retry-abc");
    const replayJson = await replay.json();
    check("idempotency: the same key replays the same decision, not a second one",
      first.status === 200 && replay.status === 200 &&
      typeof firstJson?.decision?.decisionId === "string" &&
      firstJson.decision.decisionId === replayJson?.decision?.decisionId);
    check("idempotency: a replay says it is one (Idempotency-Replay: true), a fresh execution does not",
      first.headers.get("idempotency-replay") === null &&
      replay.headers.get("idempotency-replay") === "true");

    const otherKey = await post(KEYS.operator, "retry-def");
    const otherKeyJson = await otherKey.json();
    check("idempotency: a different key executes fresh",
      otherKeyJson?.decision?.decisionId !== firstJson?.decision?.decisionId &&
      otherKey.headers.get("idempotency-replay") === null);

    const noKey = await post(KEYS.operator);
    const noKeyJson = await noKey.json();
    check("idempotency: no key means no replay semantics — every send executes",
      noKeyJson?.decision?.decisionId !== firstJson?.decision?.decisionId);

    // Review finding: a key must be BOUND to its payload. The same key with a
    // DIFFERENT body must execute fresh — replaying request A's response to
    // request B as a 200 would hand the caller the wrong session/decision with
    // no way to tell. (The key now includes a body digest; different payload =
    // different cache entry, so the mismatch can never serve a stale answer.)
    const differentBody = await fetch(`${BASE}/v1/decisions/evaluate`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${KEYS.operator}`, "idempotency-key": "retry-abc" },
      body: JSON.stringify({ ...evalBody, identityRef: "nurse.expired-training" }),
    });
    const differentBodyJson = await differentBody.json();
    check("idempotency: the same key with a DIFFERENT body executes fresh — never the wrong cached response",
      differentBodyJson?.decision?.decisionId !== firstJson?.decision?.decisionId &&
      differentBody.headers.get("idempotency-replay") === null);

    const crossTenant = await post(KEYS.owner, "retry-abc");
    const crossTenantJson = await crossTenant.json();
    check("idempotency: the same key under a different bearer executes fresh — keys are caller-scoped",
      crossTenant.status === 200 &&
      crossTenantJson?.decision?.decisionId !== firstJson?.decision?.decisionId &&
      crossTenant.headers.get("idempotency-replay") === null);
  }

  // ── session lifecycle ───────────────────────────────────────────────────
  // These four routes are documented in the OpenAPI spec and registered in the
  // server, and the string "/v1/sessions" appeared ZERO times in this file: the
  // whole start → read → refresh → end lifecycle was published and never once
  // exercised. In a product whose premise is that trust is re-earned per session,
  // that is the surface least able to afford being unverified.
  const started = await req("POST", "/v1/sessions/start", {
    token: KEYS.operator,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session", ttlSeconds: 600 },
  });
  check("session start → 200", started.status === 200);
  check("session start returns a session and the decision that opened it", typeof started.json?.session?.id === "string" && started.json?.decision?.decisionId !== undefined);
  check("a started session is active with an expiry", started.json?.session?.status === "active" && typeof started.json?.session?.expiresAt === "string");
  const sessionId = started.json?.session?.id ?? "";
  // WHY the session was gated rides on the session record itself (#156, child of
  // #47): the reason codes and evidence snapshot id the gating decision returned,
  // on the start response and on a later read of the same session.
  check("a started session carries the gating decision's reasonCodes and evidenceSnapshotId (#156)",
    Array.isArray(started.json?.decision?.reasonCodes) &&
    JSON.stringify(started.json?.session?.reasonCodes) === JSON.stringify(started.json.decision.reasonCodes) &&
    typeof started.json?.decision?.evidenceSnapshotId === "string" &&
    started.json?.session?.evidenceSnapshotId === started.json.decision.evidenceSnapshotId);

  const fetched = await req("GET", `/v1/sessions/${sessionId}`, { token: KEYS.operator });
  check("session read → 200 for the tenant that started it", fetched.status === 200 && fetched.json?.session?.id === sessionId);
  check("a session read back keeps the gating reasonCodes and evidenceSnapshotId (#156)",
    JSON.stringify(fetched.json?.session?.reasonCodes) === JSON.stringify(started.json?.decision?.reasonCodes) &&
    fetched.json?.session?.evidenceSnapshotId === started.json?.decision?.evidenceSnapshotId);

  // Cross-tenant isolation is the property that matters most here: a session id is
  // a bearer-ish handle, and another tenant holding it must still get nothing.
  const otherTenant = await req("GET", `/v1/sessions/${sessionId}`, { token: KEYS.atlas });
  check("session read from ANOTHER tenant → 404, never the session", otherTenant.status === 404 && otherTenant.json?.session === undefined);

  // session:read vs session:write, pinned with ONE principal so the pair cannot
  // pass vacuously: the auditor role holds session:read and not session:write,
  // so the same token that reads a session at 200 must be refused a refresh at
  // 403. These routes were the durable-path authorization gate's last
  // exemption — authenticated-only until session:* joined the Permission union.
  const auditorRead = await req("GET", `/v1/sessions/${sessionId}`, { token: KEYS.auditor });
  check("session read as auditor → 200 (session:read granted to the read-only role)",
    auditorRead.status === 200 && auditorRead.json?.session?.id === sessionId);
  const auditorRefresh = await req("POST", `/v1/sessions/${sessionId}/refresh`, { token: KEYS.auditor, body: { ttlSeconds: 900 } });
  check("session refresh as auditor → 403 (read-only means the session cannot be moved)",
    auditorRefresh.status === 403 && auditorRefresh.json?.error === "forbidden");
  const auditorEnd = await req("POST", `/v1/sessions/${sessionId}/end`, { token: KEYS.auditor });
  check("session end as auditor → 403", auditorEnd.status === 403);
  const auditorStart = await req("POST", "/v1/sessions/start", {
    token: KEYS.auditor,
    body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" },
  });
  // Honest scope: for the auditor this 403 comes from decision:evaluate, which
  // runs first in the start route — no demo role holds evaluate without
  // session:write, so the pure session:write start-denial has no live probe.
  // What IS pinned: a read-only principal cannot open a session by any path,
  // and no durable write happens on the way to the refusal.
  check("session start as auditor → 403 (refused before any durable write, via the evaluate gate)",
    auditorStart.status === 403 && auditorStart.json?.session === undefined);

  const refreshed = await req("POST", `/v1/sessions/${sessionId}/refresh`, { token: KEYS.operator, body: { ttlSeconds: 900 } });
  // Both timestamps are finiteness-checked before the comparison. A bare
  // `Date.parse(a) > Date.parse(b)` is false when either side is unparseable,
  // which here happens to fail the assertion — the safe direction — but relying
  // on that is relying on which branch is permissive, and that is exactly the
  // reasoning that let a real fail-open ship in verifyStepUp. Assert the
  // precondition instead of depending on the accident.
  const refreshedExpMs = Date.parse(refreshed.json?.session?.expiresAt);
  const startedExpMs = Date.parse(started.json?.session?.expiresAt);
  check("session refresh → 200 and extends the expiry", refreshed.status === 200
    && Number.isFinite(refreshedExpMs) && Number.isFinite(startedExpMs)
    && refreshedExpMs > startedExpMs);
  const refreshOther = await req("POST", `/v1/sessions/${sessionId}/refresh`, { token: KEYS.atlas, body: {} });
  check("session refresh from another tenant → 404", refreshOther.status === 404);

  const unknownGet = await req("GET", "/v1/sessions/sess_does_not_exist", { token: KEYS.operator });
  check("unknown session id → 404, never a fabricated session", unknownGet.status === 404 && unknownGet.json?.session === undefined);
  const unknownEnd = await req("POST", "/v1/sessions/sess_does_not_exist/end", { token: KEYS.operator });
  check("ending an unknown session → 404, not a cheerful success", unknownEnd.status === 404);

  const ended = await req("POST", `/v1/sessions/${sessionId}/end`, { token: KEYS.operator });
  check("session end → 200 and the session is no longer active", ended.status === 200 && ended.json?.session?.status !== "active");
  // The one that would actually hurt: an ended session must not be revivable, or
  // "end" is advisory rather than an control.
  const refreshAuditCount = async () => {
    const t = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
    const m = t.match(/signalgrid_audit_events_total\{event_type="session\.refresh"\} (\d+)/);
    return m ? Number(m[1]) : 0;
  };
  const refreshAuditBefore = await refreshAuditCount();
  const refreshAfterEnd = await req("POST", `/v1/sessions/${sessionId}/refresh`, { token: KEYS.operator, body: { ttlSeconds: 900 } });
  check("a refresh that did not happen appends no session.refresh audit row",
    (await refreshAuditCount()) === refreshAuditBefore);
  // 404, specifically — not merely "not a 200 with active". The store used to hand
  // the ENDED session object back and the route answered 200 with status "ended"
  // plus a session.refresh audit row for a refresh that never happened; the old
  // assertion here accepted that.
  check("an ENDED session cannot be refreshed: 404, no cheerful echo of the dead session",
    refreshAfterEnd.status === 404 && refreshAfterEnd.json?.session === undefined);

  const sessionNoAuth = await req("POST", "/v1/sessions/start", { body: { identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session" } });
  check("session start without a token → 401", sessionNoAuth.status === 401);

  // ── admin actions leave an audit trail, witnessed at /metrics ─────────────
  // The durable ledger has no HTTP route (docs/BACKUP_AND_RESTORE.md, on
  // purpose), so route-level emission is witnessed by the counter incremented
  // BESIDE each appendAuditRecord call. The ledger's own correctness —
  // chaining, redaction, tamper-evidence — is proof:audit-ledger's job; what
  // this pins is the wiring: the lifecycle exercised above must have fired
  // exactly these event types. A connector sync trigger is exercised here so
  // its event joins the assertion.
  {
    const syncTrigger = await req("POST", "/v1/connectors/conn_tenant_northwind_entra_intune/sync", { token: KEYS.owner });
    check("connector sync trigger → 200 (fixture pipeline)", syncTrigger.status === 200);

    const metricsText = await (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
    const counted = (eventType) => {
      const m = metricsText.match(new RegExp(`signalgrid_audit_events_total\\{event_type="${eventType}"\\} (\\d+)`));
      return m ? Number(m[1]) : 0;
    };
    check("audit trail: session.start events were appended for the sessions started above", counted("session.start") >= 1);
    check("audit trail: session.refresh appended", counted("session.refresh") >= 1);
    check("audit trail: session.end appended", counted("session.end") >= 1);
    check("audit trail: policy.draft.created appended for the accepted draft above", counted("policy.draft.created") >= 1);
    check("audit trail: connector.sync.triggered appended", counted("connector.sync.triggered") >= 1);
  }

  // ── connector health and evidence freshness, derived from held state (plan row 33) ──
  // The two series the lab-telemetry row named as missing. Each is read off what
  // the core HOLDS at scrape time, never counted beside a route, so a re-sync moves
  // the gauge. Every series is written on every scrape, zeros included: a series
  // that is absent when nothing is unhealthy is one an alert cannot tell from a
  // scrape that lost the metric. `unknown` folds any value outside the declared
  // vocabulary and must be 0 on a clean tree.
  {
    const KINDS = ["microsoft-entra-intune", "dockbridge-custody", "wfm-shift", "unknown"];
    const STATUSES = ["healthy", "degraded", "never_synced", "unknown"];
    const FRESHNESS = ["fresh", "stale", "expired", "missing", "unknown"];
    const scrape = async () => (await fetch(`${BASE.replace(/\/api$/, "")}/metrics`)).text();
    const gauge = (text, name, labels) => {
      const m = text.match(new RegExp(`^${name}\\{${labels.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\} (\\d+)$`, "m"));
      return m ? Number(m[1]) : null;
    };
    const conn = (text, kind, status) => gauge(text, "signalgrid_connectors", `kind="${kind}",status="${status}"`);
    const fresh = (text, f) => gauge(text, "signalgrid_evidence_signals", `freshness="${f}"`);

    // The sync above already ran; read the status it actually produced rather than assuming healthy.
    const mine = await req("GET", "/v1/connectors", { token: KEYS.owner });
    const synced = (mine.json?.connectors ?? []).find((c) => c.id === "conn_tenant_northwind_entra_intune");
    const text = await scrape();

    check("connector-health: every kind x status series is present, zeros included",
      KINDS.every((k) => STATUSES.every((s) => conn(text, k, s) !== null)));
    check("evidence freshness: every freshness series is present, zeros included",
      FRESHNESS.every((f) => fresh(text, f) !== null));
    check("connector-health: the synced entra-intune connector is counted under the status the sync produced",
      typeof synced?.status === "string" && (conn(text, "microsoft-entra-intune", synced.status) ?? 0) >= 1);
    check("connector-health: every status=\"unknown\" series is 0 on the clean tree",
      KINDS.every((k) => conn(text, k, "unknown") === 0) && STATUSES.every((s) => conn(text, "unknown", s) === 0));
    check("evidence freshness: the freshness=\"unknown\" series is 0 on the clean tree",
      fresh(text, "unknown") === 0);

    // One owner key per seeded tenant. KEYS above omits meridian and civic, and a
    // sum over KEYS alone undercounts what the process holds; a tenant added to the
    // seed without a key here turns this red, which is the safe direction.
    const OWNER_PER_TENANT = [KEYS.owner, KEYS.atlas, "sgk_demo_meridian_owner", KEYS.vero, KEYS.forge, KEYS.orion, "sgk_demo_civic_owner"];
    let held = 0;
    for (const key of OWNER_PER_TENANT) {
      const listed = await req("GET", "/v1/connectors", { token: key });
      held += (listed.json?.connectors ?? []).length;
    }
    let exported = 0;
    for (const k of KINDS) for (const s of STATUSES) exported += conn(text, k, s) ?? 0;
    check("connector-health: the status series total equals the connectors the core holds across the seeded tenants",
      held > 0 && exported === held);
    check("evidence freshness: the core holds signals, so the freshness series are not all zero",
      FRESHNESS.reduce((n, f) => n + (fresh(text, f) ?? 0), 0) > 0);
    // The demo seed holds stale and missing evidence. A core inventory that called
    // every held signal fresh would zero these while the evidence is still held.
    check("evidence freshness: the seeded stale and missing evidence reaches the gauge (not all fresh)",
      (fresh(text, "stale") ?? 0) > 0 && (fresh(text, "missing") ?? 0) > 0);
    check("/metrics still carries no tenant-shaped text after the two new series",
      !text.includes("tenant"));
  }

  // ── OPERATIONAL PROBES MUST NOT BE THROTTLED (backlog row 94) ─────────────
  //
  // `lib/profile.ts` keeps /healthz and /readyz outside the GA fence because an
  // orchestrator "would treat a fenced 404 as a dead instance and restart a
  // working server". The global limiter reintroduced that failure by a different
  // route: a probe that gets a 429 reads as an unhealthy instance, and it happens
  // under load — exactly when a false unhealthy verdict costs the most. Measured
  // before the fix with SIGNALGRID_GLOBAL_RATE_LIMIT=5: /api/healthz, /api/readyz
  // and /metrics all returned 429 within twelve requests.
  //
  // /metrics is asserted in BOTH configurations on purpose. It is a data surface,
  // not a liveness signal, so its exemption is conditional on being authenticated:
  // with no METRICS_TOKEN the endpoint is open and the limiter is the only
  // protection left, so the limit must STAY. Asserting only the exempt half would
  // pass just as well against an unconditional skip, which is the unsafe version.
  // Poll a short-lived server until /healthz answers (shared by every spawned server below).
  const waitReady = async (port, bootLogged = () => true) => {
    const start = Date.now();
    while (Date.now() - start < 15000) {
      try { if ((await fetch(`http://localhost:${port}/api/healthz`)).ok && bootLogged()) return true; } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
  };
  {
    const spawnLimited = (port, extraEnv) => spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(port), LOG_LEVEL: "silent", SIGNALGRID_GLOBAL_RATE_LIMIT: "5", ...extraEnv },
      stdio: ["ignore", "ignore", "inherit"],
    });
    // Burn well past the limit of 5, then report what the path answers.
    const hammer = async (port, path) => {
      const seen = [];
      for (let i = 0; i < 12; i++) seen.push((await fetch(`http://localhost:${port}${path}`)).status);
      return seen;
    };

    // DISTINCT PORTS, and that is not tidiness: these two were 5314 and 5315, the
    // ports server5 and server6 above bind. Neither of those is awaited on
    // SIGTERM before the spawn below rebinds, so a slow shutdown would have this
    // probe answering against a still-dying server. A flake, not a fail-open (the
    // positive controls below would go red, not green) — and cheaper to remove
    // than to reason about.
    const PORT_OPEN = await freePort();
    const openServer = spawnLimited(PORT_OPEN, {});
    try {
      check("rate-limit probe server (no METRICS_TOKEN) becomes ready", (await waitReady(PORT_OPEN)) === true);
      check("liveness is never throttled", !(await hammer(PORT_OPEN, "/api/healthz")).includes(429));
      check("readiness is never throttled", !(await hammer(PORT_OPEN, "/api/readyz")).includes(429));
      // The fail-closed half: unauthenticated /metrics keeps its only protection.
      check("an UNAUTHENTICATED /metrics is still rate limited", (await hammer(PORT_OPEN, "/metrics")).includes(429));
      // The positive control for every "not throttled" assertion above: prove the
      // limiter is actually engaged on this server. Without this, all three pass
      // just as well against a limiter that was accidentally disabled entirely.
      check("the limiter is still engaged on ordinary routes", (await hammer(PORT_OPEN, "/api/v1/keys")).includes(429));
      // And that the exemption is EXACT, not a prefix: a path merely starting with
      // an exempt one must not inherit the exemption.
      const near = await fetch(`http://localhost:${PORT_OPEN}/api/healthz-and-more`);
      check("a path that only STARTS with an exempt one is not exempt", near.status === 429);
    } finally {
      openServer.kill("SIGTERM");
    }

    const PORT_TOKEN = await freePort();
    const tokenServer = spawnLimited(PORT_TOKEN, { METRICS_TOKEN: "row94-probe-token" });
    try {
      check("rate-limit probe server (METRICS_TOKEN set) becomes ready", (await waitReady(PORT_TOKEN)) === true);
      const scraped = await hammer(PORT_TOKEN, "/metrics");
      check("an AUTHENTICATED /metrics is exempt from the limiter", !scraped.includes(429));
      check("...and still refuses a scrape with no bearer — exempt from the limiter is not exempt from auth", scraped.every((s) => s === 401));
    } finally {
      tokenServer.kill("SIGTERM");
    }
  }

  // ── the /v1 limiter buckets by CALLER, not by the rotatable bearer ───────
  //
  // The limiter runs upstream of authentication (it must — a 429 has to be
  // answerable before a JWKS fetch), so it keys off the bearer itself. Keying the
  // RAW bearer meant a refreshed OIDC JWT, or two tokens minted concurrently for the
  // same subject, each got a brand-new bucket: the window reset on the caller's
  // schedule and the limit did not limit.
  //
  // Driven over the wire, because the defect is invisible in a unit call: TWO
  // DIFFERENT tokens carrying the SAME iss/sub must share one bucket, and
  // `ratelimit-remaining` is what says whether they did. A fresh `sub` per run keeps
  // this independent of every other request this file has made.
  {
    const seg = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    // Structurally a JWT, signed by nobody — it is REJECTED (401) by the auth
    // middleware behind the limiter, which is the point: the bucket is charged
    // before anyone knows whether the token is good.
    const jwt = (claims) => `${seg({ alg: "RS256", typ: "JWT" })}.${seg(claims)}.${"c".repeat(16)}`;
    const sub = `rate-probe-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const iss = "https://idp.example.test/";
    const t1 = jwt({ iss, sub, iat: 1 });
    const t2 = jwt({ iss, sub, iat: 2 });
    check("the two probe tokens really are different bearers", t1 !== t2);
    const r1 = await req("GET", "/v1/context", { token: t1 });
    const r2 = await req("GET", "/v1/context", { token: t2 });
    const rem1 = Number(r1.headers.get("ratelimit-remaining"));
    const rem2 = Number(r2.headers.get("ratelimit-remaining"));
    check("both probe requests are rejected by AUTH, behind the limiter (the limiter still charged them)", r1.status === 401 && r2.status === 401);
    check("the limiter reports a remaining count for both (the assertion below is not vacuous)", Number.isFinite(rem1) && Number.isFinite(rem2));
    check(
      "a SECOND, different JWT with the same iss/sub counts against the SAME bucket — a token refresh does not reset the window",
      rem2 === rem1 - 1,
    );
    // The other direction, so this cannot pass by bucketing everyone together: a
    // DIFFERENT subject must get its own bucket, at the same remaining count t1 saw.
    const other = await req("GET", "/v1/context", { token: jwt({ iss, sub: `${sub}-other`, iat: 1 }) });
    check("a different subject gets its OWN bucket — per-caller, not one global bucket", Number(other.headers.get("ratelimit-remaining")) === rem1);
  }

  // ── transport hygiene ───────────────────────────────────────────────────
  check("rate-limit headers present", allow.headers.get("ratelimit-limit") !== null);
  check("security header x-content-type-options set", allow.headers.get("x-content-type-options") === "nosniff");
  check("framework header x-powered-by is not disclosed", allow.headers.get("x-powered-by") === null);
  check("request id echoed", typeof allow.headers.get("x-request-id") === "string");
  // The echo is bounded BY SHAPE (2026-09-05): the header is hashed into the audit
  // chain as the row's provenance, so a free-form value let a caller choose the
  // correlation id of a tamper-evident record. "Is a string" cannot see that.
  {
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const forged = "a".repeat(129);
    const r1 = await fetch(`${BASE}/healthz`, { headers: { "x-request-id": forged } });
    check("x-request-id over 128 chars is NOT echoed; a uuid is minted instead", r1.headers.get("x-request-id") !== forged && UUID.test(r1.headers.get("x-request-id") ?? ""));
    const r2 = await fetch(`${BASE}/healthz`, { headers: { "x-request-id": "a b\tc" } });
    check("x-request-id with whitespace is NOT echoed; a uuid is minted instead", r2.headers.get("x-request-id") !== "a b\tc" && UUID.test(r2.headers.get("x-request-id") ?? ""));
    const r3 = await fetch(`${BASE}/healthz`, { headers: { "x-request-id": "trace-1.2_3" } });
    check("a conforming x-request-id IS echoed (the boundary is a shape, not a refusal of correlation)", r3.headers.get("x-request-id") === "trace-1.2_3");
  }

  // ── the five routes the coverage check found unexercised ─────────────────
  // Registered and documented, never called. Found by the check below rather than
  // by reading the test, which is the point of having it.
  const ctx = await req("GET", "/v1/context", { token: KEYS.operator });
  // ── ASSURANCE POSTURE (Blocker 10) ────────────────────────────────────────────
  //
  // Every field is DERIVED, so the test's job is to prove it tracks reality rather
  // than reporting a constant. `stepUpAnswerable` is the one that matters: it is the
  // difference between "the gate returned step_up" and "this deployment can resolve
  // one", and it is asserted in BOTH profiles — true here where every router is
  // mounted, false under the gateway profile below. A field that reads the same in
  // both would be a label, not a measurement.
  check("assurance: signals are fixtures under the review-demo default (not a claim about a real device)",
    ctx.json?.assurance?.signalSource === "fixtures");
  check("assurance: a verdict is advisory — SignalGrid actuates nothing on any device",
    ctx.json?.assurance?.verdictEffect === "advisory");
  check("assurance: step_up IS answerable under review-demo (the step-up routes are mounted)",
    ctx.json?.assurance?.stepUpAnswerable === true);
  // THE DERIVATION'S POSITIVE CONTROL. The assertion above used to be a decoration:
  // `stepUpAnswerable` was the literal `true` under this profile, so renaming every
  // /v1/step-up route (proven by planting exactly that) left the field claiming a
  // capability the process did not have while the test stayed green. The field now
  // derives from the routes THIS PROCESS MOUNTED, passed through the fence a request
  // would meet — so the field and the wire must agree, and this probe is the wire.
  // A 404 here would mean nothing is mounted to answer a step_up.
  const stepUpProbe = await req("POST", "/v1/step-up/challenge", { token: KEYS.operator, body: {} });
  check("assurance: stepUpAnswerable agrees with the WIRE — a step-up route is mounted and answers something other than 404",
    stepUpProbe.status !== 404 && ctx.json?.assurance?.stepUpAnswerable === true);
  check("context → 200 with the caller's principal and tenant", ctx.status === 200 && typeof ctx.json?.tenant?.id === "string" && typeof ctx.json?.principal !== "undefined");
  const ctxNoAuth = await req("GET", "/v1/context", {});
  check("context without a token → 401", ctxNoAuth.status === 401);

  const versions = await req("GET", "/v1/policies/pol_tenant_northwind_shared_device/versions", { token: KEYS.owner });
  check("policy versions listed → 200", versions.status === 200 && Array.isArray(versions.json?.versions ?? versions.json?.policyVersions));

  const hooks = await req("GET", "/v1/webhooks", { token: KEYS.owner });
  check("webhook endpoints listed → 200", hooks.status === 200 && Array.isArray(hooks.json?.endpoints));

  const connectorId = (connectors.json?.connectors ?? [])[0]?.id ?? "";
  const syncRuns = await req("GET", `/v1/connectors/${connectorId}/sync-runs`, { token: KEYS.owner });
  check("connector sync-runs listed → 200", syncRuns.status === 200 && Array.isArray(syncRuns.json?.syncRuns));
  const synced = await req("POST", `/v1/connectors/${connectorId}/sync`, { token: KEYS.owner });
  check("connector sync → 200 and records a run", synced.status === 200 && typeof synced.json?.syncRun === "object");
  // Triggering a sync is a write: an auditor must not be able to.
  const syncAsAuditor = await req("POST", `/v1/connectors/${connectorId}/sync`, { token: KEYS.auditor });
  check("connector sync refused for a read-only auditor", syncAsAuditor.status === 403);

  // ── Seventh short-lived server: beta tier WITH the live-integrations flag ──────
  // SIGNALGRID_LIVE_INTEGRATIONS=true on beta/prod once made /v1/context report
  // signalSource:"live" while every verdict came from fixture records — a posture no
  // code path provided. The field now derives from the connectors the core holds.
  // `tier` is asserted first so the env is proven to have taken effect; without that
  // the second assertion would pass vacuously on a server that ignored the env.
  {
    const PORT7 = await freePort();
    const BASE7 = `http://localhost:${PORT7}/api`;
    const server7 = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT7), NODE_ENV: "production", LOG_LEVEL: "silent",
        SIGNALGRID_TIER: "beta", SIGNALGRID_LIVE_INTEGRATIONS: "true" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      check("beta-tier server (live flag set) came up", await waitReady(PORT7));
      const ctx7 = await fetch(`${BASE7}/v1/context`, { headers: { authorization: `Bearer ${KEYS.operator}` } });
      const a7 = (await ctx7.json().catch(() => null))?.assurance;
      check("assurance: the env took effect — tier reads beta", a7?.tier === "beta");
      check("assurance: with the live flag SET, signalSource is STILL fixtures — the flag can no longer assert a posture the core does not have",
        a7?.signalSource === "fixtures");
    } finally {
      server7.kill("SIGTERM");
    }
  }

  // ── Eighth short-lived server: the /v1/metrics WINDOW under a real cap ────────
  // SIGNALGRID_MAX_DECISIONS_PER_TENANT makes the capped branch reachable in five
  // evaluates instead of five thousand. The cap is asserted to have TAKEN EFFECT
  // (maxPerTenant === 3) BEFORE anything is concluded from `capped` — without that, a
  // server ignoring the env would pass vacuously.
  {
    const PORT8 = await freePort();
    const BASE8 = `http://localhost:${PORT8}/api`;
    const server8 = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT8), NODE_ENV: "production", LOG_LEVEL: "silent",
        SIGNALGRID_MAX_DECISIONS_PER_TENANT: "3" },
      stdio: ["ignore", "ignore", "inherit"],
    });
    try {
      check("capped-metrics server came up", await waitReady(PORT8));
      const call = async (method, path, body) => {
        const res = await fetch(`${BASE8}${path}`, {
          method,
          headers: { authorization: `Bearer ${KEYS.operator}`, ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
        });
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      for (let i = 0; i < 5; i += 1) {
        await call("POST", "/v1/decisions/evaluate", {
          identityRef: "nurse.compliant", deviceRef: "ipad-ward-01", workflowKey: "clinical-session",
        });
      }
      const m8 = await call("GET", "/v1/metrics");
      check("capped metrics → 200", m8.status === 200);
      check("metrics window: the env took effect — maxPerTenant reads 3", m8.json?.metrics?.window?.maxPerTenant === 3);
      check("metrics window: past the cap the response SAYS capped=true", m8.json?.metrics?.window?.capped === true);
      check("metrics window: decisionsConsidered reports the retained 3, not the 5 evaluated",
        m8.json?.metrics?.window?.decisionsConsidered === 3);
      check("metrics window: totalDecisions agrees with the window it was computed over",
        m8.json?.metrics?.totalDecisions === 3);
    } finally {
      server8.kill("SIGTERM");
    }
  }

  // ── Ninth short-lived server: an INVALID cap must refuse to boot ──────────────
  // Asserted by watching the process die, not by reading the code that says it would.
  {
    const PORT9 = await freePort();
    const bad = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT9), NODE_ENV: "production", LOG_LEVEL: "silent",
        SIGNALGRID_MAX_DECISIONS_PER_TENANT: "0" },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const exitCode = await new Promise((resolve) => {
      const timer = setTimeout(() => { bad.kill("SIGKILL"); resolve("still-running"); }, 8000);
      bad.on("exit", (code) => { clearTimeout(timer); resolve(code); });
    });
    check("invalid SIGNALGRID_MAX_DECISIONS_PER_TENANT refuses at boot (non-zero exit, never a silent default)",
      exitCode !== "still-running" && exitCode !== 0);
  }

  // ── Tenth short-lived server: a BLANK-BUT-SET METRICS_TOKEN must refuse to boot ──
  //
  // `process.env.METRICS_TOKEN?.trim()` used as a truthiness guard treats "" and "   "
  // exactly like unset, so an operator who set the variable and got the quoting wrong
  // believed /metrics was bearer-protected while it was served OPEN — an unusable
  // configuration value LOOSENING the answer, which golden rule 2 forbids. Asserted by
  // watching the process die, the same way the cap above is, and paired with a control
  // that proves it is the BLANKNESS being refused and not the variable's presence.
  {
    const PORT10 = await freePort();
    const startBlank = (value) => spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT10), NODE_ENV: "production", LOG_LEVEL: "silent", METRICS_TOKEN: value },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const exitOf = (child) => new Promise((resolveExit) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolveExit("still-running"); }, 8000);
      child.on("exit", (code) => { clearTimeout(timer); resolveExit(code); });
    });
    const blankExit = await exitOf(startBlank(""));
    check("METRICS_TOKEN=\"\" refuses at boot (never a silently unauthenticated /metrics)",
      blankExit !== "still-running" && blankExit !== 0);
    const whitespaceExit = await exitOf(startBlank("   "));
    check("METRICS_TOKEN=\"   \" refuses at boot too — the check is on the TRIMMED value",
      whitespaceExit !== "still-running" && whitespaceExit !== 0);
    // POSITIVE CONTROL: a real token boots. Without this, the two refusals above pass
    // just as well on a server that cannot start for any reason at all.
    const realToken = startBlank("row-f5-real-token");
    try {
      check("...and a NON-blank METRICS_TOKEN boots normally (so the refusals above are about blankness)",
        await waitReady(PORT10));
    } finally {
      realToken.kill("SIGTERM");
      await exitOf(realToken);
    }

    // ── THE ROTATION WINDOW, on the wire (DR-010 rule 4) ───────────────────
    // `lib/secret-model` gives every secret a `_NEXT` successor, accepted alongside the
    // current value while both are set. proof:secrets pins the accessor; this pins
    // that a RUNNING server honours it, because a rotation window that exists only
    // in a library is a rotation nobody can perform. The blank-but-set refusal above
    // is asserted for the successor too — a blank _NEXT is as much a
    // misconfiguration as a blank base variable, and a server that shrugged at one
    // while refusing the other would teach an operator the wrong lesson.
    {
      const CURRENT = "rotation-current-token";
      const SUCCESSOR = "rotation-successor-token";
      const rotating = spawn("node", [serverEntry], {
        env: { ...process.env, PORT: String(PORT10), NODE_ENV: "production", LOG_LEVEL: "silent",
          METRICS_TOKEN: CURRENT, METRICS_TOKEN_NEXT: SUCCESSOR },
        stdio: ["ignore", "ignore", "ignore"],
      });
      try {
        check("a rotating server (METRICS_TOKEN + METRICS_TOKEN_NEXT) boots", await waitReady(PORT10));
        const scrape = async (bearer) =>
          (await fetch(`http://localhost:${PORT10}/metrics`, bearer === null ? {} : { headers: { authorization: `Bearer ${bearer}` } })).status;
        check("mid-rotation the CURRENT metrics bearer still works", (await scrape(CURRENT)) === 200);
        check("...and the SUCCESSOR works too — the window is open, so a scraper can move without an outage",
          (await scrape(SUCCESSOR)) === 200);
        check("...and a third value is still refused: the window widens to TWO, not to any",
          (await scrape("rotation-some-other-token")) === 401 && (await scrape(null)) === 401);
      } finally {
        rotating.kill("SIGTERM");
        await exitOf(rotating);
      }
      const blankNext = spawn("node", [serverEntry], {
        env: { ...process.env, PORT: String(PORT10), NODE_ENV: "production", LOG_LEVEL: "silent",
          METRICS_TOKEN: CURRENT, METRICS_TOKEN_NEXT: "   " },
        stdio: ["ignore", "ignore", "ignore"],
      });
      const blankNextExit = await exitOf(blankNext);
      check("a blank-but-set METRICS_TOKEN_NEXT refuses at boot, exactly as a blank METRICS_TOKEN does",
        blankNextExit !== "still-running" && blankNextExit !== 0);
    }
  }

  // ── Eleventh short-lived server: the boot seeder must SAY what it did ───────────
  //
  // The seed loop swallowed every failure in a bare `catch {}` and the module imported
  // no logger, so all six seeds failing — or the demo operator key being absent
  // entirely — was indistinguishable at runtime from a healthy boot: the console just
  // started empty and nothing said why. It now emits one line after the loop, and this
  // reads that line off the process's own stdout rather than trusting the source.
  {
    const PORT11 = await freePort();
    const seedServer = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT11), NODE_ENV: "production", LOG_LEVEL: "info",
        SIGNALGRID_CORE: "demo", SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "configured" },
      stdio: ["ignore", "pipe", "inherit"],
    });
    const seedClosed = new Promise((r) => seedServer.once("close", r));
    let bootLog = "";
    seedServer.stdout.on("data", (chunk) => { bootLog += String(chunk); });
    try {
      check("boot-seed server came up", await waitReady(PORT11));
      const seedLine = bootLog.split("\n").find((l) => l.includes("boot seed"));
      const seedJson = (() => { try { return JSON.parse(seedLine ?? ""); } catch { return null; } })();
      check("boot seed: the loop REPORTS what it minted instead of failing silently",
        typeof seedLine === "string" && seedJson !== null);
      check("boot seed: the report carries real counts and a healthy boot minted every seed",
        seedJson?.total > 0 && seedJson?.minted === seedJson?.total && seedJson?.failed === 0);
    } finally {
      seedServer.kill("SIGTERM");
      await seedClosed;
    }
    check("estate shift-context: demo mode with SOURCE=configured emits no missing-shift warning through close",
      shiftContextWarnings(bootLog).length === 0);
  }

  // ── Twelfth short-lived server: the ESTATE core and its posture refresh loop ──
  //
  // SIGNALGRID_CORE=estate builds the core around a deployment's own tenant, with
  // posture read at boot through the read-only Graph posture connector. Everything
  // here is asserted against a RUNNING server rather than the source that describes
  // it: the estate core serves, it is NOT the demo core (no published demo bearers),
  // the boot read left a real sync run, and the refresh knob refuses the two
  // configurations that would leave an operator believing in a loop that never runs.
  // What the loop then DOES on each pass is proven deterministically by
  // `pnpm run proof:estate-refresh` — an interval this suite could only observe by
  // sleeping past the 30s floor, and a gate that sleeps is a gate people switch off.
  {
    const PORT12 = await freePort();
    const PORT13 = await freePort();
    const STUB_PORT = await freePort("127.0.0.1");
    const PORT14 = await freePort();
    const GATED_STUB_PORT = await freePort("127.0.0.1");
    const BASE12 = `http://localhost:${PORT12}/api`;
    // What the live transport actually put on the wire, recorded by the stub below.
    const graphStubSaw = [];
    const graphStubAuth = [];
    const ESTATE_OWNER = "estate-owner-token-for-the-api-suite";
    const estateEnv = (extra = {}) => ({
      ...process.env,
      PORT: String(PORT12),
      NODE_ENV: "production",
      LOG_LEVEL: "info",
      SIGNALGRID_CORE: "estate",
      SIGNALGRID_ESTATE_TENANT: "suite-estate",
      SIGNALGRID_ESTATE_OWNER_TOKEN: ESTATE_OWNER,
      ...extra,
    });
    const exitOf = (child) => new Promise((resolveExit) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolveExit("still-running"); }, 8000);
      child.on("exit", (code) => { clearTimeout(timer); resolveExit(code); });
    });

    const estate = spawn("node", [serverEntry], {
      env: estateEnv({ SIGNALGRID_ESTATE_REFRESH_SECONDS: "30" }),
      stdio: ["ignore", "pipe", "inherit"],
    });
    let estateLog = "";
    estate.stdout.on("data", (chunk) => { estateLog += String(chunk); });
    try {
      check("estate-core server came up", await waitReady(PORT12));
      const asOwner = async (path) => {
        const res = await fetch(`${BASE12}${path}`, { headers: { authorization: `Bearer ${ESTATE_OWNER}` } });
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      const ctx12 = await asOwner("/v1/context");
      check("estate core: the deployment's OWN bearer authenticates (the token came from the environment, not a seed)",
        ctx12.status === 200 && ctx12.json?.tenant?.slug === "suite-estate");
      const keys12 = await fetch(`${BASE12}/v1/keys`);
      const keysBody = await keys12.json().catch(() => null);
      check("estate core: /v1/keys publishes NO bearers — demoApiKeys() is refused on a non-demo core",
        Array.isArray(keysBody?.keys) && keysBody.keys.length === 0);
      const connectors12 = await asOwner("/v1/connectors");
      const estateConnector = connectors12.json?.connectors?.[0];
      check("estate core: the boot read left one connector, recorded in fixture mode (no live gate opened)",
        connectors12.status === 200 && connectors12.json?.connectors?.length === 1 && estateConnector?.mode === "fixture");
      const runs12 = await asOwner(`/v1/connectors/${estateConnector?.id}/sync-runs`);
      check("estate core: the boot posture read is recorded as a real sync run with normalized signals",
        runs12.status === 200 && runs12.json?.syncRuns?.length === 1 && runs12.json.syncRuns[0].signalsNormalized > 0);
      check("estate core: the refresh loop SAYS it started, with the interval it will use",
        estateLog.split("\n").some((l) => l.includes("posture refresh loop started") && l.includes("30")));
    } finally {
      estate.kill("SIGTERM");
      await exitOf(estate);
    }

    // Fresh company devices that differ in one fact each; SIGNALGRID_ESTATE_MIN_OS below declares ios=18.0.
    const liveFacts = [
      ["live-healthy", {}, "allow"],
      ["live-unencrypted", { isEncrypted: false }, "step_up"],
      ["live-old", { osVersion: "17.9" }, "step_up"],
      ["live-ipados", { operatingSystem: "iPadOS" }, "step_up"],
      ["live-jailbroken", { jailBroken: "True" }, "step_up"],
      ["live-risky", { userId: "live-user-003" }, "step_up"],
      ["live-colleague", { userId: "live-user-004" }, "allow"],
    ];

    // ── The SAME server, reading LIVE, against a stub Graph ──────────────────
    //
    // Everything above runs the estate core in FIXTURE mode, so every launch-status
    // family reads `simulated`. A label that can only ever print one word is a
    // constant, and this repo has shipped one of those before (`stepUpAnswerable` was
    // the literal `true`). So the other arm is exercised for real: the live transport
    // in the BUILT image is pointed at a stub Graph on localhost — a genuine HTTP
    // round trip through `GraphPostureConnector`'s own paging, auth header and
    // normalization, with no tenant and nothing leaving the machine.
    //
    // It also proves the deployable image CAN run live at all: before this, the live
    // path existed in lib/ and nothing asserted the bundle contained it.
    const graphStub = netCreateHttpServer((httpReq, httpRes) => {
      const url = new URL(httpReq.url, "http://localhost");
      // The read-only guard is the connector's; this asserts the wire it produced.
      graphStubSaw.push(`${httpReq.method} ${url.pathname}`);
      graphStubAuth.push(httpReq.headers["authorization"] ?? "");
      const body =
        url.pathname === "/users"
          ? { value: [
              { id: "live-user-001", userPrincipalName: "live-user-001@stub.invalid", accountEnabled: true },
              { id: "live-user-002", userPrincipalName: "live-user-002@stub.invalid", accountEnabled: false },
              { id: "live-user-003", userPrincipalName: "live-user-003@stub.invalid", accountEnabled: true },
              { id: "live-user-004", userPrincipalName: "live-user-004@stub.invalid", accountEnabled: true },
            ] }
          : url.pathname === "/deviceManagement/managedDevices"
            ? { value: [
                { id: "live-device-001", userId: "live-user-001", deviceName: "Stub 001", complianceState: "compliant",
                  managementState: "managed", deviceRegistrationState: "registered", lastSyncDateTime: "2026-09-18T09:00:00.000Z" },
                { id: "live-device-002", userId: "live-user-002", deviceName: "Stub 002", complianceState: "noncompliant",
                  managementState: "managed", deviceRegistrationState: "registered", lastSyncDateTime: "2026-09-18T09:00:00.000Z" },
                ...liveFacts.map(([id, facts]) => ({ id, userId: "live-user-001", complianceState: "compliant", managementState: "managed",
                  managedDeviceOwnerType: "company", lastSyncDateTime: new Date().toISOString(), isEncrypted: true, operatingSystem: "iOS", osVersion: "18.0", jailBroken: "False", ...facts })),
              ] }
            : url.pathname === "/identityProtection/riskyUsers"
              ? { value: [{ id: "live-user-003", riskLevel: "high", riskState: "atRisk" }] }
              : null;
      if (body === null) { httpRes.writeHead(404).end("{}"); return; }
      httpRes.writeHead(200, { "content-type": "application/json" });
      httpRes.end(JSON.stringify(body));
    });
    await new Promise((r) => graphStub.listen(STUB_PORT, "127.0.0.1", r));

    const startLive = (port, extra = {}) => spawn("node", [serverEntry], {
      env: estateEnv({
        PORT: String(port),
        SIGNALGRID_TIER: "beta",
        SIGNALGRID_LIVE_INTEGRATIONS: "true",
        GRAPH_ACCESS_TOKEN: "stub-graph-token-not-a-secret",
        GRAPH_BASE_URL: `http://127.0.0.1:${STUB_PORT}`,
        ...extra,
      }),
      stdio: ["ignore", "ignore", "inherit"],
    });
    // The same stub behind a door that can be shut: a server that has read once, and whose next
    // read is refused (an expired token), stops saying "live" and shows it on the connector, until
    // the door opens again. Started first because the shortest refresh is 30 seconds.
    let doorShut = false;
    let doorReads = 0; // the reads the door let in, one per refresh
    let refusedAt; // when it first refused one
    const door = netCreateHttpServer((httpReq, httpRes) => {
      if (!doorShut && httpReq.url === "/deviceManagement/managedDevices") doorReads++;
      if (doorShut) { refusedAt ??= new Date().toISOString(); httpRes.writeHead(401).end(JSON.stringify({ error: { message: "the-source-said-this" } })); return; }
      graphStub.emit("request", httpReq, httpRes);
    });
    const DOOR_PORT = await freePort("127.0.0.1");
    const PORT15 = await freePort();
    await new Promise((r) => door.listen(DOOR_PORT, "127.0.0.1", r));
    const doorServer = startLive(PORT15, {
      GRAPH_BASE_URL: `http://127.0.0.1:${DOOR_PORT}`,
      SIGNALGRID_ESTATE_MIN_OS: "ios=18.0",
      SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none",
      SIGNALGRID_ESTATE_REFRESH_SECONDS: "30",
    });
    const askDoor = () => fetch(`http://localhost:${PORT15}/api/v1/authorize`, {
      method: "POST",
      headers: { authorization: `Bearer ${ESTATE_OWNER}`, "content-type": "application/json" },
      body: JSON.stringify({ identityRef: "live-user-001", deviceRef: "live-healthy", workflowKey: "shared-device-session" }),
    }).then((r) => r.json()).catch(() => null);
    const doorShows = async () => {
      const read = (path) => fetch(`http://localhost:${PORT15}/api${path}`, { headers: { authorization: `Bearer ${ESTATE_OWNER}` } })
        .then((r) => r.json()).catch(() => null);
      const connector = (await read("/v1/connectors"))?.connectors?.[0];
      const runs = (await read(`/v1/connectors/${connector?.id}/sync-runs`))?.syncRuns;
      const audit = JSON.stringify((await read("/v1/audit")) ?? null);
      const landedAt = (runs ?? []).filter((run) => run.status === "success").map((run) => run.completedAt).sort().at(-1);
      return { status: connector?.status, at: connector?.lastSyncAt, landedAt, runs: runs?.length, missed: audit.split("Estate posture NOT refreshed").length - 1, leaks: audit.includes("the-source-said-this") };
    };
    const doorRun = (async () => {
      const up = await waitReady(PORT15);
      const first = await askDoor();
      const before = await doorShows();
      doorShut = true;
      const good = doorReads;
      let last = first;
      for (let i = 0; i < 90 && last?.basis === "live"; i++) {
        await new Promise((r) => setTimeout(r, 500));
        last = await askDoor();
      }
      const shut = await doorShows();
      const openedAt = new Date().toISOString();
      doorShut = false;
      let healed = last;
      for (let i = 0; i < 90 && healed?.basis !== "live"; i++) {
        await new Promise((r) => setTimeout(r, 500));
        healed = await askDoor();
      }
      return { up, first, last, healed, before, shut, after: { ...(await doorShows()), reads: doorReads }, openedAt, good };
    })();
    // The same again for one PERSON: allowed on a colleague's device until a refresh reads them as high risk.
    let flagged = false;
    const riskDoor = netCreateHttpServer((httpReq, httpRes) => {
      if (flagged && httpReq.url.startsWith("/identityProtection/riskyUsers")) {
        httpRes.writeHead(200, { "content-type": "application/json" });
        httpRes.end(JSON.stringify({ value: [{ id: "live-user-001", riskLevel: "high", riskState: "atRisk" }] }));
        return;
      }
      graphStub.emit("request", httpReq, httpRes);
    });
    const RISK_DOOR_PORT = await freePort("127.0.0.1");
    const PORT16 = await freePort();
    await new Promise((r) => riskDoor.listen(RISK_DOOR_PORT, "127.0.0.1", r));
    const riskServer = startLive(PORT16, {
      GRAPH_BASE_URL: `http://127.0.0.1:${RISK_DOOR_PORT}`,
      SIGNALGRID_ESTATE_MIN_OS: "ios=18.0",
      SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none",
      SIGNALGRID_ESTATE_REFRESH_SECONDS: "30",
    });
    const askOnColleagues = (identityRef) => fetch(`http://localhost:${PORT16}/api/v1/authorize`, {
      method: "POST",
      headers: { authorization: `Bearer ${ESTATE_OWNER}`, "content-type": "application/json" },
      body: JSON.stringify({ identityRef, deviceRef: "live-colleague", workflowKey: "shared-device-session" }),
    }).then((r) => r.json()).then((a) => a.assist).catch(() => null);
    const riskRun = (async () => {
      const up = await waitReady(PORT16);
      const first = await askOnColleagues("live-user-001");
      const alreadyRisky = await askOnColleagues("live-user-003");
      flagged = true;
      let last = first;
      for (let i = 0; i < 90 && last === "allow"; i++) {
        await new Promise((r) => setTimeout(r, 500));
        last = await askOnColleagues("live-user-001");
      }
      return { up, first, alreadyRisky, last, owner: await askOnColleagues("live-user-004") };
    })();
    const minimumOs = startLive(PORT14, { SIGNALGRID_ESTATE_MIN_OS: "ios=18.0", SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none" });
    try {
      check("estate minimum OS: a live estate that declares ios=18.0 came up", await waitReady(PORT14));
      for (const [deviceRef, facts, want] of liveFacts) {
        const answer = await fetch(`http://localhost:${PORT14}/api/v1/authorize`, {
          method: "POST",
          headers: { authorization: `Bearer ${ESTATE_OWNER}`, "content-type": "application/json" },
          body: JSON.stringify({ identityRef: facts.userId ?? "live-user-001", deviceRef, workflowKey: "shared-device-session" }),
        }).then((r) => r.json()).catch(() => null);
        check(`estate minimum OS: /v1/authorize answers ${want} for ${deviceRef} (got ${answer?.assist} [${answer?.reasons}])`, answer?.assist === want);
      }
    } finally {
      minimumOs.kill("SIGTERM");
      await exitOf(minimumOs);
    }
    // The kinds of work an estate asks about: the app's own key is answered once it is
    // declared, and what is not declared is refused as not found, the built-in one too.
    const [healthyDevice, healthyFacts] = liveFacts.find(([, , want]) => want === "allow");
    for (const [workflows, wanted] of [
      [undefined, { "shared-device-session": "allow", "clinical-session": 404 }],
      ["clinical-session=elevated,pick-pack=standard", { "clinical-session": "allow", "pick-pack": "allow", "shared-device-session": 404 }],
    ]) {
      const server = startLive(PORT14, {
        SIGNALGRID_ESTATE_MIN_OS: "ios=18.0",
        SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: "none",
        ...(workflows === undefined ? {} : { SIGNALGRID_ESTATE_WORKFLOWS: workflows }),
      });
      try {
        check(`estate workflows: a live estate with ${workflows ?? "none declared"} came up`, await waitReady(PORT14));
        for (const [workflowKey, want] of Object.entries(wanted)) {
          const res = await fetch(`http://localhost:${PORT14}/api/v1/authorize`, {
            method: "POST",
            headers: { authorization: `Bearer ${ESTATE_OWNER}`, "content-type": "application/json" },
            body: JSON.stringify({ identityRef: healthyFacts.userId ?? "live-user-001", deviceRef: healthyDevice, workflowKey }),
          });
          const got = res.status === 200 ? (await res.json()).assist : res.status;
          check(`estate workflows: with ${workflows ?? "none declared"}, ${workflowKey} answers ${want} (got ${got})`, got === want);
        }
      } finally {
        server.kill("SIGTERM");
        await exitOf(server);
      }
    }
    const doorSaw = await doorRun.finally(async () => {
      doorServer.kill("SIGTERM");
      await exitOf(doorServer);
      await new Promise((r) => door.close(r));
    });
    const riskSaw = await riskRun.finally(async () => {
      riskServer.kill("SIGTERM");
      await exitOf(riskServer);
      await new Promise((r) => riskDoor.close(r));
    });
    check(`estate user risk: a person without risk is allowed on a colleague's device (got ${riskSaw.first})`, riskSaw.up && riskSaw.first === "allow");
    check(`estate user risk: a high-risk person is not, on that same device (got ${riskSaw.alreadyRisky})`, riskSaw.alreadyRisky === "step_up");
    check(`estate user risk: a refresh that reads the person as high risk ends their allow there (got ${riskSaw.last})`, riskSaw.last === "step_up");
    check(`estate user risk: the colleague keeps theirs (got ${riskSaw.owner})`, riskSaw.owner === "allow");
    check("estate basis: a server that just read the customer's source answers allow and says live",
      doorSaw.up && doorSaw.first?.assist === "allow" && doorSaw.first?.basis === "live");
    check(`estate basis: when its next read fails it still answers, and no longer says live (got ${doorSaw.last?.assist}/${doorSaw.last?.basis})`,
      doorSaw.last?.assist === "allow" && doorSaw.last?.basis === "unknown");
    // No check counts on how soon this process looks: on a busy computer more refreshes can pass unseen.
    const { before: readOnce, shut: refused, after: readAgain, openedAt, good } = doorSaw;
    // The time has to be that of the last read that landed, to the millisecond: an attempt starts before the source refuses it, so "earlier than the refusal" proves nothing.
    const refusalShown = (seen) => seen.status === "degraded" && Boolean(seen.at) && seen.at === seen.landedAt && seen.at >= readOnce.at && seen.at < refusedAt && seen.runs >= readOnce.runs && seen.runs <= good;
    check(`estate outage: a refused read shows on the connector, its last real read time and its runs as they were (${JSON.stringify([readOnce, refused, refusedAt, good])})`,
      readOnce.status === "healthy" && Boolean(readOnce.at) && readOnce.runs > 0 && refusalShown(refused));
    check("estate outage: a read time that is the start of the refused attempt, or a run more than the source let in, does not pass",
      !refusalShown({ ...refused, at: new Date(Date.parse(refusedAt) - 1).toISOString() }) && !refusalShown({ ...refused, runs: good + 1 }));
    check("estate outage: the audit log tells it once, without the source's own words",
      readOnce.missed === 0 && refused.missed === 1 && readAgain.missed === 1 && !refused.leaks && !readAgain.leaks);
    const healedBy = (seen) => seen.status === "healthy" && seen.at >= openedAt && seen.runs > refused.runs && seen.runs <= seen.reads;
    check(`estate outage: the next good read makes the connector healthy again and the answer live (${JSON.stringify(readAgain)}, got ${doorSaw.healed?.assist}/${doorSaw.healed?.basis})`,
      healedBy(readAgain) && doorSaw.healed?.assist === "allow" && doorSaw.healed?.basis === "live");
    check("estate outage: a look that comes one refresh late counts as healed too; one without a new read, or with more runs than reads, does not",
      healedBy({ ...readAgain, runs: readAgain.runs + 1, reads: readAgain.reads + 1 }) && !healedBy({ ...readAgain, runs: readAgain.reads + 1 }) && !healedBy({ ...readAgain, runs: refused.runs }) && !healedBy({ ...readAgain, at: refused.at }));
    graphStubSaw.length = 0;
    graphStubAuth.length = 0;

    const liveServer = startLive(PORT13);
    try {
      check("estate core reading LIVE through the built image came up", await waitReady(PORT13));
      const asOwner13 = async (path) => {
        const res = await fetch(`http://localhost:${PORT13}/api${path}`, { headers: { authorization: `Bearer ${ESTATE_OWNER}` } });
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      check("the deployable image ACTUALLY issued the live Graph reads (the transport is in the bundle, not just in lib/)",
        graphStubSaw.includes("GET /users") && graphStubSaw.includes("GET /deviceManagement/managedDevices"));
      check("every live Graph request was a GET — the connector is read-only on the wire, not only in its docstring",
        graphStubSaw.length > 0 && graphStubSaw.every((r) => r.startsWith("GET ")));
      check("the live reads carried the configured bearer",
        graphStubAuth.length > 0 && graphStubAuth.every((a) => a === "Bearer stub-graph-token-not-a-secret"));
      const liveConnectors = await asOwner13("/v1/connectors");
      check("the connector RECORDS mode live — the mode is what the resolver decided, not what the env asked for",
        liveConnectors.json?.connectors?.[0]?.mode === "live");
      const liveCtx = await asOwner13("/v1/context");
      check("assurance signalSource reads live, derived from the connector the core holds",
        liveCtx.json?.assurance?.signalSource === "live");
      const liveStatus = await asOwner13("/v1/launch-status");
      check("launch-status: with a LIVE connector every family reads observed — the label tracks the connectors, so it is a measurement and not a constant",
        liveStatus.status === 200 && liveStatus.json?.families?.length > 0 &&
        liveStatus.json.families.every((f) => f.status === "observed" && f.connectorModes.includes("live")));
      check("launch-status: `enforced` stays unreachable even on a live deployment — reading a real device is not enforcing on one",
        liveStatus.json?.enforced?.reachable === false &&
        !liveStatus.json.families.some((f) => f.status === "enforced"));
    } finally {
      liveServer.kill("SIGTERM");
      await exitOf(liveServer);
      await new Promise((r) => graphStub.close(r));
    }

    // ── Its own Microsoft sign-in: three settings instead of a fixed token ───
    // Both Microsoft hosts are answered inside the server's own process, so nothing leaves this machine.
    {
      const PORT17 = await freePort();
      const pretend = `globalThis.fetch = async (url, init = {}) => {
        const at = new URL(url);
        const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
        const token = "e30." + Buffer.from(JSON.stringify({ roles: ["User.Read.All"] })).toString("base64url") + ".x";
        if (at.host === "login.microsoftonline.com" && init.method === "POST" && String(init.body).includes("client_secret=made-up-secret"))
          return json({ access_token: token, expires_in: 3600, token_type: "Bearer" });
        if (at.host !== "graph.microsoft.com" || init.headers.authorization !== "Bearer " + token) return json({}, 401);
        return json({ value: at.pathname.endsWith("/managedDevices") ? [{ id: "renewed-device", userId: "u1", complianceState: "compliant", managementState: "managed" }]
          : at.pathname.endsWith("/users") ? [{ id: "u1", userPrincipalName: "u1@example.test", accountEnabled: true }] : [] });
      };`;
      const startSignedIn = (extra = {}) => spawn("node", ["--import", `data:text/javascript,${encodeURIComponent(pretend)}`, serverEntry], {
        env: estateEnv({ PORT: String(PORT17), SIGNALGRID_TIER: "beta", SIGNALGRID_LIVE_INTEGRATIONS: "true",
          GRAPH_TENANT_ID: "tenant.example.test", GRAPH_CLIENT_ID: "made-up-app", GRAPH_CLIENT_SECRET: "made-up-secret", ...extra }),
        stdio: ["ignore", "ignore", "ignore"],
      });
      const signedIn = startSignedIn();
      try {
        check("estate own sign-in: the server starts without a fixed token", await waitReady(PORT17));
        const shown = await fetch(`http://localhost:${PORT17}/api/v1/connectors`, { headers: { authorization: `Bearer ${ESTATE_OWNER}` } }).then((r) => r.text());
        check("estate own sign-in: the connector is live and healthy, and the secret is not in the answer",
          JSON.parse(shown).connectors?.[0]?.mode === "live" && JSON.parse(shown).connectors[0].status === "healthy" && !shown.includes("made-up-secret"));
      } finally {
        signedIn.kill("SIGTERM");
        await exitOf(signedIn);
      }
      const ended = await exitOf(startSignedIn({ GRAPH_CLIENT_ID: "" }));
      check(`estate own sign-in: one of the three left empty refuses to start instead of using demo data (got ${ended})`, ended !== "still-running" && ended !== 0);
    }

    // ── The TIER GATE, asserted by a stub that must stay untouched ───────────
    //
    // The image can now read live. The other half of that sentence is what it will
    // NOT do: live vendor calls are gated on tier beta/prod AND
    // SIGNALGRID_LIVE_INTEGRATIONS=true AND a token — and the tier is the half nobody
    // can set by accident. Here every live precondition is satisfied EXCEPT the tier,
    // and the assertion is not merely that the connector records `fixture`: it is that
    // the stub Graph recorded ZERO requests. A resolver that decided fixture AFTER
    // calling out would pass a mode check and fail this one, and "no tenant was
    // contacted" is the claim that actually matters to a customer.
    {
      const gatedSaw = [];
      const gatedStub = netCreateHttpServer((httpReq, httpRes) => {
        gatedSaw.push(`${httpReq.method} ${httpReq.url}`);
        httpRes.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ value: [] }));
      });
      await new Promise((r) => gatedStub.listen(GATED_STUB_PORT, "127.0.0.1", r));
      const gated = spawn("node", [serverEntry], {
        env: estateEnv({
          PORT: String(PORT14),
          // SIGNALGRID_TIER left at its "dev" default — the one precondition missing.
          SIGNALGRID_LIVE_INTEGRATIONS: "true",
          GRAPH_ACCESS_TOKEN: "stub-graph-token-not-a-secret",
          GRAPH_BASE_URL: `http://127.0.0.1:${GATED_STUB_PORT}`,
        }),
        stdio: ["ignore", "ignore", "inherit"],
      });
      try {
        check("a below-beta estate server with every OTHER live precondition set still boots", await waitReady(PORT14));
        const gatedConnectors = await fetch(`http://localhost:${PORT14}/api/v1/connectors`, {
          headers: { authorization: `Bearer ${ESTATE_OWNER}` },
        });
        const gatedJson = await gatedConnectors.json().catch(() => null);
        check("live mode is REFUSED without the tier gate — the connector records fixture, with a token and the live flag both set",
          gatedJson?.connectors?.[0]?.mode === "fixture");
        check("...and the tenant was never contacted: the stub Graph saw ZERO requests (the refusal happens before the wire, not after)",
          gatedSaw.length === 0);
        const gatedStatus = await fetch(`http://localhost:${PORT14}/api/v1/launch-status`, {
          headers: { authorization: `Bearer ${ESTATE_OWNER}` },
        });
        const gatedStatusJson = await gatedStatus.json().catch(() => null);
        check("...and launch-status says simulated, so the deployment cannot claim a posture the tier gate denied it",
          gatedStatusJson?.families?.every((f) => f.status === "simulated") === true);
      } finally {
        gated.kill("SIGTERM");
        await exitOf(gated);
        await new Promise((r) => gatedStub.close(r));
      }
    }

    // ── The BUILT ARTIFACT carries the live transport ────────────────────────
    //
    // The live Graph reads above prove it behaviourally. This reads the bundle itself,
    // because the two failures are different: a bundle missing the transport would
    // fail the block above loudly, while a bundle that kept the transport and lost the
    // production ENDPOINT would pass it (the stub sets GRAPH_BASE_URL) and then address
    // nothing in production. The default base URL has to be IN the artifact.
    {
      const bundle = await readFile(new URL("../dist/index.mjs", import.meta.url), "utf8");
      check("the deployable bundle contains the production Graph endpoint as the connector's default base URL",
        bundle.includes("https://graph.microsoft.com/v1.0"));
      check("the deployable bundle contains the read-only Graph reads themselves (managedDevices, riskyUsers)",
        bundle.includes("/deviceManagement/managedDevices") && bundle.includes("/identityProtection/riskyUsers"));
      check("the deployable bundle contains the gated resolver, so live-vs-fixture is decided in the image and not around it",
        bundle.includes("SIGNALGRID_LIVE_INTEGRATIONS") && bundle.includes("GRAPH_ACCESS_TOKEN"));
    }

    // Below the floor: a typo meant as minutes must not become a two-second hammer.
    const tooFast = spawn("node", [serverEntry], {
      env: estateEnv({ SIGNALGRID_ESTATE_REFRESH_SECONDS: "5" }),
      stdio: ["ignore", "ignore", "ignore"],
    });
    const tooFastExit = await exitOf(tooFast);
    check("estate refresh: an interval below the 30s floor refuses at boot",
      tooFastExit !== "still-running" && tooFastExit !== 0);

    // Above Node's timer ceiling: setInterval clamps a delay past 2^31-1 ms to 1ms, so a
    // "monthly" 2592000 would have fired the refresh ~1000x a second. Refuse, never clamp.
    for (const tooSlow of ["2592000", "2147484"]) {
      const tooSlowChild = spawn("node", [serverEntry], {
        env: estateEnv({ SIGNALGRID_ESTATE_REFRESH_SECONDS: tooSlow }),
        stdio: ["ignore", "ignore", "ignore"],
      });
      const tooSlowExit = await exitOf(tooSlowChild);
      check(`estate refresh: ${tooSlow}s is past setInterval's 2^31-1 ms ceiling and refuses at boot`,
        tooSlowExit !== "still-running" && tooSlowExit !== 0);
    }
    // The ceiling itself (2147483s = 2147483000ms <= 2^31-1) is honoured, not refused.
    const atCeiling = spawn("node", [serverEntry], {
      env: estateEnv({ SIGNALGRID_ESTATE_REFRESH_SECONDS: "2147483" }),
      stdio: ["ignore", "ignore", "ignore"],
    });
    try {
      check("estate refresh: the largest interval Node can honour (2147483s) still boots",
        await waitReady(PORT12));
    } finally {
      atCeiling.kill("SIGTERM");
      await exitOf(atCeiling);
    }

    // Set on a DEMO core: there is no estate connector to refresh, so a server that
    // booted anyway would report a loop that could never run.
    const demoRefresh = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT12), NODE_ENV: "production", LOG_LEVEL: "silent",
        SIGNALGRID_ESTATE_REFRESH_SECONDS: "60" },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const demoRefreshExit = await exitOf(demoRefresh);
    check("estate refresh: the knob set while SIGNALGRID_CORE is not estate refuses at boot (never a silent no-op loop)",
      demoRefreshExit !== "still-running" && demoRefreshExit !== 0);

    // Row 17c: the labor-source declaration. `none` keeps shift context out of the verdict;
    // `configured` and UNSET (undeclared) step up with SHIFT_CONTEXT_UNVERIFIED because no
    // labor reading exists; anything else refuses at boot with the fixed message.
    const shiftSourceDecision = async (value) => {
      const env = estateEnv({ SIGNALGRID_TIER: "dev", SIGNALGRID_LIVE_INTEGRATIONS: "false" });
      if (value === undefined) delete env.SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE;
      else env.SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE = value;
      const child = spawn("node", [serverEntry], { env, stdio: ["ignore", "pipe", "inherit"] });
      const closed = new Promise((r) => child.once("close", r));
      let bootLog = "";
      child.stdout.on("data", (chunk) => { bootLog += String(chunk); });
      const label = value === undefined ? "unset" : JSON.stringify(value);
      const expectedCount = value === "none" ? 0 : 1;
      try {
        // The listening log follows the boot warning on the same stream; a health
        // response alone does not guarantee stdout has reached this parent yet.
        if (!(await waitReady(PORT12, () => jsonLogLines(bootLog).some((entry) => entry.msg === "Server listening")))) return null;
        const warnings = shiftContextWarnings(bootLog);
        check(`estate shift-context: SOURCE=${label} has ${expectedCount} missing-shift warning before evaluation, with the exact message, warning level and declaration state`,
          warnings.length === expectedCount && warnings.every((entry) =>
            entry.msg === shiftContextWarningMessage && entry.level === 40 &&
            entry.shiftContextSource === (value === "configured" ? "configured" : "undeclared")));
        const res = await fetch(`${BASE12}/v1/decisions/evaluate`, {
          method: "POST",
          headers: { authorization: `Bearer ${ESTATE_OWNER}`, "content-type": "application/json" },
          body: JSON.stringify({ identityRef: "synthetic-user-001", deviceRef: "synthetic-device-001", workflowKey: "shared-device-session" }),
        });
        return (await res.json().catch(() => null))?.decision ?? null;
      } finally {
        child.kill("SIGTERM");
        await closed;
        check(`estate shift-context: SOURCE=${label} emits exactly ${expectedCount} missing-shift warning through close`,
          shiftContextWarnings(bootLog).length === expectedCount);
      }
    };
    const declNone = await shiftSourceDecision("none");
    check(`estate shift-context: SOURCE=none → shift context does not participate (no SHIFT_CONTEXT_UNVERIFIED — the fixture posture is stale against the wall clock, so another axis may still step up; got ${declNone?.outcome} [${declNone?.reasonCodes}])`,
      declNone !== null && !declNone.reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED"));
    const declConfigured = await shiftSourceDecision("configured");
    check(`estate shift-context: SOURCE=configured with no reading yet → step_up SHIFT_CONTEXT_UNVERIFIED (got ${declConfigured?.outcome} [${declConfigured?.reasonCodes}])`,
      declConfigured !== null && declConfigured.outcome === "step_up" && declConfigured.reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED"));
    const declUnset = await shiftSourceDecision(undefined);
    check(`estate shift-context: SOURCE unset (undeclared) → step_up SHIFT_CONTEXT_UNVERIFIED — unknown never reads as none (got ${declUnset?.outcome} [${declUnset?.reasonCodes}])`,
      declUnset !== null && declUnset.outcome === "step_up" && declUnset.reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED"));
    const declEmpty = await shiftSourceDecision("");
    check(`estate shift-context: SOURCE empty (undeclared) → step_up SHIFT_CONTEXT_UNVERIFIED (got ${declEmpty?.outcome} [${declEmpty?.reasonCodes}])`,
      declEmpty !== null && declEmpty.outcome === "step_up" && declEmpty.reasonCodes.includes("SHIFT_CONTEXT_UNVERIFIED"));
    for (const bad of ["None", "NONE", "maybe", " none", "true"]) {
      const badChild = spawn("node", [serverEntry], {
        env: estateEnv({ SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE: bad }),
        stdio: ["ignore", "ignore", "pipe"],
      });
      let badErr = "";
      badChild.stderr.on("data", (c) => { badErr += String(c); });
      const badExit = await exitOf(badChild);
      check(`estate shift-context: SOURCE=${JSON.stringify(bad)} refuses at boot with the fixed message`,
        badExit !== "still-running" && badExit !== 0 && badErr.includes('SIGNALGRID_ESTATE_SHIFT_CONTEXT_SOURCE must be "none" or "configured"'));
    }

    for (const bad of ["ios", "ios=18.x", "ios=18, android=14", "ios=18,iOS=17", "ios=0", " "]) {
      const badChild = spawn("node", [serverEntry], {
        env: estateEnv({ SIGNALGRID_ESTATE_MIN_OS: bad }),
        stdio: ["ignore", "ignore", "pipe"],
      });
      let badErr = "";
      badChild.stderr.on("data", (c) => { badErr += String(c); });
      const badExit = await exitOf(badChild);
      check(`estate minimum OS: ${JSON.stringify(bad)} refuses at boot with the fixed message`,
        badExit !== "still-running" && badExit !== 0 && badErr.includes("SIGNALGRID_ESTATE_MIN_OS must list name=version pairs"));
    }

    for (const bad of ["clinical-session", "clinical-session=high", "clinical-session=", "=standard", "a=low, b=low", "a=low,a=critical", "a=low,", "A=low", " "]) {
      const badChild = spawn("node", [serverEntry], {
        env: estateEnv({ SIGNALGRID_ESTATE_WORKFLOWS: bad }),
        stdio: ["ignore", "ignore", "pipe"],
      });
      let badErr = "";
      badChild.stderr.on("data", (c) => { badErr += String(c); });
      const badExit = await exitOf(badChild);
      check(`estate workflows: ${JSON.stringify(bad)} refuses at boot with the fixed message`,
        badExit !== "still-running" && badExit !== 0 && badErr.includes("SIGNALGRID_ESTATE_WORKFLOWS must list key=tier pairs"));
    }

    // Overlapping ticks must not run concurrently (a slow older read landing after a
    // newer one overwrites fresher posture). Pinned by source text: importing core.ts
    // from a proof fails typecheck (TS6059).
    const coreSrc = await readFile(new URL("../src/lib/core.ts", import.meta.url), "utf8");
    check("estate refresh: the served loop builds its tick from singleFlightTick and the timer calls it (an unguarded loop lets an older read land last)",
      /const tick = singleFlightTick\(/.test(coreSrc) && /setInterval\(\(\) => \{\s*void tick\(\);/.test(coreSrc));
    check("estate minimum OS: the boot read and every refresh map with the declared versions",
      (coreSrc.match(/toEstateSubjects\(signals, \{ minimumOsVersions/g) ?? []).length === 2 && (coreSrc.match(/toEstateSubjects\(/g) ?? []).length === 2);
  }

  // ── A WHITESPACE-ONLY SIGNALGRID_PRODUCT_PROFILE must refuse to boot ──────────
  // `resolveProfile` trimmed before its "unset" test, so "   " took the unset branch and
  // served review-demo (published demo bearers, open simulator) past compose's
  // `${VAR:-shared-device-gateway}` default, which only fires on unset-or-empty.
  {
    const PORT_P = await freePort();
    const startProfile = (port, value) => spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(port), NODE_ENV: "production", LOG_LEVEL: "silent", SIGNALGRID_PRODUCT_PROFILE: value },
      stdio: ["ignore", "ignore", "ignore"],
    });
    const exitOfP = (child) => new Promise((resolveExit) => {
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolveExit("still-running"); }, 8000);
      child.on("exit", (code) => { clearTimeout(timer); resolveExit(code); });
    });
    const whitespaceProfileExit = await exitOfP(startProfile(PORT_P, "   "));
    check("SIGNALGRID_PRODUCT_PROFILE=\"   \" refuses at boot (never silently the review-demo profile)",
      whitespaceProfileExit !== "still-running" && whitespaceProfileExit !== 0);
    const misspeltProfileExit = await exitOfP(startProfile(PORT_P, "gatewy"));
    check("control: a misspelt SIGNALGRID_PRODUCT_PROFILE refuses at boot too",
      misspeltProfileExit !== "still-running" && misspeltProfileExit !== 0);
    // POSITIVE CONTROL: a padded REAL profile still boots (refusal is about blankness).
    const PORT_P2 = await freePort();
    const padded = startProfile(PORT_P2, " shared-device-gateway ");
    try {
      check("...and a padded \" shared-device-gateway \" boots (the value is still trimmed)", await waitReady(PORT_P2));
    } finally {
      padded.kill("SIGTERM");
      await exitOfP(padded);
    }
  }

  // ── app-workflow decisions against a REAL Postgres (opt-in) ──────────────
  // Runs only with SIGNALGRID_TEST_DATABASE_URL, an ADMIN connection to a throwaway
  // cluster: it creates tables and, for the refused write, a trigger. A URL alone is not
  // consent, so SIGNALGRID_DB_DISPOSABLE=1 is required as well, and its absence FAILS
  // here instead of skipping (the rule of scripts/src/lib/db-guard.ts). DATABASE_URL
  // reaches this one child only. The fake-pg twin above always runs.
  const testDatabaseUrl = process.env.SIGNALGRID_TEST_DATABASE_URL;
  if (!testDatabaseUrl) {
    console.log("SKIPPED: app-workflow decisions against a real Postgres (SIGNALGRID_TEST_DATABASE_URL is unset)");
  } else if (process.env.SIGNALGRID_DB_DISPOSABLE !== "1") {
    check("real Postgres: SIGNALGRID_TEST_DATABASE_URL is set, so SIGNALGRID_DB_DISPOSABLE=1 must declare the cluster throwaway", false);
  } else {
    const pg = (await import("pg")).default;
    const pool = new pg.Pool({ connectionString: testDatabaseUrl, max: 1 });
    // A bounded code only: a driver message can carry private values.
    pool.on("error", (err) => console.error("real Postgres: idle client error", /^[0-9A-Z]{5}$/.test(err?.code) ? err.code : "unknown"));
    const dropRefusal = () => pool.query(`
      DROP TRIGGER IF EXISTS sg_test_refuse_decision ON public.decisions;
      DROP FUNCTION IF EXISTS public.sg_test_refuse_decision();`);
    const PORT_PG = await freePort();
    const BASE_PG = `http://localhost:${PORT_PG}/api`;
    const serverPg = spawn("node", [serverEntry], {
      env: { ...process.env, PORT: String(PORT_PG), NODE_ENV: "production", LOG_LEVEL: "silent", DATABASE_URL: testDatabaseUrl },
      stdio: ["ignore", "ignore", "inherit"],
    });
    let triggerPlanted = false;
    try {
      let up = false;
      const startPg = Date.now();
      while (Date.now() - startPg < 15000) {
        try { if ((await fetch(`${BASE_PG}/healthz`)).ok) { up = true; break; } } catch { /* not up yet */ }
        await new Promise((r) => setTimeout(r, 250));
      }
      check("real Postgres: the durable server boots", up);
      const getPg = async (path) => {
        const res = await fetch(`${BASE_PG}${path}`, { headers: { authorization: `Bearer ${KEYS.operator}` } });
        return { status: res.status, json: await res.json().catch(() => null) };
      };
      const total = async () => (await getPg("/v1/decisions")).json?.total;
      /** Listed, counted once and evidence verified, all read back over HTTP. */
      const savedOnce = async (id, before) => {
        const list = await getPg("/v1/decisions");
        const evidence = await getPg(`/v1/decisions/${id}/evidence`);
        return typeof id === "string" && Number.isInteger(before) && list.json?.total === before + 1 &&
          list.json.decisions.some((d) => d.id === id) && evidence.status === 200 && evidence.json?.verified === true;
      };

      let beforeEvaluate;
      let beforeComplete;
      const flow = await appWorkflowCeremony(BASE_PG, {
        beforeEvaluate: async () => { beforeEvaluate = await total(); },
        beforeComplete: async () => { beforeComplete = await total(); },
      });
      const evaluatedId = flow.evaluated.json?.decision?.decisionId;
      const evaluatedEvidence = await getPg(`/v1/decisions/${evaluatedId}/evidence`);
      check("real Postgres: app-workflow evaluate adds exactly one decision to the list, and its evidence verifies",
        flow.evaluated.status === 200 && Number.isInteger(beforeEvaluate) && beforeComplete === beforeEvaluate + 1 &&
        (await getPg("/v1/decisions")).json?.decisions?.some((d) => d.id === evaluatedId) === true &&
        evaluatedEvidence.status === 200 && evaluatedEvidence.json?.verified === true);
      check("real Postgres: complete-step-up adds exactly one decision to the list, and its evidence verifies",
        flow.ceremonyReady && flow.completed.status === 200 && flow.completed.json?.stepUp?.released === true &&
        await savedOnce(flow.completed.json?.decision?.decisionId, beforeComplete));

      // The database refuses the write: both POSTs are errors and hand out nothing.
      await dropRefusal();
      triggerPlanted = true;
      await pool.query(`
        CREATE FUNCTION public.sg_test_refuse_decision() RETURNS trigger LANGUAGE plpgsql
          AS $$ BEGIN RAISE EXCEPTION 'planted decision write refusal'; END $$;
        CREATE TRIGGER sg_test_refuse_decision BEFORE INSERT ON public.decisions
          FOR EACH ROW EXECUTE FUNCTION public.sg_test_refuse_decision();`);
      const beforeRefusal = await total();
      const refused = await appWorkflowCeremony(BASE_PG);
      const handsOutNothing = (r) => r.status === 500 && r.json?.decision === undefined && r.json?.plan === undefined && r.json?.stepUp === undefined;
      check("real Postgres: a refused insert makes app-workflow evaluate a 500 with no decision and no plan", handsOutNothing(refused.evaluated));
      check("real Postgres: a refused insert makes complete-step-up a 500 that releases nothing", refused.ceremonyReady && handsOutNothing(refused.completed));
      check("real Postgres: the refused decisions are not in the list", Number.isInteger(beforeRefusal) && (await total()) === beforeRefusal);
    } finally {
      try {
        if (triggerPlanted) await dropRefusal();
      } finally {
        serverPg.kill("SIGTERM");
        await pool.end();
      }
    }
  }

  // ── every spawned server binds its OWN port ──────────────────────────────
  // 5314 and 5315 were each used by TWO different spawned servers, and neither
  // predecessor is awaited on SIGTERM before the successor rebinds. That is a flake,
  // not a fail-open — but a flake in a gate is a gate people learn to re-run. Until
  // 2026-09-26 this scanned the file's text for `PORT… = 53xx` constants; the ports
  // are now handed out by the OS at run time (freePort, top of file), so the check
  // reads the run's own ledger of what was handed out — a port added tomorrow is
  // covered because it can only come from freePort.
  {
    const dupes = handedOut.filter((p, i) => handedOut.indexOf(p) !== i);
    for (const d of new Set(dupes)) console.error(`  port bound by more than one spawned server: ${d}`);
    // FLOOR FIRST: an empty ledger would report "no duplicates".
    check(`port hygiene: the servers this run booted each got a port from the OS (${handedOut.length} ports handed out)`,
      handedOut.length >= 12);
    check("port hygiene: no two spawned servers are given the same port", dupes.length === 0);
  }

  // ── route coverage: every registered /v1 route must be exercised ─────────
  // The OpenAPI contract check proves the SPEC and the route SOURCE agree. Neither
  // proves a route was ever called — which is how the whole session lifecycle
  // shipped documented, registered, and untouched.
  //
  // This matches each concrete URL this test requested against the registered
  // route PATTERNS (segment by segment, `:param` matching any one segment), so a
  // request to /v1/sessions/sess_abc/refresh correctly covers
  // POST /v1/sessions/:id/refresh. That is the mapping string-grepping could not
  // do, and it is only possible here because the caller knows the URL it sent.
  // `new URL` rather than path.resolve: `resolve` is shadowed inside run().
  const routeSrc = await readFile(new URL("../src/routes/v1.ts", import.meta.url), "utf8");
  const registered = [...routeSrc.matchAll(/router\.(get|post|put|delete|patch)\(\s*"(\/v1\/[^"]*)"/g)]
    .map((m) => `${m[1].toUpperCase()} ${m[2]}`);

  const covers = (pattern, concrete) => {
    const [pm, pp] = pattern.split(" ");
    const [cm, cp] = concrete.split(" ");
    if (pm !== cm) return false;
    const ps = pp.split("/");
    const cs = cp.split("/");
    if (ps.length !== cs.length) return false;
    return ps.every((seg, i) => seg.startsWith(":") || seg === cs[i]);
  };

  // Routes deliberately not exercised, each with a reason. Empty: a route that
  // cannot be called from an integration test is a claim worth stating, not
  // omitting silently.
  const COVERAGE_EXEMPT = new Map();

  const uncovered = registered.filter((r) => ![...requested].some((c) => covers(r, c)) && !COVERAGE_EXEMPT.has(r));
  for (const r of uncovered) console.error(`  uncovered route: ${r}`);
  check(
    `every registered /v1 route is exercised (${registered.length - uncovered.length}/${registered.length})`,
    uncovered.length === 0,
  );
  for (const [r, why] of COVERAGE_EXEMPT) {
    check(`exempt route still registered: ${r} (${why})`, registered.includes(r));
  }

  // ── the auth boundary, DERIVED: everything below the guard refuses anonymity ──
  //
  // PORTED from tests/security-reference/stepup-enforcement.test.ts ("should require
  // authentication for protected endpoints" / "should reject write operations without
  // proper auth") and the fail-closed half of webauthn-request-identity.test.ts
  // ("fails closed when no user identity is provided"). Those specs named three
  // Next.js admin paths that do not exist here, and — more to the point — named them
  // BY HAND. A hand-listed set of protected endpoints is a fossil the day a route is
  // added: the new route is the one nobody listed, and the gate stays green about it.
  //
  // So the set is DERIVED from the registration order in the router source. The /v1
  // auth boundary IS a position in that file: `router.use("/v1", …
  // requireTenantContext …)` at v1.ts, and every route registered after it is behind
  // the guard while everything before it is public. This repository has already been
  // bitten there once — /v1/keys sat above the guard publishing raw owner bearers for
  // seven tenants, and the suite certified it (see the gateway-profile block above).
  // Position is the real rule, so position is what is read.
  //
  // On this surface the identity for a WebAuthn/step-up ceremony comes from the
  // verified principal and nowhere else: there is no ENABLE_DEV_BYPASS, no header
  // fallback identity, and no default user in this tree (searched: the string appears
  // in no source file). The reference spec's fail-closed clause therefore reduces to
  // exactly this — no bearer, no identity, 401 before any ceremony work — and it is
  // asserted for the step-up routes as members of the derived set rather than as a
  // special case.
  const guardMatches = [...routeSrc.matchAll(/router\.use\(\s*"\/v1"[^)]*requireTenantContext/g)];
  check("the /v1 auth guard is registered exactly once and can be located in the router source",
    guardMatches.length === 1);
  const guardIdx = guardMatches.length === 1 ? guardMatches[0].index : -1;

  const positioned = [...routeSrc.matchAll(/router\.(get|post|put|delete|patch)\(\s*"(\/v1\/[^"]*)"/g)]
    .map((m) => ({ route: `${m[1].toUpperCase()} ${m[2]}`, index: m.index }));
  const publicRoutes = positioned.filter((r) => guardIdx >= 0 && r.index < guardIdx).map((r) => r.route);
  const guardedRoutes = positioned.filter((r) => guardIdx >= 0 && r.index > guardIdx).map((r) => r.route);

  // The public surface is PINNED, not derived, and deliberately so: this is the one
  // place where "derive it" would defeat the purpose. Deriving the expectation from
  // the same source that declares the routes makes any newly-public route
  // self-approving. Adding a route above the guard must break this line and require a
  // person to say why.
  check(`exactly one /v1 route is public (above the auth guard); found ${publicRoutes.length}: ${publicRoutes.join(", ")}`,
    publicRoutes.length === 1 && publicRoutes[0] === "GET /v1/keys");
  // FLOOR — the derivation must actually have found the surface. A regex that
  // silently stops matching yields an empty set, and an empty set passes every
  // assertion in the loop below while proving nothing.
  check(`the guarded set is non-empty and covers the whole router (${guardedRoutes.length} routes, ${positioned.length} registered)`,
    guardedRoutes.length >= 30 && guardedRoutes.length + publicRoutes.length === positioned.length);

  const anonFailures = [];
  for (const r of guardedRoutes) {
    const [method, pattern] = r.split(" ");
    const concrete = pattern.split("/").map((s) => (s.startsWith(":") ? "anon-probe" : s)).join("/");
    const res = await fetch(`${BASE}${concrete}`, {
      method,
      // A body on the writes, so the refusal cannot be an accident of parsing: the
      // guard must answer before the payload is ever looked at.
      ...(method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: "{}" }),
    });
    if (res.status !== 401) anonFailures.push(`${r} → ${res.status}`);
  }
  for (const f of anonFailures) console.error(`  anonymous request not refused: ${f}`);
  // The failing route NAMES go in the label, not only in the console.error above: a
  // truncated CI log keeps the assertion line and drops the preamble, and "3 of 34
  // failed" without saying which is a result nobody can act on.
  check(`every guarded /v1 route refuses an anonymous caller with 401 (${guardedRoutes.length - anonFailures.length}/${guardedRoutes.length})` +
    (anonFailures.length > 0 ? ` — NOT REFUSED: ${anonFailures.join(", ")}` : ""),
    anonFailures.length === 0);
  // NON-VACUITY: the loop above would pass identically against a server that
  // 401s everything. One guarded route must answer a VALID bearer with something
  // other than 401.
  const guardOpens = await fetch(`${BASE}/v1/context`, { headers: { authorization: `Bearer ${KEYS.operator}` } });
  check("the guard is a guard, not a wall — a valid bearer gets past it (/v1/context is not 401)",
    guardOpens.status !== 401 && guardOpens.status === 200);

  // ── CROSS-CHECK: the DECLARED set (source text) equals the MOUNTED set (live stack) ──
  //
  // Both derivations above — the coverage check and the anonymous sweep — read
  // `src/routes/v1.ts` as TEXT for `router.<method>("/v1/…")`. That regex sees a
  // literal call with a literal string, and nothing else. A route registered
  // through a helper, inside a loop, or from a different file is invisible to it:
  // the sweep would not probe it, the coverage check would not demand it be
  // exercised, and "exactly one public route above the guard" would still pass
  // while a second unauthenticated route answered on the wire. Today the two
  // agree, so the property costs nothing to hold — which is exactly when to nail
  // it down.
  //
  // So the same question is asked a second way, of a DIFFERENT oracle: boot the
  // real server and walk the Express router stack it actually mounted
  // (`test/route-stack-dump.mjs`), then compare the two sets in both directions
  // and NAME the diff. Text-only is a claim about a file; the stack is what the
  // process will route.
  //
  // The auth BOUNDARY is deliberately not re-derived here. Registration order is a
  // source-text fact — the stack flattens middleware position into an array whose
  // meaning depends on the router internals — so the "above/below the guard" split
  // stays where it is, read from the file.
  {
    const BASE_PATH = new URL(BASE).pathname; // "/api" — the mount every request above used
    // A free high port for the throwaway boot, kernel-picked (listen on 0, read it
    // back, release). PORT is required by the entry, and the suite's fixed ports are
    // already spoken for — but an OCCUPIED port cannot make this fail: the stack is
    // built at import and the process exits before Express's async listen can
    // report anything. Measured: with the port held by another process, the dumper
    // still exited 0 and returned 81 routes. So there is no port race to retry.
    // freePort: the module-level helper (every server here boots on an ephemeral port).
    // `new URL`, not path.resolve: `resolve` is shadowed by a local const inside
    // run() (the same reason the coverage block above reads its file that way).
    const dumper = fileURLToPath(new URL("./route-stack-dump.mjs", import.meta.url));
    const runDump = async () => {
      const dump = spawn("node", [dumper, serverEntry], {
        env: {
          ...process.env,
          PORT: String(await freePort()),
          NODE_ENV: "production",
          LOG_LEVEL: "silent",
          ROUTE_DUMP_PREFIXES: JSON.stringify([BASE_PATH, ""]),
        },
        stdio: ["ignore", "pipe", "inherit"],
      });
      let raw = "";
      dump.stdout.on("data", (c) => { raw += c; });
      // `close`, not `exit`: exit fires when the child terminates, which can be
      // before its stdio has flushed to us — and a truncated JSON payload would
      // read as a crashed dumper. close fires once the pipes are done.
      const exit = await new Promise((resolveExit) => {
        const timer = setTimeout(() => { dump.kill("SIGKILL"); resolveExit("timeout"); }, 20000);
        dump.on("close", (code) => { clearTimeout(timer); resolveExit(code); });
      });
      return { exit, raw };
    };
    const { exit: dumpExit, raw } = await runDump();
    let payload = null;
    try { payload = JSON.parse(raw); } catch { payload = null; }

    // The dumper must have BOOTED and returned a stack. A crashed or silent dumper
    // yields an empty set, and an empty set agrees with nothing while looking calm.
    check("route-stack cross-check: the dumper booted the server and returned a router stack" +
      (payload?.error ? ` — ERROR: ${payload.error}` : dumpExit !== 0 ? ` — exit ${dumpExit}` : ""),
      dumpExit === 0 && payload !== null && !payload.error && Array.isArray(payload.routes));
    const mountedAll = Array.isArray(payload?.routes) ? payload.routes : [];
    // A mount whose prefix could not be resolved hides every route beneath it.
    check(`route-stack cross-check: every mount prefix resolved` +
      ((payload?.unresolved?.length ?? 0) > 0 ? ` — UNRESOLVED: ${payload.unresolved.join(", ")}` : ""),
      (payload?.unresolved?.length ?? 0) === 0);

    // Scope: the /v1 product surface, as the process mounts it. Three different
    // drifts, three different assertions, named here so nobody has to guess which
    // one holds what:
    //   · the SINGLE v1 router remounted elsewhere — it leaves this set and all 35
    //     of its routes are named below as declared but unmounted;
    //   · a SECOND copy mounted at a path outside the candidate prefixes — the
    //     dumper cannot place that mount, so it lands in `unresolved` above (which
    //     now samples the hidden routes); the stray check below does NOT see it,
    //     because routes under an unplaceable mount never enter `mountedAll`;
    //   · a v1-shaped route mounted under a placeable path that is not /api/v1 —
    //     that is what the stray check catches.
    const V1_ROOT = `${BASE_PATH}/v1`;
    const inV1 = (path) => path === V1_ROOT || path.startsWith(`${V1_ROOT}/`);
    const mountedV1 = mountedAll.filter((r) => inV1(r.path)).map((r) => `${r.method} ${r.path}`);

    // The OTHER versioned surface this server mounts, named with a reason. It is a
    // PREFIX, so on its own it would let the unauthenticated control plane grow a
    // new route unnoticed — a planted `router.get("/cp/v1/shadow-decisions")` moved
    // no assertion at all. So the prefix buys exemption from the stray check only;
    // membership is gated below against the launch profile.
    const OTHER_V1_SURFACES = new Map([
      [`${BASE_PATH}/cp/v1`,
        "the demo-only control plane (src/routes/control-plane.ts), its own versioned " +
        "surface, mounted only under the review-demo profile and carrying no principal " +
        "at all — deliberately not part of the /v1 product surface or its auth boundary"],
    ]);
    const underSurface = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);
    const strayV1 = mountedAll
      .filter((r) => !inV1(r.path) && `${r.path}/`.includes("/v1/"))
      .filter((r) => ![...OTHER_V1_SURFACES.keys()].some((prefix) => underSurface(r.path, prefix)))
      .map((r) => `${r.method} ${r.path}`)
      .sort();
    // A v1-shaped route mounted anywhere else is a second version of the product
    // surface that the /v1 guard — registered on the /v1 path — does not cover.
    check(`no v1-shaped route is mounted outside ${V1_ROOT} or a declared surface` +
      (strayV1.length > 0 ? ` — STRAY: ${strayV1.join(", ")}` : ""),
      strayV1.length === 0);

    // ── the control plane, mounted vs CLASSIFIED ──────────────────────────────
    // Every /cp/v1 path is enumerated in scripts/launch-profile.mjs, which is what
    // the launch-claims gate and the publication boundary read to decide what may
    // be SAID to ship. DERIVED from that module (walk SURFACES for /cp/v1 strings),
    // never copied here: a hand-list would be a fossil, and this surface answers
    // anonymously — a route that appears on it without appearing in the profile is
    // an unauthenticated endpoint nothing has classified.
    // Paths only, both directions: the launch profile records paths, not methods,
    // and inventing a method for it would be asserting something it does not say.
    {
      let profilePaths = null;
      try {
        const lp = await import(new URL("../../../scripts/launch-profile.mjs", import.meta.url));
        const found = [];
        const walk = (v) => {
          if (typeof v === "string") { if (/^\/cp\/v1(\/|$)/.test(v)) found.push(v); }
          else if (Array.isArray(v)) v.forEach(walk);
          else if (v && typeof v === "object") Object.values(v).forEach(walk);
        };
        walk(lp.SURFACES);
        // OpenAPI `{nodeId}` in the profile, Express `:nodeId` on the wire.
        profilePaths = [...new Set(found)].map((x) => x.replace(/\{([^}]+)\}/g, ":$1"));
      } catch (err) {
        profilePaths = null;
        console.error(`  launch-profile import failed: ${String(err?.message ?? err)}`);
      }
      const CP_ROOT = `${BASE_PATH}/cp/v1`;
      const mountedCp = [...new Set(mountedAll
        .filter((r) => underSurface(r.path, CP_ROOT))
        .map((r) => r.path.slice(BASE_PATH.length)))].sort();
      // NON-VACUITY, both sides: an unreadable profile or an unmounted control
      // plane must fail here rather than agree with an empty set.
      check(`control-plane cross-check: both sides are non-empty and at floor (mounted: ${mountedCp.length}, classified in launch-profile: ${profilePaths?.length ?? "IMPORT FAILED"})`,
        Array.isArray(profilePaths) && profilePaths.length >= 20 && mountedCp.length >= 20);
      const classified = new Set(profilePaths ?? []);
      const cpMountedNotClassified = mountedCp.filter((p) => !classified.has(p)).sort();
      const cpClassifiedNotMounted = [...classified].filter((p) => !mountedCp.includes(p)).sort();
      for (const p of cpMountedNotClassified) console.error(`  control plane mounted but not in launch-profile: ${p}`);
      for (const p of cpClassifiedNotMounted) console.error(`  control plane in launch-profile but not mounted: ${p}`);
      check(`the mounted control plane equals the paths launch-profile.mjs classifies (${mountedCp.length} mounted, ${classified.size} classified)` +
        (cpMountedNotClassified.length > 0 ? ` — MOUNTED BUT UNCLASSIFIED: ${cpMountedNotClassified.join(", ")}` : "") +
        (cpClassifiedNotMounted.length > 0 ? ` — CLASSIFIED BUT UNMOUNTED: ${cpClassifiedNotMounted.join(", ")}` : ""),
        Array.isArray(profilePaths) && cpMountedNotClassified.length === 0 && cpClassifiedNotMounted.length === 0);
    }

    // The declared set is the same text derivation the sweep runs on, lifted to the
    // full request path so the two are comparable.
    const declaredV1 = registered.map((r) => {
      const [method, path] = r.split(" ");
      return `${method} ${BASE_PATH}${path}`;
    });

    // NON-VACUITY: two empty sets are equal. Floor both, and require the stack walk
    // to have seen more than the /v1 surface (health, metrics and the rest), so a
    // walk that silently stopped one level deep cannot pass.
    check(`route-stack cross-check: both sets are non-empty and at floor (mounted /v1: ${mountedV1.length}, declared: ${declaredV1.length}, stack total: ${mountedAll.length})`,
      mountedV1.length >= 30 && declaredV1.length >= 30 && mountedAll.length > mountedV1.length);

    const mountedSet = new Set(mountedV1);
    const declaredSet = new Set(declaredV1);
    const mountedNotDeclared = [...mountedSet].filter((r) => !declaredSet.has(r)).sort();
    const declaredNotMounted = [...declaredSet].filter((r) => !mountedSet.has(r)).sort();
    for (const r of mountedNotDeclared) console.error(`  mounted but not declared in v1.ts text: ${r}`);
    for (const r of declaredNotMounted) console.error(`  declared in v1.ts text but not mounted: ${r}`);
    // Names in the LABEL, for the same reason the anonymous sweep puts them there:
    // a truncated CI log keeps the assertion line and drops everything before it.
    check(`the mounted /v1 router stack equals the source-text derivation (${mountedSet.size} mounted, ${declaredSet.size} declared)` +
      (mountedNotDeclared.length > 0 ? ` — MOUNTED BUT UNDECLARED: ${mountedNotDeclared.join(", ")}` : "") +
      (declaredNotMounted.length > 0 ? ` — DECLARED BUT UNMOUNTED: ${declaredNotMounted.join(", ")}` : ""),
      mountedNotDeclared.length === 0 && declaredNotMounted.length === 0);
  }

  // ── secret redaction on the wire: a response never echoes the caller's credential ──
  //
  // PORTED from tests/security-reference/secret-redaction.test.ts. That spec checked
  // an error body for the literal strings "Bearer " and "Basic " — which would pass
  // against a server that echoed the token itself without its scheme prefix, i.e.
  // against the leak that actually matters. Rewritten to hunt the CREDENTIAL VALUE.
  //
  // Distinct from proof:audit-ledger, which proves secret-named keys are redacted
  // before they are PERSISTED (lib/audit redacts `authorization`, `token`, `secret`
  // … at any depth). Nothing covered the HTTP response surface: an error path that
  // quotes back the rejected credential writes it into every client log, proxy log
  // and bug report, and 401 bodies are the most-copied bodies there are.
  //
  // The canary is a fixed literal that appears in no fixture, so a hit is a leak and
  // never a coincidence. /v1/keys is excluded by construction — it PUBLISHES demo
  // bearers on purpose, which is the whole subject of the gateway-profile block.
  {
    const CANARY = "sgk_canary_must_never_be_echoed_9f3a";

    // ONE definition of each detector, called by the sweep, the named probes AND the
    // positive control below. The control used to re-implement the check against a
    // literal, which meant it proved `String.prototype.includes` works and would have
    // stayed green if the real predicate were weakened — the exact shape of
    // self-test this repository treats as no self-test at all.
    const echoesCredential = (text, token) => text.includes(token);
    // Paren-less and `async` frames count. The first version required " (" and so
    // missed `at /srv/app/dist/index.mjs:10:5` and `at async file:///…`, which is
    // precisely what a BUNDLED ESM build emits — this server ships as
    // dist/index.mjs, so the misses were the frames it actually produces.
    //
    // THE ESCAPED NEWLINE IS THE WHOLE POINT, found by planting a frame into the
    // error envelope and watching the suite stay green at 363/363. Every body on
    // this surface is JSON, and `res.json` escapes a real newline to the two
    // characters \ and n — so a regex anchored on \n cannot match a stack trace
    // that leaked INSIDE a JSON string, which is the only way one can leak here.
    // A detector that only reads pretty-printed text is a detector for a body this
    // server never sends.
    const hasStackFrame = (text) => /(\n|\\n)\s+at\s+(async\s+)?\S/.test(text);

    // DERIVED SWEEP: the canary bearer at EVERY guarded route, reusing the set
    // computed above rather than hand-picking two. A leak is a property of an error
    // path, and error paths differ route by route — the route that echoes is by
    // definition the one nobody thought to list.
    const echoRoutes = [];
    const frameRoutes = [];
    let sweepRejected = 0;
    for (const r of guardedRoutes) {
      const [method, pattern] = r.split(" ");
      const concrete = pattern.split("/").map((seg) => (seg.startsWith(":") ? "anon-probe" : seg)).join("/");
      const res = await fetch(`${BASE}${concrete}`, {
        method,
        headers: { authorization: `Bearer ${CANARY}`, ...(method === "GET" ? {} : { "content-type": "application/json" }) },
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      const text = await res.text();
      if (res.status >= 400) sweepRejected += 1;
      if (echoesCredential(text, CANARY)) echoRoutes.push(r);
      if (hasStackFrame(text)) frameRoutes.push(r);
    }
    check(`no guarded /v1 route echoes a rejected credential (${guardedRoutes.length} routes swept)` +
      (echoRoutes.length > 0 ? ` — ECHOED BY: ${echoRoutes.join(", ")}` : ""),
      echoRoutes.length === 0);
    check(`no guarded /v1 route returns a stack frame (${guardedRoutes.length} routes swept)` +
      (frameRoutes.length > 0 ? ` — FRAMES FROM: ${frameRoutes.join(", ")}` : ""),
      frameRoutes.length === 0);
    // FLOOR: the sweep must have been REJECTED everywhere. A 200 body that happens
    // not to contain the canary would satisfy both assertions while proving nothing.
    check(`the credential sweep was rejected at every route (${sweepRejected}/${guardedRoutes.length} were 4xx)`,
      sweepRejected === guardedRoutes.length);

    // NAMED PROBES for the shapes the derived sweep cannot reach: a path that matches
    // no route at all, and the error classes a VALID bearer produces (a 400 is
    // generated by different code from a 401, and it is the branch that historically
    // quotes the request back).
    const probes = [
      ["a rejected bearer on an unknown /v1 path", "GET", "/v1/zzz-not-a-route", CANARY, undefined],
      ["a VALID bearer on a 400 (malformed JSON)", "POST", "/v1/decisions/evaluate", KEYS.operator, "{not json"],
      ["a VALID bearer on a 400 (schema rejection)", "POST", "/v1/decisions/evaluate", KEYS.operator, JSON.stringify({ nope: 1 })],
    ];
    let probeRejected = 0;
    for (const [label, method, path, token, body] of probes) {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body } : {}),
      });
      const text = await res.text();
      if (res.status >= 400) probeRejected += 1;
      check(`${label} → the response body does not echo the credential`, echoesCredential(text, token) === false);
      check(`${label} → the response body carries no stack frame`, hasStackFrame(text) === false);
    }
    check(`every named redaction probe was actually a rejection (${probeRejected}/${probes.length} were 4xx)`,
      probeRejected === probes.length);

    // POSITIVE CONTROL, through the SAME two predicates the assertions above call.
    // The synthetic body carries a credential and a real paren-less bundled frame,
    // so weakening either detector turns this line red instead of turning the whole
    // block silently green.
    const synthetic =
      `{"error":"internal","message":"failed for ${CANARY}"}\n` +
      "    at /srv/app/dist/index.mjs:10:5\n" +
      "    at async file:///srv/app/dist/index.mjs:22:7\n";
    check("the credential detector can fire (synthetic positive control)",
      echoesCredential(synthetic, CANARY) === true);
    check("the stack-frame detector can fire on a paren-less bundled frame (synthetic positive control)",
      hasStackFrame(synthetic) === true);
  }

  // The docs quote this route count as evidence. A number stated as a measurement
  // and then left behind is the exact rot the figure guard exists to stop — but
  // that guard only inspects numbers >= 1,000, so "33" is invisible to it. This
  // repo already learned that the hard way here: the matrix claimed "138
  // assertions" long after the real figure was 199, and nothing noticed.
  //
  // So the place that PRODUCES the number checks the doc that quotes it. The
  // assertion total is deliberately NOT quoted in the docs any more — it changes
  // with every added assertion and cannot be guarded from here without
  // self-reference, and publishing a number nobody can keep true is worse than
  // publishing none.
  const matrix = await readFile(new URL("../../../docs/ZERO_COST_LIVE_TEST_MATRIX.md", import.meta.url), "utf8");
  const quoted = /all (\d+) registered \/v1 routes are exercised/.exec(matrix);
  check("the matrix quotes a route count at all", quoted !== null);
  check(
    `the route count quoted in the matrix matches reality (${registered.length})`,
    quoted !== null && Number(quoted[1]) === registered.length,
  );
}

async function main() {
  const server = spawn("node", [serverEntry], {
    env: { ...process.env, PORT: String(PORT), NODE_ENV: "production", LOG_LEVEL: "silent" },
    stdio: ["ignore", "ignore", "inherit"],
  });

  let exitCode = 0;
  try {
    const ready = await waitForReady();
    if (!ready) {
      console.error("API server did not become ready in time.");
      process.exitCode = 1;
      return;
    }
    await run();
    const total = passed + failures.length;
    console.log(`API integration test: ${passed}/${total} assertions passed`);
    if (failures.length > 0) {
      console.error("Failed assertions:");
      for (const f of failures) console.error(`- ${f}`);
      exitCode = 1;
    } else {
      console.log("All /v1 API behaviours verified.");
    }
  } catch (err) {
    console.error("API integration test crashed:", err);
    exitCode = 1;
  } finally {
    server.kill("SIGTERM");
  }
  process.exitCode = exitCode;
}

await main();
