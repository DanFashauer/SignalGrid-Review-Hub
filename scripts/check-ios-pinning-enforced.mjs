#!/usr/bin/env node
// check-ios-pinning-enforced.mjs — a configured iOS certificate pin must be ENFORCED (#153, #49).
//
//   node scripts/check-ios-pinning-enforced.mjs              the gate
//   node scripts/check-ios-pinning-enforced.mjs --self-test  prove it can fail
//
// WHY. Until #152, BackendService read CERT_PINNING_ENABLED / CERT_HASHES, used the list only to
// switch off the URL cache, and no URLSession challenge delegate existed anywhere under native/ios:
// an operator who configured a pin got an unpinned connection and no sign of it. This fails when
// any Swift file reads either variable while no file implements
// `urlSession(_:didReceive:completionHandler:)`, so the "configured but never enforced" state
// cannot come back silently. It checks presence, not correctness; CertificatePinningTests and the
// simulator run in the #152 MR carry correctness.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const IOS = resolve(repo, "native/ios");
// Same floor as the sibling iOS gates: a scan of almost nothing has drifted, not shrunk.
const FILE_FLOOR = 40;
const READS = /"CERT_HASHES"|"CERT_PINNING_ENABLED"/;
// The delegate method, across line breaks: func urlSession(_ x: URLSession, didReceive y: URLAuthenticationChallenge, completionHandler
const DELEGATE = /func\s+urlSession\s*\(\s*_\s+\w+\s*:\s*URLSession\s*,\s*didReceive\s+\w+\s*:\s*URLAuthenticationChallenge\s*,\s*completionHandler/;

function swiftFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "build" && e.name !== ".build" && e.name !== "DerivedData") out.push(...swiftFiles(p));
    } else if (e.name.endsWith(".swift")) out.push(p);
  }
  return out;
}

// Comment lines are dropped first: a variable named in a comment is not a read, and a delegate
// quoted in a comment is not an implementation.
const code = (text) => text.split("\n").filter((l) => !l.trimStart().startsWith("//")).join("\n");

// sources: [{ name, text }] -> { readers: [name], delegates: [name] }
function judge(sources) {
  const readers = [], delegates = [];
  for (const { name, text } of sources) {
    const c = code(text);
    if (READS.test(c)) readers.push(name);
    if (DELEGATE.test(c)) delegates.push(name);
  }
  return { readers, delegates, ok: readers.length === 0 || delegates.length > 0 };
}

if (process.argv.includes("--self-test")) {
  const reader = { name: "BackendService.swift", text: 'let on = env["CERT_PINNING_ENABLED"] == "true"' };
  const delegate = {
    name: "Delegate.swift",
    text: "func urlSession(_ session: URLSession,\n                didReceive challenge: URLAuthenticationChallenge,\n                completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {}",
  };
  const commented = { name: "Note.swift", text: "// func urlSession(_ s: URLSession, didReceive c: URLAuthenticationChallenge, completionHandler" };
  const cases = [
    ["reads with no delegate fails", !judge([reader]).ok],
    ["reads with a multi-line delegate passes", judge([reader, delegate]).ok],
    ["a delegate only in a comment does not count", !judge([reader, commented]).ok],
    ["no reads passes", judge([{ name: "X.swift", text: "let x = 1" }]).ok],
    ["a read only in a comment is not a read", judge([{ name: "Y.swift", text: '// "CERT_HASHES" is read elsewhere' }]).ok],
  ];
  const files = swiftFiles(IOS);
  cases.push([`live scope has at least ${FILE_FLOOR} .swift files (${files.length})`, files.length >= FILE_FLOOR]);
  for (const [what, pass] of cases) console.log(`${pass ? "ok  " : "FAIL"} ${what}`);
  const ok = cases.every(([, pass]) => pass);
  console.log(ok ? `PASS  self-test (${cases.length} cases)` : "FAIL  self-test");
  process.exit(ok ? 0 : 1);
}

const files = swiftFiles(IOS);
if (files.length < FILE_FLOOR) {
  console.error(`x only ${files.length} .swift file(s) under native/ios (floor ${FILE_FLOOR}); the scan has drifted.`);
  process.exit(1);
}
const { readers, delegates, ok } = judge(files.map((f) => ({ name: relative(repo, f), text: readFileSync(f, "utf8") })));
if (!ok) {
  console.error("x iOS certificate pinning is configured but never enforced.");
  for (const r of readers) console.error(`    reads CERT_PINNING_ENABLED / CERT_HASHES: ${r}`);
  console.error("  No file under native/ios implements urlSession(_:didReceive:completionHandler:), so a configured");
  console.error("  pin is never checked and the connection is unpinned. See #49 / #152.");
  process.exit(1);
}
console.log(`OK iOS pinning enforced - ${readers.length} file(s) read the pin settings; challenge delegate in ${delegates.join(", ") || "(no reads)"} (checked ${files.length} .swift files).`);
