// CodeQL #284 (js/request-forgery on scripts/lib/forge.mjs): the default transport sends the GitLab token, and its
// URL is built from file data. It must refuse, before any network I/O, every URL whose origin is not exactly the
// GitLab API origin; a look-alike host, a userinfo prefix, another scheme or another port is not that origin.
import assert from "node:assert/strict";
import test from "node:test";
import { ForgeError, GITLAB, fetchTransport } from "../../../lib/forge.mjs";

async function withRecordedFetch(fn) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response("[]", { status: 200 }); };
  try { await fn(seen); } finally { globalThis.fetch = real; }
}

const REFUSED = [
  "https://gitlab.com.evil.example/api/v4/projects/89699548/merge_requests",
  "https://evil.example/https://gitlab.com/api/v4/projects/89699548",
  "https://evil.example/?u=gitlab.com",
  "https://gitlab.com@evil.example/api/v4/projects/89699548",
  // Built at runtime: a literal user:password URL to a real host trips the publication boundary (credential_in_url).
  `https://${["user", "pw"].join(":")}@gitlab.com/api/v4/projects/89699548`,
  "http://gitlab.com/api/v4/projects/89699548",
  "https://gitlab.com:8443/api/v4/projects/89699548",
  "https://api.gitlab.com/api/v4/projects/89699548",
  "not a url",
];

test("the default forge transport refuses every non-allow-listed origin before any request", async () => {
  await withRecordedFetch(async (seen) => {
    for (const url of REFUSED) {
      await assert.rejects(fetchTransport({ method: "GET", url, headers: { "PRIVATE-TOKEN": "synthetic-test-token-0000000000" } }),
        (e) => e instanceof ForgeError && e.code === "host_refused", url);
    }
    assert.deepEqual(seen, [], "no refused URL reached fetch");
  });
});

test("the default forge transport still reaches the GitLab project API", async () => {
  await withRecordedFetch(async (seen) => {
    const url = `${GITLAB.api}/merge_requests?state=opened`;
    const res = await fetchTransport({ method: "GET", url, headers: {} });
    assert.equal(res.status, 200);
    assert.deepEqual(seen, [url]);
  });
});
