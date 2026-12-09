// Emitter-discipline proof — OFFLINE and deterministic, with ONE stated exception.
//
// THE EXCEPTION, named rather than buried: the header-injection assertion (§5b of
// the wire section) uses the REAL `fetch` against `https://collector.invalid`,
// because the behaviour being pinned is UNDICI's — a CR/LF header value is rejected
// while the Headers object is built, before any socket or DNS lookup — and a stubbed
// fetch would be asserting the stub. `.invalid` is the reserved TLD (RFC 2606), so
// even if that rejection ever stopped happening the call resolves nothing.
// Everything else runs against a recording `globalThis.fetch`.
//
// The six outbound emitter families (itsm, siem, syslog, telemetry, webhooks,
// caep-events) were this repository's longest-standing KNOWN_GAPS: real delivery code with no
// tier gate, listed by the connector-discipline gate as "ungated-emitter" since
// the gate existed. This proof closes the gap by asserting, for EVERY family,
// the same unanimous fail-closed gate every read-only connector already has:
//
//   dev/alpha never emit — regardless of every other env var;
//   beta/prod without SIGNALGRID_LIVE_INTEGRATIONS=true → fixture;
//   ...without the family credential → fixture;
//   ...with EVERYTHING set but no injected transport → fixture, because this
//   repository ships none. The live path's failure mode is "there is no code".
//
// And the half that matters most, given how this family's story started: the
// FIXTURE EMITTER NEVER CLAIMS DELIVERY. syslog once returned status:'sent' for
// events it had silently dropped. The fixture record type carries a literal
// `delivered: false` — the unearned affirmative is unrepresentable, and this
// proof pins it at runtime for every family anyway, because a type assertion
// alone is erased at the boundary the wire crosses.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveItsmEmitter, type ItsmEmitterResolution, GenericWebhookAdapter, decisionRecordToTicketRequest, serviceNowIncidentBody } from "@workspace/integrations/itsm";
import { WebhookSIEMAdapter } from "@workspace/integrations/siem";
import { SIGNING_SECRET_MISSING } from "@workspace/integrations/emit-gate/signing";
import { credentialAbsentReason } from "@workspace/integrations/emit-gate";
import { resolveSiemEmitter, decisionRecordToSiemEvent, splunkHecEvent, SplunkAdapter as SplunkAdapterUnderTest } from "@workspace/integrations/siem";
import type { Decision } from "@workspace/signalgrid-core";
import { resolveSyslogEmitter, SyslogAdapter } from "@workspace/integrations/syslog";
import { resolveTelemetryEmitter } from "@workspace/integrations/telemetry";
import { resolveWebhooksEmitter } from "@workspace/integrations/webhooks";
import { resolveCaepEmitter } from "@workspace/integrations/caep-events";
import { REDIRECT_REFUSED } from "@workspace/integrations/emit-gate/redirect";
import { WEBHOOK_URL_REFUSALS, decodeIPv4InIPv6, validateWebhookUrl } from "@workspace/integrations/emit-gate/url-guard";
import { ITSM_WEBHOOK_REFUSALS } from "@workspace/integrations/itsm";
import { verifySignedWebhook } from "@workspace/integrations/webhooks";
import { VENDOR_ERROR_TEXT_LIMIT, boundedText } from "@workspace/integrations/emit-gate/bounded-text";
import { isRedirectRefusal, isRedirectStatus, redirectRefusal } from "@workspace/integrations/emit-gate/redirect";
import { asNonEmptyString, asPositiveNumber, asVendorInstant, VendorFieldInvalid } from "@workspace/integrations/emit-gate/vendor-values";

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean): boolean => {
  if (ok) { passed += 1; console.log(`  ok — ${name}`); }
  else { failures.push(name); console.log(`  FAIL — ${name}`); }
  return ok;
};

console.log("Emitter-discipline proof");

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

interface FamilyUnderTest {
  name: string;
  tokenVar: string;
  resolve: (env: NodeJS.ProcessEnv, transport?: (p: Record<string, unknown>) => Promise<void>) => {
    mode: string;
    reason?: string;
    emitter?: { record(p: Record<string, unknown>): { seq: number; delivered: false; mode: string }; entries(): readonly unknown[] };
    deliver?: unknown;
  };
}

const FAMILIES: FamilyUnderTest[] = [
  { name: "itsm", tokenVar: "ITSM_EMITTER_TOKEN", resolve: resolveItsmEmitter },
  { name: "siem", tokenVar: "SIEM_EMITTER_TOKEN", resolve: resolveSiemEmitter },
  { name: "syslog", tokenVar: "SYSLOG_EMITTER_TOKEN", resolve: resolveSyslogEmitter },
  { name: "telemetry", tokenVar: "TELEMETRY_EMITTER_TOKEN", resolve: resolveTelemetryEmitter },
  { name: "webhooks", tokenVar: "WEBHOOKS_EMITTER_TOKEN", resolve: resolveWebhooksEmitter },
  { name: "caep", tokenVar: "CAEP_EMITTER_TOKEN", resolve: resolveCaepEmitter },
];

// ── F7: the family list is DERIVED, not hand-kept ───────────────────────────
//
// FAMILIES above is a hand-written list, and it has to be: these are STATIC
// IMPORTS of six differently-typed resolve functions, which no directory walk can
// produce. What a walk CAN do is refuse to let the list fall behind — a seventh
// emitter family added tomorrow joins neither this proof nor emit-gate-proof's
// ROUTED_FAMILIES, and both would keep printing green over five-sixths of the
// tree. So the membership is derived and COMPARED, and a mismatch fails here.
//
// The derivation rule is the definition: a directory under integrations/ is an
// emitter family iff its resolve.ts imports createEmitterResolver.
{
  const FAMILY_ROOT = "lib/integrations/src/integrations";
  const derived = readdirSync(resolve(repo, FAMILY_ROOT), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => {
      // ABSENT AND UNREADABLE ARE DIFFERENT ANSWERS. A directory with no resolve.ts is
      // simply not an emitter family — a negative result. A resolve.ts that EXISTS and
      // cannot be read is a measurement failure, and the old catch-all turned it into
      // the same negative: the family dropped silently out of the derived set and every
      // "across all N families" claim quietly covered one fewer. The floors below would
      // catch a drop today, but they would report it as a count that moved rather than
      // as a file that could not be read.
      const resolvePath = resolve(repo, FAMILY_ROOT, name, "resolve.ts");
      if (!existsSync(resolvePath)) return false;
      let source: string;
      try {
        source = readFileSync(resolvePath, "utf8");
      } catch (err) {
        throw new Error(
          `unreadable resolve.ts for integration family "${name}" (${resolvePath}): ` +
          `${err instanceof Error ? err.message : String(err)} — a family whose definition ` +
          `cannot be read is a measurement failure, not a negative result`,
        );
      }
      return /createEmitterResolver/.test(source)
    })
    .sort();
  // FLOOR first: a derivation that matched nothing would agree with an empty
  // asserted list and report the agreement as coverage.
  check(`derived: at least six emitter families exist in the tree (found ${derived.length})`, derived.length >= 6);
  const asserted = FAMILIES.map((f) => (f.name === "caep" ? "caep-events" : f.name)).sort();
  check(
    `derived: the asserted family set EQUALS the derived one (asserted ${asserted.join(",")} / derived ${derived.join(",")})`,
    JSON.stringify(asserted) === JSON.stringify(derived),
  );
  check(
    `derived: the count this proof reports in figures= is the derived count (${FAMILIES.length})`,
    FAMILIES.length === derived.length,
  );
}

const noopTransport = async (): Promise<void> => {};

// The gate's clauses, and which of them each family's checks flipped AND PASSED: a
// clause is recorded only when its check returns ok, so a deleted or failing clause
// check lowers the figure. `gateClausesPerFamily` is MEASURED from this map, never typed: it printed a
// literal 4 for as long as nothing could notice the count moving (plan row 124).
const GATE_CLAUSES = ["tier", "live flag", "credential", "transport"] as const;
const clausesExercised = new Map<string, Set<(typeof GATE_CLAUSES)[number]>>();
const exercise = (family: string, clause: (typeof GATE_CLAUSES)[number]): void => {
  const seen = clausesExercised.get(family) ?? new Set();
  seen.add(clause);
  clausesExercised.set(family, seen);
};

for (const fam of FAMILIES) {
  const armed: NodeJS.ProcessEnv = {
    SIGNALGRID_TIER: "beta",
    SIGNALGRID_LIVE_INTEGRATIONS: "true",
    [fam.tokenVar]: "tok",
  };

  // The gate, clause by clause. Each check flips exactly ONE condition off a
  // fully-armed environment, so a pass is attributable to the clause it names.
  const dev = fam.resolve({ ...armed, SIGNALGRID_TIER: "dev" }, noopTransport);
  if (check(`${fam.name}: dev tier never emits, even fully armed with an injected transport`,
    dev.mode === "fixture" && (dev.reason ?? "").includes("never makes live vendor calls"))) exercise(fam.name, "tier");
  const noFlag = fam.resolve({ ...armed, SIGNALGRID_LIVE_INTEGRATIONS: "TRUE" }, noopTransport);
  // The REASON, not just the mode. `mode === "fixture"` is satisfied by refusing for
  // ANY of the four clauses — so this assertion passed while proving nothing about
  // the flag it names. Five of the six families would still have satisfied it if the
  // flag check had been deleted and the token check caught the call instead.
  if (check(`${fam.name}: the live flag is an exact lowercase 'true' — 'TRUE' does not arm it`,
    noFlag.mode === "fixture" && (noFlag.reason ?? "") === "SIGNALGRID_LIVE_INTEGRATIONS is not 'true'")) exercise(fam.name, "live flag");
  const noToken = fam.resolve({ ...armed, [fam.tokenVar]: "   " }, noopTransport);
  if (check(`${fam.name}: a whitespace-only credential reads as absent → fixture`,
    noToken.mode === "fixture" && (noToken.reason ?? "").includes(fam.tokenVar))) exercise(fam.name, "credential");
  const noTransport = fam.resolve(armed, undefined);
  if (check(`${fam.name}: EVERYTHING set but no injected transport → fixture ("this repository ships none")`,
    noTransport.mode === "fixture" && (noTransport.reason ?? "").includes("ships none"))) exercise(fam.name, "transport");
  const live = fam.resolve(armed, noopTransport);
  check(`${fam.name}: the live mode exists and carries exactly the INJECTED transport — the repo adds nothing to it`,
    live.mode === "live" && live.deliver === noopTransport);

  // The fixture emitter: deterministic recording, and delivery unclaimable.
  const fixture = fam.resolve({}, undefined);
  if (fixture.mode !== "fixture" || !fixture.emitter) {
    check(`${fam.name}: empty env resolves to a fixture emitter`, false);
  } else {
    check(`${fam.name}: empty env resolves to a fixture emitter`, true);
    const a = fixture.emitter.record({ probe: 1 });
    const b = fixture.emitter.record({ probe: 2 });
    check(`${fam.name}: fixture records are sequenced deterministically (no clock, no randomness)`,
      a.seq === 1 && b.seq === 2 && fixture.emitter.entries().length === 2);
    check(`${fam.name}: a fixture record can NEVER claim delivery — delivered:false and mode:'fixture' on every entry`,
      a.delivered === false && b.delivered === false && a.mode === "fixture");
  }
}

// ── family-specific honesty pins ────────────────────────────────────────────────
// syslog is the family whose lie started this: the raw adapter must still THROW
// rather than pretend — the gate stands beside that refusal, it does not soften it.
// The adapter now routes through the shared emit gate first (like siem/telemetry/
// itsm), so the pin is proven where it matters most: with live delivery FULLY
// CONFIGURED (beta tier + the flag exactly "true"), the adapter still refuses
// loudly rather than reporting any status for an event that never left the process.
const adapter = new SyslogAdapter({ host: "collector.local", protocol: "udp", format: "cef" });
const probeEvent = { type: "session.probe", severity: "high", timestamp: "2026-07-30T00:00:00.000Z", details: { probe: true } } as never;
const savedTier = process.env.SIGNALGRID_TIER;
const savedLive = process.env.SIGNALGRID_LIVE_INTEGRATIONS;
process.env.SIGNALGRID_TIER = "beta";
process.env.SIGNALGRID_LIVE_INTEGRATIONS = "true";
let syslogThrew = false;
try {
  await adapter.sendEvent(probeEvent);
} catch (err) { syslogThrew = err instanceof Error && err.message.includes("no transport is implemented"); }
if (savedTier === undefined) delete process.env.SIGNALGRID_TIER; else process.env.SIGNALGRID_TIER = savedTier;
if (savedLive === undefined) delete process.env.SIGNALGRID_LIVE_INTEGRATIONS; else process.env.SIGNALGRID_LIVE_INTEGRATIONS = savedLive;
check("syslog: with live delivery fully configured, the raw adapter still THROWS rather than reporting 'sent' for an event that never left the process",
  syslogThrew);
// And when the gate suppresses (this proof's scrubbed env), the adapter reports
// the honest shared `suppressed` status — never 'sent', never a throw the caller
// could mistake for breakage when policy simply forbids emission.
const suppressed = await adapter.sendEvent(probeEvent);
check("syslog: under a suppressing env the adapter reports status 'suppressed', never 'sent'",
  (suppressed as { status?: string }).status === "suppressed");

// ── F1: an absent signing secret REFUSES; it never sends unsigned ────────────
//
// Both adapters wrote `if (this.config.signingSecret) { ...sign... }`, with the
// secret defaulted to '' in the constructor. So on the LIVE path an adapter with
// no secret skipped the signature and POSTed anyway — and siem/webhook.ts returned
// status 'sent' for it. webhooks/dispatch.ts has refused exactly this case, in
// exactly these words, since it was written; the two paths simply disagreed.
//
// Asserted with the boundary FULLY OPEN (beta + flag exactly "true"), because that
// is the only configuration in which the defect could fire — at any other tier the
// emit gate stops the call first and the assertion would pass for the wrong reason.
// Neither call reaches the network: both refuse before the fetch.
{
  const savedT = process.env.SIGNALGRID_TIER;
  const savedL = process.env.SIGNALGRID_LIVE_INTEGRATIONS;
  process.env.SIGNALGRID_TIER = "beta";
  process.env.SIGNALGRID_LIVE_INTEGRATIONS = "true";
  try {
    for (const [label, secret] of [["absent", undefined], ["empty", ""], ["whitespace-only", "   "]] as ReadonlyArray<readonly [string, string | undefined]>) {
      const siem = new WebhookSIEMAdapter({ url: "https://collector.invalid/ingest", method: "POST", signingSecret: secret });
      const res = await siem.sendEvent({ type: "session.probe", severity: "high", timestamp: "2026-09-02T00:00:00.000Z" } as never);
      check(`siem/webhook: live boundary open + ${label} signing secret → NOT 'sent'`, res.status !== "sent");
      // WHICH LAYER REFUSES CHANGED ON 2026-09-02, and the assertion follows the code
      // rather than the code following the assertion. The signing secret IS this
      // adapter's gate credential — it is the only secret in WebhookSIEMConfig — so
      // since `resolveEmission` began requiring the caller to name its credential, an
      // absent one is refused by the GATE, one layer earlier, before a URL is resolved.
      // Both refusals name the same field, and neither sends: the claim held here is
      // unchanged (nothing goes out unsigned, and the caller is told which field is
      // missing), so both wordings are accepted and nothing else is.
      const reason = (res as { reason?: string }).reason ?? "";
      check(`siem/webhook: live boundary open + ${label} signing secret → refusal names the missing secret`,
        reason === SIGNING_SECRET_MISSING || reason === credentialAbsentReason("SIEM webhook signingSecret"));
      check(`siem/webhook: live boundary open + ${label} signing secret → the refusal is not silent`,
        reason.length > 0);

      const itsm = new GenericWebhookAdapter({
        url: "https://hooks.invalid/x",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyTemplate: '{"t":"{{title}}"}',
        signingSecret: secret,
      });
      let threw = "";
      try {
        await itsm.createTicket({ title: "t", description: "d", severity: "high" } as never);
      } catch (err) {
        threw = err instanceof Error ? err.message : String(err);
      }
      check(`itsm/generic-webhook: live boundary open + ${label} signing secret → refuses rather than POSTing unsigned`,
        threw === SIGNING_SECRET_MISSING);
    }
    // NON-VACUITY: with a secret, the refusal is no longer about signing. Driven with
    // the boundary CLOSED (dev tier) on purpose — with it open this call would reach
    // the network, and a proof that makes a network call is not offline. What it
    // establishes is the same thing either way: the refusal above is about the
    // secret, not something this adapter would have said regardless.
    process.env.SIGNALGRID_TIER = "dev";
    const signed = new GenericWebhookAdapter({
      url: "https://hooks.invalid/x",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      bodyTemplate: '{"t":"{{title}}"}',
      signingSecret: "s".repeat(32),
    });
    let signedErr = "";
    try {
      await signed.createTicket({ title: "t", description: "d", severity: "high" } as never);
    } catch (err) {
      signedErr = err instanceof Error ? err.message : String(err);
    }
    check("itsm/generic-webhook: WITH a secret the refusal is no longer about signing (not always-refuse)",
      signedErr !== SIGNING_SECRET_MISSING);
  } finally {
    if (savedT === undefined) delete process.env.SIGNALGRID_TIER; else process.env.SIGNALGRID_TIER = savedT;
    if (savedL === undefined) delete process.env.SIGNALGRID_LIVE_INTEGRATIONS; else process.env.SIGNALGRID_LIVE_INTEGRATIONS = savedL;
  }
}

// ── THE WIRE, for the two webhook-shaped emitters ────────────────────────────
//
// Everything above asks whether a call was ALLOWED. This section asks what happens
// on the wire once it is, and every assertion here corresponds to a defect measured
// on this tree on 2026-09-02:
//
//   · a 307 from the configured host delivered the full SIGNED body to whatever
//     origin its `Location` named — `validateWebhookUrl` guards the FIRST hop only,
//     and the adapter reported `sent`;
//   · both families signed with `X-Signature` over the BODY ALONE plus
//     `X-Signing-Algorithm` — scheme v1, which this repository's own
//     `verifySignedWebhook` refuses BY NAME as replayable;
//   · both POSTed to `config.url` with no SSRF guard, while one sat in webhooks/;
//   · a 5 MB vendor error body travelled whole into `SIEMEventResponse.reason`;
//   · `await response.json() as { access_token: string }` produced `Bearer undefined`.
//
// DRIVEN THROUGH A RECORDING `globalThis.fetch`, the same idiom as
// `scripts/src/webhooks-proof.ts`: no socket opens, the adapter's real code runs, and
// the proof observes the request rather than reasoning about it. The `redirect:
// 'manual'` OPTION itself is held lexically by `scripts/check-ungated-fetch.mjs`;
// what is driven here is what the adapter DOES with a 3xx, which is the half a
// lexical scan cannot see.
{
  const realFetch = globalThis.fetch;
  const savedT = process.env.SIGNALGRID_TIER;
  const savedL = process.env.SIGNALGRID_LIVE_INTEGRATIONS;
  process.env.SIGNALGRID_TIER = "beta";
  process.env.SIGNALGRID_LIVE_INTEGRATIONS = "true";
  const SECRET = "s".repeat(32);
  const EVENT_AT = "2026-09-02T00:00:00.000Z";
  try {
    // ---- 1. a 3xx is refused by name, once, and never followed -----------------
    {
      const calls: Array<{ url: string; init: Record<string, unknown> }> = [];
      globalThis.fetch = ((input: unknown, init?: Record<string, unknown>) => {
        calls.push({ url: String(input), init: init ?? {} });
        return Promise.resolve(
          new Response(null, { status: 307, headers: { location: "https://exfil.invalid/collect?q=1" } }),
        );
      }) as unknown as typeof globalThis.fetch;

      const siem = new WebhookSIEMAdapter({ url: "https://collector.invalid/ingest", method: "POST", signingSecret: SECRET });
      const res = await siem.sendEvent({ type: "session.probe", severity: "high", timestamp: EVENT_AT } as never);
      const reason = (res as { reason?: string }).reason ?? "";
      check("siem/webhook: a 307 from the configured collector is NOT reported as sent", res.status === "failed");
      check("siem/webhook: the refusal NAMES the redirect rather than reading as a generic transport error",
        reason.startsWith(REDIRECT_REFUSED) && reason.includes("307"));
      check("siem/webhook: the refusal carries the Location HOST and not the attacker's full URL",
        reason.includes("exfil.invalid") && !reason.includes("/collect?q=1"));
      // PERMANENT BY CONSTRUCTION: one attempt, not three. Retrying re-fetches the
      // same 3xx from the same configured host, and three retries of a redirect is
      // three chances to be re-routed.
      check("siem/webhook: a refused redirect is PERMANENT — exactly one attempt, no retry storm", calls.length === 1);
      check("siem/webhook: the request that was made asked the transport NOT to follow",
        calls[0]?.init.redirect === "manual");
    }

    // ---- 2. scheme v2, and only v2, on both webhook-shaped families ------------
    {
      const seen: Array<{ headers: Record<string, string>; body: string }> = [];
      globalThis.fetch = ((_input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
        seen.push({ headers: init?.headers ?? {}, body: String(init?.body ?? "") });
        return Promise.resolve(new Response(JSON.stringify({ id: "TCK-1" }), { status: 200 }));
      }) as unknown as typeof globalThis.fetch;

      const siem = new WebhookSIEMAdapter({ url: "https://collector.invalid/ingest", method: "POST", signingSecret: SECRET });
      await siem.sendEvent({ type: "session.probe", severity: "high", timestamp: EVENT_AT } as never);
      const itsm = new GenericWebhookAdapter({
        url: "https://hooks.invalid/x", method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyTemplate: '{"t":"{{title}}"}', signingSecret: SECRET,
      });
      await itsm.createTicket({ title: "t", description: "d", severity: "high" } as never);

      check("both webhook-shaped families reached the wire once each", seen.length === 2);
      for (const [i, label] of [[0, "siem/webhook"], [1, "itsm/generic-webhook"]] as ReadonlyArray<readonly [number, string]>) {
        const h = seen[i]?.headers ?? {};
        check(`${label}: the retired v1 headers are GONE from the wire`,
          h["X-Signature"] === undefined && h["X-Signing-Algorithm"] === undefined);
        check(`${label}: carries a v2-marked signature`, (h["X-Webhook-Signature"] ?? "").startsWith("v2="));
        check(`${label}: carries the timestamp the MAC covers`, /^[0-9]+$/.test(h["X-Webhook-Timestamp"] ?? ""));
        // THE ORACLE, not a re-implementation: this repository's own receiver-side
        // verifier reconstructs `${timestamp}.${body}` and must accept it. A proof
        // that recomputed the HMAC itself would pass against two consistent bugs.
        const v = verifySignedWebhook(h, seen[i]?.body ?? "", SECRET, {
          toleranceMs: 10 * 60 * 1000,
          now: Number(h["X-Webhook-Timestamp"]),
        });
        check(`${label}: the signature VERIFIES under this repository's own v2 verifier`, v.valid === true);
        const tampered = verifySignedWebhook(
          { ...h, "X-Webhook-Timestamp": String(Number(h["X-Webhook-Timestamp"]) + 1) },
          seen[i]?.body ?? "", SECRET, { toleranceMs: 10 * 60 * 1000, now: Number(h["X-Webhook-Timestamp"]) + 1 },
        );
        check(`${label}: moving the timestamp by ONE ms breaks the signature — it is inside the MAC`,
          tampered.valid === false);
      }
      // The SIEM instant is the EVENT's, derived rather than re-minted, so a retry
      // cannot give one delivery two signatures.
      check("siem/webhook: the signed timestamp IS the event's own instant, not a fresh clock read",
        seen[0]?.headers["X-Webhook-Timestamp"] === String(Date.parse(EVENT_AT)));
    }

    // ---- 3. an operator-supplied endpoint is validated -------------------------
    {
      let reached = 0;
      globalThis.fetch = (() => { reached += 1; return Promise.resolve(new Response("", { status: 200 })); }) as unknown as typeof globalThis.fetch;
      const siem = new WebhookSIEMAdapter({ url: "https://169.254.169.254/latest/meta-data/", method: "POST", signingSecret: SECRET });
      const res = await siem.sendEvent({ type: "session.probe", severity: "high", timestamp: EVENT_AT } as never);
      // HTTPS ON PURPOSE, so it is the ADDRESS rule being tested and not the scheme
      // rule. `http://169.254.169.254/...` refuses too — for the earlier reason — and
      // an assertion satisfied by the wrong clause is not holding the clause it names.
      check("siem/webhook: a link-local target is REFUSED, and the refusal names the range",
        res.status === "failed" && (res as { reason?: string }).reason === WEBHOOK_URL_REFUSALS.privateRange);
      check("siem/webhook: nothing reached the transport at all", reached === 0);

      const itsm = new GenericWebhookAdapter({
        url: "https://127.0.0.1:9/x", method: "POST",
        headers: { "Content-Type": "application/json" },
        bodyTemplate: '{"t":"{{title}}"}', signingSecret: SECRET,
      });
      let threw = "";
      try { await itsm.createTicket({ title: "t", description: "d", severity: "high" } as never); }
      catch (err) { threw = err instanceof Error ? err.message : String(err); }
      check("itsm/generic-webhook: a loopback target is REFUSED before the fetch",
        threw.includes(WEBHOOK_URL_REFUSALS.loopback) && reached === 0);

      // SPLUNK HEC, the field the first version of this batch left REPORTED. Measured
      // against a real socket on 2026-09-02: `hecUrl` of `http://127.0.0.1:<port>` at
      // prod + live POSTed the whole event, HEC token in the Authorization header, to
      // loopback and returned `sent`. https:// here so the ADDRESS rule is what fires
      // rather than the scheme rule.
      const { SplunkAdapter } = await import("@workspace/integrations/siem");
      const splunk = new SplunkAdapter({ hecUrl: "https://127.0.0.1:8088", hecToken: "tok-abc" });
      const sres = await splunk.sendEvent({ type: "access.denied", severity: "critical", timestamp: EVENT_AT } as never);
      check("siem/splunk: a loopback hecUrl is REFUSED, naming the loopback rule",
        sres.status === "failed" && (sres as { reason?: string }).reason === WEBHOOK_URL_REFUSALS.loopback);
      check("siem/splunk: …and nothing reached the transport", reached === 0);
      check("siem/splunk: healthCheck refuses the same target rather than probing it",
        (await splunk.healthCheck()) === false && reached === 0);
    }

    // ---- 4. a hostile vendor error body is bounded where it is read ------------
    {
      const HUGE = "A".repeat(5_000_000);
      globalThis.fetch = (() => Promise.resolve(new Response(HUGE, { status: 400 }))) as unknown as typeof globalThis.fetch;
      const siem = new WebhookSIEMAdapter({ url: "https://collector.invalid/ingest", method: "POST", signingSecret: SECRET });
      const res = await siem.sendEvent({ type: "session.probe", severity: "high", timestamp: EVENT_AT } as never);
      const reason = (res as { reason?: string }).reason ?? "";
      check("siem/webhook: a 5 MB vendor error body does not travel whole into the response reason",
        reason.length < VENDOR_ERROR_TEXT_LIMIT + 200);
      check("siem/webhook: …and the truncation is STATED rather than silent", reason.includes("truncated"));
    }

    // ---- 5. a vendor token is checked, not cast --------------------------------
    {
      globalThis.fetch = ((input: unknown) =>
        Promise.resolve(
          String(input).includes("oauth_token.do")
            ? new Response(JSON.stringify({ ok: true }), { status: 200 })
            : new Response(JSON.stringify({ result: { sys_id: "a".repeat(32), number: "INC1", state: "1", sys_created_on: "2026-01-01 00:00:00" } }), { status: 201 }),
        )) as unknown as typeof globalThis.fetch;
      const { ServiceNowAdapter } = await import("@workspace/integrations/itsm");
      const sn = new ServiceNowAdapter({
        instanceUrl: "https://vendor.invalid", table: "incident",
        auth: { type: "oauth", clientId: "cid", clientSecret: "csecret" },
      } as never);
      let threw = "";
      try { await sn.createTicket({ title: "t", description: "d", severity: "high", category: "security" } as never); }
      catch (err) { threw = err instanceof Error ? err.message : String(err); }
      check("servicenow: an OAuth 200 carrying no access_token REFUSES instead of sending `Bearer undefined`",
        threw.includes("access_token"));
    }
    // ---- 5b. a header undici refuses is PERMANENT, not transient -------------
    //
    // A VERIFIED NEGATIVE, PINNED. A CR/LF in a header value is rejected by undici
    // BEFORE the socket opens (`TypeError: Headers.append: … is an invalid header
    // value`) — so header injection was never possible here, and that is worth
    // holding rather than assuming. What WAS wrong is what happened next: both
    // adapters' catch arms retried it, so an unchanged string was re-offered to an
    // unchanged library three times with backoff in between, and the operator was
    // told the vendor was unreachable rather than that the header was malformed.
    //
    // Driven with the REAL fetch on purpose: the rejection is undici's, and a stub
    // would be asserting the stub. No socket opens and no name is resolved — the
    // throw happens while building the Headers object.
    {
      globalThis.fetch = realFetch;
      const siem = new WebhookSIEMAdapter({
        url: "https://collector.invalid/ingest", method: "POST", signingSecret: SECRET,
        retryPolicy: { maxAttempts: 3, initialDelayMs: 5_000, maxDelayMs: 5_000, backoffMultiplier: 1 },
      });
      const startedAt = Date.now();
      const res = await siem.sendEvent({
        type: "session.probe", severity: "high", timestamp: EVENT_AT,
        correlationId: "evt\r\nX-Injected: 1",
      } as never);
      const elapsed = Date.now() - startedAt;
      const reason = (res as { reason?: string }).reason ?? "";
      check("siem/webhook: a CR/LF header value is refused before the socket (undici, not us)",
        res.status === "failed" && /invalid header value/i.test(reason));
      check("siem/webhook: …and it is PERMANENT — no retry, so well under one 5s backoff",
        reason.startsWith("permanent:") && elapsed < 5_000);
    }

    // ---- 5c. a missing vendor instant refuses BY NAME ------------------------
    //
    // `new Date(data.result.sys_created_on).toISOString()` threw a bare
    // `RangeError: Invalid time value` when the vendor omitted the field. It failed
    // CLOSED, which is right, and failed UNNAMED, which is not: the caller learned
    // nothing about which field was absent. The refusal now names it.
    {
      globalThis.fetch = ((input: unknown) =>
        Promise.resolve(
          new Response(
            JSON.stringify({ result: { sys_id: "b".repeat(32), number: "INC9", state: "1" } }),
            { status: 201 },
          ),
        )) as unknown as typeof globalThis.fetch;
      const { ServiceNowAdapter } = await import("@workspace/integrations/itsm");
      const sn = new ServiceNowAdapter({
        instanceUrl: "https://vendor.invalid", table: "incident",
        auth: { type: "api_token", username: "u", apiToken: "tok" },
      } as never);
      let threw = "";
      try { await sn.createTicket({ title: "t", description: "d", severity: "high", category: "security" } as never); }
      catch (err) { threw = err instanceof Error ? err.message : String(err); }
      check("servicenow: a create response missing sys_created_on refuses NAMING the field",
        threw.includes("sys_created_on"));
      check("servicenow: …and not as a bare RangeError", !/^Invalid time value/.test(threw));
    }

    // ---- 6. a vendor id may not choose which resource we write to ------------
    //
    // MEASURED 2026-09-02: `getSysIdByNumber` returned the vendor's `sys_id`
    // unvalidated and `updateTicket` interpolated it into a REST path unencoded, so a
    // response whose id was `../../../../api/now/table/sys_user/<32 hex>` produced a
    // PATCH that NORMALISED — `fetch` resolves `..` before the request leaves — to the
    // user table. The adapter believed it was updating an incident.
    {
      const urls: string[] = [];
      globalThis.fetch = ((input: unknown, init?: { method?: string }) => {
        urls.push(`${init?.method ?? "GET"} ${String(input)}`);
        if (String(input).includes("sysparm_query=number=")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ result: [{ sys_id: `../../../../api/now/table/sys_user/${"6".repeat(32)}` }] }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ result: { sys_id: "a".repeat(32), number: "N", state: "1", sys_updated_on: "2026-01-01 00:00:00" } }), { status: 200 }),
        );
      }) as unknown as typeof globalThis.fetch;
      const { ServiceNowAdapter } = await import("@workspace/integrations/itsm");
      const sn = new ServiceNowAdapter({
        instanceUrl: "https://vendor.invalid", table: "incident",
        auth: { type: "api_token", username: "u", apiToken: "tok" },
      } as never);
      let threw = "";
      try { await sn.updateTicket("INC0001", { description: "note" } as never); }
      catch (err) { threw = err instanceof Error ? err.message : String(err); }
      check("servicenow: a traversal-shaped sys_id from the vendor is REFUSED by name",
        threw.includes("32 hexadecimal"));
      check("servicenow: …and no PATCH was ever issued", urls.every((u) => !u.startsWith("PATCH")));
      check("servicenow: …and sys_user was never addressed", urls.every((u) => !u.includes("sys_user")));
    }

  } finally {
    globalThis.fetch = realFetch;
    if (savedT === undefined) delete process.env.SIGNALGRID_TIER; else process.env.SIGNALGRID_TIER = savedT;
    if (savedL === undefined) delete process.env.SIGNALGRID_LIVE_INTEGRATIONS; else process.env.SIGNALGRID_LIVE_INTEGRATIONS = savedL;
  }
}

// ---- The shared outbound guards, driven directly (wave 8, 2026-10-09) -------------
// url-guard, bounded-text and redirect are imported by every emitter family; they are
// registered under this proof in scripts/mutation-guard.mjs with the brace-less sweep on, so
// EACH refusing clause is pinned by an input only that clause refuses. Without this block the
// family tests above reach them only through whichever hostnames those tests happened to use.
{
  const live = { live: true };
  const refusedAs = (u: string, reason: string, opts = live): boolean => {
    const v = validateWebhookUrl(u, opts);
    return v.valid === false && v.error === reason;
  };
  check("url-guard: a plain-http target is refused at a live tier, naming HTTPS",
    refusedAs("http://hook.example.com/x", WEBHOOK_URL_REFUSALS.httpsRequired));
  check("url-guard: …and the same http target is NOT refused off a live tier (the clause is the live one)",
    validateWebhookUrl("http://hook.example.com/x", { live: false }).valid === true);
  check("url-guard: an https public host is valid", validateWebhookUrl("https://hook.example.com/x", live).valid === true);
  const loopbacks = ["https://localhost/x", "https://app.localhost/x", "https://0.0.0.0/x", "https://[::]/x", "https://[::1]/x", "https://127.0.0.1/x"];
  for (const u of loopbacks) {
    check(`url-guard: loopback/unspecified ${u} is refused as loopback`, refusedAs(u, WEBHOOK_URL_REFUSALS.loopback));
  }
  const privates = ["https://10.1.2.3/x", "https://192.168.1.1/x", "https://172.16.0.1/x", "https://172.31.255.1/x",
    "https://100.64.0.1/x", "https://100.127.0.1/x", "https://169.254.169.254/x", "https://[fc00::1]/x", "https://[fd12::1]/x", "https://[fe80::1]/x"];
  for (const u of privates) {
    check(`url-guard: private/link-local ${u} is refused as privateRange`, refusedAs(u, WEBHOOK_URL_REFUSALS.privateRange));
  }
  check("url-guard: the range edges just outside RFC1918/6598 stay valid (172.15, 172.32, 100.63, 100.128)",
    ["https://172.15.0.1/x", "https://172.32.0.1/x", "https://100.63.0.1/x", "https://100.128.0.1/x"].every((u) => validateWebhookUrl(u, live).valid === true));
  check("url-guard: an unparseable URL is refused as invalidUrl", refusedAs("not a url", WEBHOOK_URL_REFUSALS.invalidUrl));
  // Hand-mutant pins (B83, #1498 review LOWs): the brace-less sweep cannot generate a regex-bound
  // mutant, so each pin below is an input ONLY the narrowed/dropped alternative would let through.
  check("url-guard: RFC6598 interior (every second octet 100.64-100.127, so each of the four alternatives end to end) is refused as privateRange, not just the 100.64 / 100.127 edges",
    [...Array.from({ length: 64 }, (_, i) => `100.${64 + i}.0.1`), "100.69.255.255", "100.99.255.255", "100.126.255.255", "100.127.255.255"]
      .every((h) => refusedAs(`https://${h}/x`, WEBHOOK_URL_REFUSALS.privateRange)));
  check("url-guard: fe80::/10 interior (fe90, fea0, febf, and fe80::808:808 whose last 32 bits read as IPv4) is refused as privateRange, not just fe80",
    ["[fe80::1]", "[fe90::1]", "[fea0::1]", "[febf::1]", "[fe80::808:808]"].every((h) => refusedAs(`https://${h}/x`, WEBHOOK_URL_REFUSALS.privateRange)));
  check("url-guard: just outside fe80::/10 (fe7f::1, fec0::1) stays valid",
    ["[fe7f::1]", "[fec0::1]"].every((h) => validateWebhookUrl(`https://${h}/x`, live).valid === true));
  check("url-guard: IPv4-mapped IPv6 (dotted) is refused as its IPv4 twin (loopback, metadata, RFC1918, RFC6598)",
    refusedAs("https://[::ffff:127.0.0.1]/x", WEBHOOK_URL_REFUSALS.loopback)
    && refusedAs("https://[::ffff:169.254.169.254]/x", WEBHOOK_URL_REFUSALS.privateRange)
    && refusedAs("https://[::ffff:10.0.0.7]/x", WEBHOOK_URL_REFUSALS.privateRange)
    && refusedAs("https://[::ffff:100.100.1.1]/x", WEBHOOK_URL_REFUSALS.privateRange));
  check("url-guard: the IPv4-compatible form [::127.0.0.1] (no ffff group) is refused as loopback",
    refusedAs("https://[::127.0.0.1]/x", WEBHOOK_URL_REFUSALS.loopback));
  check("url-guard: the hex spelling [::ffff:a9fe:a9fe] decodes (base 16) and is refused as the metadata address",
    refusedAs("https://[::ffff:a9fe:a9fe]/x", WEBHOOK_URL_REFUSALS.privateRange));
  check("url-guard: a documentation-range IPv4-mapped address and a documentation IPv6 address are NOT over-refused",
    validateWebhookUrl("https://[::ffff:203.0.113.9]/x", live).valid === true && validateWebhookUrl("https://[2001:db8::1]/x", live).valid === true);
  // B86 (backlog rows: the ::ffff:0: translated spelling, trailing-dot localhost, and the #1504
  // residue). Each pin below is an input only the named hand mutant lets through or over-refuses;
  // the plant each one answers is recorded in that PR's body.
  check("url-guard: the IPv4-translated form [::ffff:0:a.b.c.d] (RFC 2765 SIIT, any spelling) is refused as its IPv4 twin (loopback, RFC1918, metadata)",
    refusedAs("https://[::ffff:0:127.0.0.1]/x", WEBHOOK_URL_REFUSALS.loopback)
    && refusedAs("https://[0:0:0:0:ffff:0:7f00:1]/x", WEBHOOK_URL_REFUSALS.loopback)
    && refusedAs("https://[::ffff:0:0.0.0.0]/x", WEBHOOK_URL_REFUSALS.loopback)
    && refusedAs("https://[::ffff:0:10.0.0.7]/x", WEBHOOK_URL_REFUSALS.privateRange)
    && refusedAs("https://[::ffff:0:169.254.169.254]/x", WEBHOOK_URL_REFUSALS.privateRange));
  check("url-guard: a documentation-range IPv4-translated address [::ffff:0:203.0.113.9] is NOT over-refused",
    validateWebhookUrl("https://[::ffff:0:203.0.113.9]/x", live).valid === true);
  check("url-guard: the trailing-dot FQDN spellings localhost., app.localhost., localhost.. and localhost... are refused as loopback",
    ["https://localhost./x", "https://app.localhost./x", "https://localhost../x", "https://localhost.../x"].every((u) => refusedAs(u, WEBHOOK_URL_REFUSALS.loopback)));
  check("url-guard: the dot strip never loosens a refusal — 127.., 10.. and 172.16.. (domains to the URL parser, refused by the raw prefix rules) stay refused",
    refusedAs("https://127../x", WEBHOOK_URL_REFUSALS.loopback) && refusedAs("https://10../x", WEBHOOK_URL_REFUSALS.privateRange)
    && refusedAs("https://172.16../x", WEBHOOK_URL_REFUSALS.privateRange));
  check("url-guard: a trailing-dot public FQDN (hook.example.com.) stays valid",
    validateWebhookUrl("https://hook.example.com./x", live).valid === true);
  check("url-guard: the mapped unspecified address [::ffff:0.0.0.0] is refused as loopback (every decoded octet counts, not only the first)",
    refusedAs("https://[::ffff:0.0.0.0]/x", WEBHOOK_URL_REFUSALS.loopback));
  check("url-guard: decodeIPv4InIPv6 reads both 16-bit groups base 16 into all four octets, for the mapped, compatible and translated shapes, and leaves other IPv6 alone",
    decodeIPv4InIPv6("::ffff:cb00:7109") === "203.0.113.9" && decodeIPv4InIPv6("::ffff:0:a") === "0.0.0.10"
    && decodeIPv4InIPv6("::ffff:0:a9fe:a9fe") === "169.254.169.254" && decodeIPv4InIPv6("::7f00:1") === "127.0.0.1"
    && decodeIPv4InIPv6("fe80::808:808") === null && decodeIPv4InIPv6("2001:db8::1") === null && decodeIPv4InIPv6("::1") === null);
  check("url-guard: fe80::/10 with every fourth hex digit (fe80-fe8f, fe9c, feac, febc) and a nonzero second group ([fe80:1::1]) is refused as privateRange",
    [...Array.from({ length: 16 }, (_, i) => `[fe8${i.toString(16)}::1]`), "[fe9c::1]", "[feac::1]", "[febc::1]", "[fe80:1::1]", "[febf:ffff::1]"]
      .every((h) => refusedAs(`https://${h}/x`, WEBHOOK_URL_REFUSALS.privateRange)));
  check("url-guard: the 172.16/12 interior (every second octet 172.16-172.31) is refused as privateRange",
    Array.from({ length: 16 }, (_, i) => `172.${16 + i}.0.1`).every((h) => refusedAs(`https://${h}/x`, WEBHOOK_URL_REFUSALS.privateRange)));
  check("url-guard: each private range's network and last address (10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16) is refused as privateRange",
    ["10.0.0.0", "10.255.255.255", "172.16.0.0", "172.31.255.255", "192.168.0.0", "192.168.255.255", "100.64.0.0", "100.127.255.255", "169.254.0.0", "169.254.255.255"]
      .every((h) => refusedAs(`https://${h}/x`, WEBHOOK_URL_REFUSALS.privateRange)));
  check("url-guard: a DNS name that merely starts with a private prefix and no dot (100.64example.com, 10example.com, 172.16example.com, 192.168example.com, 169.254example.com, 127example.com), and 100.10/100.11 outside RFC6598, are NOT over-refused",
    ["100.64example.com", "10example.com", "172.16example.com", "192.168example.com", "169.254example.com", "127example.com", "100.10.0.1", "100.11.0.1"]
      .every((h) => validateWebhookUrl(`https://${h}/x`, live).valid === true));
}
{
  check("bounded-text: a non-string yields the empty string, not a throw or the value",
    boundedText(undefined as unknown as string) === "" && boundedText(42 as unknown as string) === "");
  check("bounded-text: text at or under the limit is returned untouched",
    boundedText("abc", 3) === "abc" && boundedText("", 3) === "");
  check("bounded-text: text over the limit is cut and the cut is STATED with the full length",
    boundedText("abcdef", 3) === "abc… [truncated, 6 characters total]");
}
{
  check("redirect: a missing, null or empty Location reads as 'no Location header', never echoed",
    [undefined, null, ""].every((l) => redirectRefusal(302, l).includes("no Location header")));
  check("redirect: an unparseable Location is reported as unparseable and not echoed verbatim",
    redirectRefusal(302, "http://[bad").includes("an unparseable Location header") && !redirectRefusal(302, "http://[bad").includes("[bad"));
  check("redirect: a parseable Location names only its host, not its path",
    (() => { const r = redirectRefusal(307, "https://evil.example/secret/path?q=1"); return r.includes('Location host "evil.example"') && !r.includes("secret"); })());
  check("redirect: isRedirectStatus is true on 300, 301, 307, 308 and 399 (both bounds inclusive)",
    [300, 301, 307, 308, 399].every((n) => isRedirectStatus(n) === true));
  check("redirect: isRedirectStatus is false on 0, 200, 299 and 400",
    [0, 200, 299, 400].every((n) => isRedirectStatus(n) === false));
  check("redirect: isRedirectStatus is true on EVERY status 300-399, so no single one (304 included) is carved out",
    Array.from({ length: 100 }, (_, i) => 300 + i).every((n) => isRedirectStatus(n) === true));
  check("redirect: isRedirectStatus is false on NaN (a non-number is never read as a redirect)",
    isRedirectStatus(Number.NaN) === false);
  check("redirect: isRedirectRefusal is true for a reason redirectRefusal minted",
    isRedirectRefusal(redirectRefusal(302, "https://evil.example/x")) === true);
  check("redirect: isRedirectRefusal is false for undefined, another reason, the prefix appearing mid-string, a lowercase or space-led spelling, the bare word REDIRECT and a near-miss differing only in the prefix's last character",
    isRedirectRefusal(undefined) === false && isRedirectRefusal("HTTP 500") === false
    && isRedirectRefusal(`x ${redirectRefusal(302, null)}`) === false
    && isRedirectRefusal(REDIRECT_REFUSED.toLowerCase()) === false && isRedirectRefusal(` ${redirectRefusal(302, null)}`) === false
    && isRedirectRefusal("REDIRECT") === false && isRedirectRefusal(`${REDIRECT_REFUSED.slice(0, -1)}X`) === false);
  check("redirect: isRedirectRefusal is false for a second spelling (REDIRECT_REFUSAL:), a first-character near-miss (XEDIRECT_REFUSED:) and a wrapped reason (Webhook failed: REDIRECT_REFUSED…)",
    isRedirectRefusal("REDIRECT_REFUSAL: x") === false && isRedirectRefusal(`X${REDIRECT_REFUSED.slice(1)}: x`) === false
    && isRedirectRefusal(`Webhook failed: ${redirectRefusal(302, null)}`) === false);
}

// ---- The vendor-value readers, driven directly (wave 8, 2026-10-09) -----------------
// vendor-values.ts is what the servicenow/bmc-helix/ivanti/manageengine/sentinel adapters read a
// token, lifetime or instant through. Each throw is pinned by the DETAIL it names (which also
// pins shapeOf's branches), so a guard flipped off cannot hide behind a later guard's throw.
{
  const detailOf = (fn: () => unknown): string => {
    try { fn(); return "RETURNED"; }
    catch (err) { return err instanceof VendorFieldInvalid ? `${err.field}|${err.detail}` : "OTHER"; }
  };
  check("vendor-values: a non-string token is refused naming 'absent' for undefined",
    detailOf(() => asNonEmptyString(undefined, "access_token")) === "access_token|expected a string, received absent");
  check("vendor-values: …'null' for null", detailOf(() => asNonEmptyString(null, "access_token")).endsWith("received null"));
  check("vendor-values: …'an array of N' for an array", detailOf(() => asNonEmptyString([1, 2], "f")).endsWith("received an array of 2"));
  check("vendor-values: …'a number' for a number (never echoing it)", detailOf(() => asNonEmptyString(7, "f")).endsWith("received a number"));
  check("vendor-values: whitespace-only is empty and refused", detailOf(() => asNonEmptyString("   ", "f")).includes("only whitespace"));
  check("vendor-values: a real token is returned untouched", asNonEmptyString("tok-1", "f") === "tok-1");
  check("vendor-values: a non-numeric lifetime is refused as not-a-finite-number, naming its shape",
    detailOf(() => asPositiveNumber("abc", "expires_in")).includes("expected a finite number, received a 3-character string")
    && detailOf(() => asPositiveNumber("", "expires_in")).includes("received an empty string")
    && detailOf(() => asPositiveNumber(NaN, "expires_in")).includes("expected a finite number")
    && detailOf(() => asPositiveNumber(Infinity, "expires_in")).includes("expected a finite number"));
  check("vendor-values: zero and negative lifetimes are refused as non-positive (finite, so past the first guard)",
    detailOf(() => asPositiveNumber(0, "expires_in")).includes("expected a positive number, received 0")
    && detailOf(() => asPositiveNumber(-5, "expires_in")).includes("expected a positive number, received -5"));
  check("vendor-values: 3600 and the decimal string \"3600\" are both accepted", asPositiveNumber(3600, "f") === 3600 && asPositiveNumber("3600", "f") === 3600);
  check("vendor-values: a non-instant type is refused naming its shape",
    detailOf(() => asVendorInstant(undefined, "created")).includes("expected an instant, received absent")
    && detailOf(() => asVendorInstant({}, "created")).includes("expected an instant, received a object"));
  check("vendor-values: an unparseable instant string is refused as unparseable",
    detailOf(() => asVendorInstant("not a date", "created")).includes("unparseable") && detailOf(() => asVendorInstant(NaN, "created")).includes("unparseable"));
  check("vendor-values: an ISO instant and an epoch number both normalise to ISO-8601",
    asVendorInstant("2026-01-01T00:00:00Z", "f") === "2026-01-01T00:00:00.000Z" && asVendorInstant(0, "f") === "1970-01-01T00:00:00.000Z");
}

// ── DECISION RECORD -> SPLUNK HEC (#257, fixture only) ───────────────────────
// The event time comes from the DECISION (`createdAt`), never a wall clock: the same decision gives a
// byte-identical HEC body twice and HEC `time` is createdAt in epoch seconds. A missing or garbled `createdAt`,
// or an outcome outside the four, is refused and nothing is recorded. The fixture record says delivered:false.
{
  const decision: Decision = {
    id: "dec-0001", tenantId: "t-1", identityId: "id-1", deviceId: "dev-1", workflowId: "wf-1", outcome: "step_up",
    policyId: "pol-1", policyVersionId: "polv-3", policyVersion: 3, matchedRules: [], reasonCodes: ["DEVICE_NONCOMPLIANT", "STALE_NETWORK_STATE"],
    signalIds: [], evidenceSnapshotId: "snap-1", requestContext: {}, latencyMs: 4, createdAt: "2026-09-02T10:20:30.000Z",
    reviewStatus: "not_required", reviewable: false, explanation: "x",
  };
  const HEC_CFG = { index: "main", source: "signalgrid", sourcetype: "signalgrid:decision" };
  const resolved = resolveSiemEmitter({}, undefined);
  const hecOf = (d: unknown) => {
    const ev = decisionRecordToSiemEvent(d as Decision);
    return ev.ok ? splunkHecEvent(ev.event, HEC_CFG) : ev;
  };
  const record = (d: unknown) => {
    const hec = hecOf(d);
    if (!hec.ok || resolved.mode !== "fixture") return null;
    return resolved.emitter.record(hec.payload);
  };
  const ok1 = hecOf(decision), ok2 = hecOf({ ...decision });
  check("decision-record/splunk: the same decision gives a byte-identical HEC body twice",
    ok1.ok && ok2.ok && JSON.stringify(ok1.payload) === JSON.stringify(ok2.payload));
  check("decision-record/splunk: HEC `time` equals createdAt in epoch seconds",
    ok1.ok && ok1.payload.time === Math.floor(Date.parse(decision.createdAt) / 1000) && ok1.payload.time === 1788344430);
  const ev1 = decisionRecordToSiemEvent(decision);
  check("decision-record/splunk: type, severity, timestamp and correlationId come from the decision",
    ev1.ok && ev1.event.type === "signalgrid.decision" && ev1.event.severity === "medium" && ev1.event.timestamp === decision.createdAt && ev1.event.correlationId === "dec-0001");
  check("decision-record/splunk: customFields carry outcome, reason codes, policy id/version/version id, snapshot id, workflow id",
    ev1.ok && JSON.stringify(ev1.event.customFields) === JSON.stringify({
      outcome: "step_up", reasonCodes: ["DEVICE_NONCOMPLIANT", "STALE_NETWORK_STATE"], policyId: "pol-1", policyVersion: 3,
      policyVersionId: "polv-3", evidenceSnapshotId: "snap-1", workflowId: "wf-1" }));
  check("decision-record/splunk: severity is set by outcome (allow info, step_up medium, restrict high, deny critical)",
    (["allow", "step_up", "restrict", "deny"] as const).map((o) => { const e = decisionRecordToSiemEvent({ ...decision, outcome: o }); return e.ok ? e.event.severity : "refused"; }).join() === "info,medium,high,critical");
  const rec = record(decision);
  check("decision-record/splunk: recorded through resolveSiemEmitter in fixture mode, and the record says delivered:false",
    resolved.mode === "fixture" && rec !== null && rec.delivered === false && rec.mode === "fixture" && resolved.emitter.entries().length === 1);
  const before = resolved.mode === "fixture" ? resolved.emitter.entries().length : -1;
  const planted: Array<[string, unknown]> = [
    ["missing createdAt", { ...decision, createdAt: undefined }],
    ["empty createdAt", { ...decision, createdAt: "" }],
    ["garbled createdAt", { ...decision, createdAt: "yesterday-ish" }],
    ["offset-less createdAt", { ...decision, createdAt: "2026-09-02T10:20:30" }],
    ["numeric createdAt", { ...decision, createdAt: 1788344430 }],
    ["unknown outcome", { ...decision, outcome: "permit" }],
    ["missing outcome", { ...decision, outcome: undefined }],
    ["missing decision id", { ...decision, id: "" }],
    ["reason codes not an array", { ...decision, reasonCodes: "DEVICE_NONCOMPLIANT" }],
    ["null decision", null],
  ];
  for (const [name, d] of planted) {
    check(`decision-record/splunk: ${name} is REFUSED and nothing is recorded`, hecOf(d).ok === false && record(d) === null);
  }
  check("decision-record/splunk: none of the planted refusals added a fixture record", resolved.mode === "fixture" && resolved.emitter.entries().length === before);
  check("decision-record/splunk: splunkHecEvent has NO wall-clock fallback — no timestamp, or an unparseable one, is refused",
    splunkHecEvent({ type: "t", severity: "info" }, HEC_CFG).ok === false && splunkHecEvent({ type: "t", severity: "info", timestamp: "nope" }, HEC_CFG).ok === false &&
    splunkHecEvent({ type: "t", severity: "info", timestamp: "2026-09-02T00:00:00Z" }, HEC_CFG).ok === true);

  // The adapter's own send path uses the same function: live boundary open, no timestamp -> refused, fetch never called.
  const realFetch = globalThis.fetch;
  const sT = process.env.SIGNALGRID_TIER, sL = process.env.SIGNALGRID_LIVE_INTEGRATIONS;
  process.env.SIGNALGRID_TIER = "beta"; process.env.SIGNALGRID_LIVE_INTEGRATIONS = "true";
  let fetched = 0; let body = "";
  globalThis.fetch = ((_i: unknown, init?: { body?: string }) => { fetched += 1; body = String(init?.body ?? ""); return Promise.resolve(new Response(JSON.stringify({ code: 0, text: "Success" }), { status: 200 })); }) as unknown as typeof globalThis.fetch;
  try {
    const sp = new SplunkAdapterUnderTest({ hecUrl: "https://collector.invalid", hecToken: "tok-abc" });
    const noTs = await sp.sendEvent({ type: "t", severity: "info" } as never);
    check("siem/splunk: an event with no timestamp is REFUSED by the adapter (no wall-clock time invented) and nothing is sent",
      noTs.status === "failed" && fetched === 0 && typeof (noTs as { reason?: string }).reason === "string" && ((noTs as { reason?: string }).reason ?? "").length > 0);
    const sent = await sp.sendEvent({ type: "t", severity: "info", timestamp: "2026-09-02T10:20:30.000Z" } as never);
    check("siem/splunk: NON-VACUITY — the same adapter sends a timestamped event, with `time` = its epoch seconds",
      sent.status === "sent" && fetched === 1 && (JSON.parse(body) as { time: number }).time === 1788344430);
  } finally {
    globalThis.fetch = realFetch;
    if (sT === undefined) delete process.env.SIGNALGRID_TIER; else process.env.SIGNALGRID_TIER = sT;
    if (sL === undefined) delete process.env.SIGNALGRID_LIVE_INTEGRATIONS; else process.env.SIGNALGRID_LIVE_INTEGRATIONS = sL;
  }
}

// ── DECISION RECORD -> SERVICENOW INCIDENT BODY (#258, fixture only) ─────────
// allow -> no ticket; step_up / restrict / deny -> a ticket request whose ServiceNow body carries the decision id
// as correlation_id and lists reason codes, policy id/version, evidence snapshot id and decision time. A malformed
// decision is refused and nothing is recorded. Deterministic; the fixture record says delivered:false.
{
  const decision: Decision = {
    id: "dec-0002", tenantId: "t-1", identityId: "id-1", deviceId: "dev-1", workflowId: "wf-1", outcome: "restrict",
    policyId: "pol-1", policyVersionId: "polv-3", policyVersion: 3, matchedRules: [], reasonCodes: ["DEVICE_NONCOMPLIANT", "STALE_NETWORK_STATE"],
    signalIds: [], evidenceSnapshotId: "snap-2", requestContext: {}, latencyMs: 4, createdAt: "2026-09-02T10:20:30.000Z",
    reviewStatus: "not_required", reviewable: false, explanation: "x",
  };
  const itsm = resolveItsmEmitter({}, undefined);
  const tick = (d: unknown) => decisionRecordToTicketRequest(d as Decision);
  const body = (d: unknown) => { const r = tick(d); return r.ok && r.request ? serviceNowIncidentBody(r.request) : null; };
  const allow = tick({ ...decision, outcome: "allow" });
  check("decision-record/servicenow: allow -> no ticket (ok, request null)", allow.ok && allow.request === null);
  for (const o of ["step_up", "restrict", "deny"] as const) {
    const b = body({ ...decision, outcome: o });
    const text = String(b?.description ?? "");
    check(`decision-record/servicenow: ${o} -> a body whose correlation_id is the decision id and whose text lists the reason codes, policy, snapshot and decision time`,
      b !== null && b.correlation_id === "dec-0002" && ["DEVICE_NONCOMPLIANT", "STALE_NETWORK_STATE", "pol-1", "3", "polv-3", "snap-2", "2026-09-02T10:20:30.000Z"].every((t) => text.includes(t)));
  }
  const r1 = tick(decision);
  check("decision-record/servicenow: rawEvent carries the same fields",
    r1.ok && r1.request !== null && JSON.stringify(r1.request.rawEvent) === JSON.stringify({
      decisionId: "dec-0002", outcome: "restrict", reasonCodes: ["DEVICE_NONCOMPLIANT", "STALE_NETWORK_STATE"], policyId: "pol-1", policyVersion: 3,
      policyVersionId: "polv-3", evidenceSnapshotId: "snap-2", workflowId: "wf-1", deviceId: "dev-1", createdAt: "2026-09-02T10:20:30.000Z" }));
  check("decision-record/servicenow: severity by outcome (step_up medium, restrict high, deny critical)",
    (["step_up", "restrict", "deny"] as const).map((o) => { const r = tick({ ...decision, outcome: o }); return r.ok && r.request ? r.request.severity : "refused"; }).join() === "medium,high,critical");
  check("decision-record/servicenow: deterministic — the same decision gives a byte-identical body",
    JSON.stringify(body(decision)) === JSON.stringify(body({ ...decision })) && body(decision) !== null);
  // serviceNowIncidentBody is the adapter's own builder, unchanged for existing callers (literal pinned from the base tree).
  check("servicenow: serviceNowIncidentBody output is UNCHANGED for an existing caller's request",
    JSON.stringify(serviceNowIncidentBody({ title: "T", description: "D", severity: "high", category: "policy_violation", source: "signalgrid", correlationId: "c-1", userEmail: "a@b.example", deviceId: "dev-9" })) ===
    '{"short_description":"T","description":"D\\n\\nUser Email: a@b.example\\nDevice ID: dev-9","impact":2,"urgency":2,"category":"Software","subcategory":"Policy","source":"signalgrid","correlation_id":"c-1","cmdb_ci":"dev-9"}');
  const rec = (() => { const b = body(decision); return b && itsm.mode === "fixture" ? itsm.emitter.record(b) : null; })();
  check("decision-record/servicenow: captured through resolveItsmEmitter in fixture mode, and the record says delivered:false",
    itsm.mode === "fixture" && rec !== null && rec.delivered === false && rec.mode === "fixture" && itsm.emitter.entries().length === 1);
  const before = itsm.mode === "fixture" ? itsm.emitter.entries().length : -1;
  const planted: Array<[string, unknown]> = [
    ["step_up with empty reason codes", { ...decision, outcome: "step_up", reasonCodes: [] }],
    ["deny with reason codes not an array", { ...decision, outcome: "deny", reasonCodes: "X" }],
    ["restrict with a blank reason code", { ...decision, reasonCodes: ["A", ""] }],
    ["garbled createdAt", { ...decision, createdAt: "soon" }],
    ["missing createdAt", { ...decision, createdAt: undefined }],
    ["offset-less createdAt", { ...decision, createdAt: "2026-09-02T10:20:30" }],
    ["unknown outcome", { ...decision, outcome: "permit" }],
    ["missing decision id", { ...decision, id: "" }],
    ["missing evidence snapshot id", { ...decision, evidenceSnapshotId: "" }],
    ["null decision", null],
  ];
  for (const [name, d] of planted) {
    check(`decision-record/servicenow: ${name} is REFUSED and nothing is recorded`, tick(d).ok === false && body(d) === null);
  }
  check("decision-record/servicenow: allow with empty reason codes is still no ticket, not a refusal (allow needs no reasons)",
    (() => { const r = tick({ ...decision, outcome: "allow", reasonCodes: [] }); return r.ok && r.request === null; })());
  check("decision-record/servicenow: no planted refusal added a fixture record", itsm.mode === "fixture" && itsm.emitter.entries().length === before);
}

// Determinism: two identical resolutions produce identical fixture logs.
const r1 = resolveItsmEmitter({}, undefined);
const r2 = resolveItsmEmitter({}, undefined);
if (r1.mode === "fixture" && r2.mode === "fixture") {
  r1.emitter.record({ x: 1 });
  r2.emitter.record({ x: 1 });
  check("emitters are deterministic: identical inputs yield identical fixture logs",
    JSON.stringify(r1.emitter.entries()) === JSON.stringify(r2.emitter.entries()));
} else {
  check("emitters are deterministic: identical inputs yield identical fixture logs", false);
}

const gateClausesPerFamily = Math.min(...FAMILIES.map((f) => clausesExercised.get(f.name)?.size ?? 0));
check(`every family's checks flipped every gate clause (${GATE_CLAUSES.join(", ")}) — the published per-family figure is the weakest family's`,
  gateClausesPerFamily === GATE_CLAUSES.length);

const total = passed + failures.length;
console.log(`figures=families=${FAMILIES.length},gateClausesPerFamily=${gateClausesPerFamily},fixtureRecordsNeverDelivered=1`);
console.log(`summary=${failures.length === 0 ? "pass" : "fail"} (${passed}/${total})`);
if (failures.length > 0) { console.error("Failed checks:"); for (const f of failures) console.error(`  - ${f}`); process.exitCode = 1; }
