// CodeQL #284 (js/incomplete-url-substring-sanitization on scripts/mac/migrate-forge-state.mjs): a readback is
// counted as naming GitHub only when a URL in it has the host github.com exactly. The text "github.com" inside a
// longer host, a query string, a path or plain prose is not that host.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planStateDir } from "../../migrate-forge-state.mjs";

const READBACKS = {
  "a-github": { web_url: "https://github.com/DanFashauer/SignalGrid-Review-Hub/pull/1" },
  "b-github-scp": { remote: "git@github.com:DanFashauer/SignalGrid-Review-Hub.git" },
  "c-lookalike-host": { web_url: "https://github.com.evil.example/DanFashauer/SignalGrid-Review-Hub/pull/1" },
  "d-query": { web_url: "https://gitlab.com/DanFashauer/signalgrid-review-hub/-/merge_requests/1?from=github.com" },
  "e-path": { web_url: "https://evil.example/github.com/DanFashauer/SignalGrid-Review-Hub" },
  "f-prose": { note: "formerly mirrored on github.com" },
  "g-subdomain": { web_url: "https://notgithub.com/x" },
};

test("planStateDir counts only readbacks with a github.com URL host, never a substring match", () => {
  const dir = mkdtempSync(join(tmpdir(), "sg-migrate-hosts-"));
  try {
    for (const [name, body] of Object.entries(READBACKS)) {
      const at = join(dir, "brain-publications", "attempts", name);
      mkdirSync(at, { recursive: true });
      writeFileSync(join(at, "readback.json"), JSON.stringify(body));
    }
    const plan = planStateDir(dir, {});
    const note = plan.notes.find((n) => n.startsWith("LEAVE | brain-publications"));
    assert.ok(note, plan.notes.join("\n"));
    assert.match(note, /: 7 attempt dir\(s\), 2 readback\(s\) naming github\.com;/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
