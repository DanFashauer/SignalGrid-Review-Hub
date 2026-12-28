// Read-only GitHub observations for the existing Raised Hands report.
const PUBLIC_PROJECTS = [
  {
    id: "review-hub", label: "Review Hub", slug: "DanFashauer/SignalGrid-Review-Hub",
    branch: "SignalGrid_Alpha", workflow: "review-hub-ci.yml", prs: false,
  },
  { id: "mcp", label: "SignalGrid MCP", slug: "DanFashauer/signalgrid-mcp", branch: "main", workflow: "ci.yml", prs: true },
  { id: "fleet", label: "Fleet fork", slug: "DanFashauer/fleet", branch: "main", prs: true },
  { id: "portfolio", label: "Portfolio", slug: "DanFashauer/DanFashauer.github.io", branch: "main", prs: true },
];

const API_BASE = "https://api.github.com";
const GITHUB_BASE = "https://github.com";
const PAGE_SIZE = 20;
const DETAIL_LIMIT = 5;
const FETCH_MS = 5_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const HOUR_MS = 60 * 60 * 1_000;
const STALE_RUN_H = 2;
const STALE_PR_H = 48;

const PENDING = new Set(["queued", "in_progress", "requested", "waiting", "pending"]);
const CONCLUSIONS = new Set([
  "success", "failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale",
  "skipped", "neutral",
]);
const isDecisive = (conclusion) => !["cancelled", "skipped", "neutral"].includes(conclusion);
const validId = (value) => Number.isSafeInteger(value) && value > 0;
const validSha = (value) => typeof value === "string" && /^[0-9a-f]{40}$/.test(value);

function parseAt(value, now) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) && time <= now ? time : null;
}

const hoursOld = (at, now) => Math.floor((now - at) / HOUR_MS);
const normalizeStatus = (value) => value.replaceAll("_", " ");

async function readJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Missing GitHub response body");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let value = "";
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      bytes += chunk.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) throw new Error("Oversized GitHub response");
      value += decoder.decode(chunk, { stream: true });
    }
    return JSON.parse(value + decoder.decode());
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function githubGet(project, endpoint, query, { fetchImpl, env }) {
  const url = new URL(`${API_BASE}/repos/${project.slug}/${endpoint}`);
  if (query) url.search = new URLSearchParams({ ...query, per_page: String(PAGE_SIZE) }).toString();
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "signalgrid-company-operations" };
  // GitHub Actions supplies GITHUB_REPOSITORY. Its repo-scoped token stays on
  // that repository, and sibling reads use the public API without credentials.
  if (env.GITHUB_REPOSITORY?.toLowerCase() === project.slug.toLowerCase()
    && (!env.GITHUB_SERVER_URL || env.GITHUB_SERVER_URL === GITHUB_BASE)
    && env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;
  }
  const response = await fetchImpl(url, {
    method: "GET", redirect: "error", headers, signal: AbortSignal.timeout(FETCH_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("GitHub request unavailable");
  }
  return { data: await readJson(response), next: /\brel\s*=\s*"?next\b/i.test(response.headers.get("link") ?? "") };
}

async function tryRead(project, endpoint, query, rows, options) {
  try {
    const { data, next } = await githubGet(project, endpoint, query, options);
    const items = rows(data);
    if (!Array.isArray(items)) return null;
    return { items: items.slice(0, PAGE_SIZE), more: next || items.length >= PAGE_SIZE };
  } catch {
    // Provider errors and response text do not belong in a public issue.
    return null;
  }
}

async function readBranchHead(project, options) {
  try {
    const { data } = await githubGet(project, `git/ref/heads/${project.branch}`, null, options);
    return data?.ref === `refs/heads/${project.branch}` && data.object?.type === "commit" && validSha(data.object.sha)
      ? data.object.sha : null;
  } catch {
    return null;
  }
}

async function readPublicProject(project, { fetchImpl = fetch, env = process.env } = {}) {
  const [head, ci, prs] = await Promise.all([
    project.workflow ? readBranchHead(project, { fetchImpl, env }) : null,
    project.workflow
      ? tryRead(project, `actions/workflows/${project.workflow}/runs`,
        { branch: project.branch, event: "push" }, (data) => data?.workflow_runs, { fetchImpl, env })
      : null,
    project.prs
      ? tryRead(project, "pulls", { base: project.branch, state: "open", sort: "updated", direction: "asc" },
        (data) => data, { fetchImpl, env })
      : null,
  ]);
  return { head, ci, prs };
}

function listRuns(items, now) {
  return items.flatMap((run) => {
    const at = parseAt(run?.created_at, now);
    if (at === null || !validId(run?.id) || !validSha(run.head_sha)) return [];
    if (PENDING.has(run.status) && run.conclusion == null) return [{ id: run.id, at, status: run.status }];
    if (run.status !== "completed" || !CONCLUSIONS.has(run.conclusion)) return [];
    return [{ id: run.id, at, status: run.status, conclusion: run.conclusion, sha: run.head_sha }];
  }).sort((a, b) => b.at - a.at || b.id - a.id);
}

function showCi(project, page, head, now, line) {
  const key = `company:ci:${project.id}`;
  if (!Array.isArray(page?.items)) {
    line(`${project.label} CI evidence unavailable.`, `${key}:evidence`, "SRE");
    return;
  }
  const items = page.items.slice(0, PAGE_SIZE);
  const runs = listRuns(items, now);
  const incomplete = runs.length !== items.length || items.length !== page.items.length;
  const decisive = runs.filter((run) => run.status === "completed" && isDecisive(run.conclusion));
  const exact = validSha(head) && decisive.find((run) => run.sha === head);
  const observed = exact || decisive[0];
  if (incomplete) {
    line(`${project.label} CI evidence partial. Some run records could not be classified.`, `${key}:evidence`, "SRE");
  }
  if (observed) {
    const url = `${GITHUB_BASE}/${project.slug}/actions/runs/${observed.id}`;
    const result = `[${normalizeStatus(observed.conclusion)}](${url}), created ${new Date(observed.at).toISOString().slice(0, 10)}`;
    if (exact) {
      const alert = exact.conclusion === "success" ? undefined : `${key}:failing`;
      const description = incomplete ? "classifiable CI" : "latest decisive CI";
      line(`${project.label} ${description} for current head \`${head.slice(0, 8)}\` was ${result}.`, alert, "SRE");
    } else {
      const reason = validSha(head) ? `no decisive CI found for current head \`${head.slice(0, 8)}\`` : "current branch head unavailable";
      line(`${project.label} historical CI was ${result}. Current CI remains unverified: ${reason}.`, `${key}:evidence`, "SRE");
    }
  } else {
    const scope = page.more ? `in the latest ${PAGE_SIZE} runs` : "for the selected branch";
    line(`${project.label} CI has no decisive completion ${scope}.`, `${key}:evidence`, "SRE");
  }
  const pending = runs.filter((run) => run.status !== "completed");
  const stale = pending.filter((run) => now - run.at > STALE_RUN_H * HOUR_MS);
  if (stale.length) {
    const oldest = stale.at(-1);
    const url = `${GITHUB_BASE}/${project.slug}/actions/runs/${oldest.id}`;
    line(`${project.label} CI has ${stale.length} observed pending run(s) older than ${STALE_RUN_H}h. Oldest [${normalizeStatus(oldest.status)}](${url}) at ${hoursOld(oldest.at, now)}h from creation.`,
      `${key}:stalled`, "SRE");
  } else if (pending.length) {
    line(`${project.label} CI has ${pending.length} pending run(s) in the observed window.`);
  }
  if (page.more) line(`${project.label} CI observations cover the latest ${PAGE_SIZE} runs. Older pending runs may be outside this window.`);
}

function showPrs(project, page, now, line) {
  const key = `company:pr:${project.id}`;
  if (!Array.isArray(page?.items)) {
    line(`${project.label} PR queue evidence unavailable.`, `${key}:evidence`, "Program manager");
    return;
  }
  const items = page.items.slice(0, PAGE_SIZE);
  const prs = items.flatMap((pr) => {
    const at = parseAt(pr?.updated_at, now);
    return at !== null && validId(pr?.number) && typeof pr.draft === "boolean"
      ? [{ at, number: pr.number, draft: pr.draft }] : [];
  });
  if (prs.length !== items.length || page.more || items.length !== page.items.length) {
    line(`${project.label} PR queue evidence partial. Observed ${prs.length} classifiable PR(s) in a page of up to ${PAGE_SIZE}.`,
      `${key}:evidence`, "Program manager");
  }
  const stale = prs.filter((pr) => !pr.draft && now - pr.at > STALE_PR_H * HOUR_MS)
    .sort((a, b) => a.at - b.at || a.number - b.number);
  const details = stale.slice(0, DETAIL_LIMIT);
  for (const pr of details) {
    const url = `${GITHUB_BASE}/${project.slug}/pull/${pr.number}`;
    line(`${project.label} [PR #${pr.number}](${url}) has had no update for ${hoursOld(pr.at, now)}h.`,
      `${key}:${pr.number}`, "Program manager");
  }
  if (stale.length > details.length) line(`${project.label} has ${stale.length - details.length} more stale PR(s) in the observed page.`);
  if (!stale.length && prs.length === items.length && !page.more && items.length === page.items.length) {
    line(`${project.label} PR queue has no non-draft PRs without an update for more than ${STALE_PR_H}h.`);
  }
}

/**
 * Report from the fixed public list. For offline fixtures, readRepo(project)
 * returns { head, ci, prs }. A missing head shows historical CI only.
 * Each page is null (unavailable/not applicable) or { items, more }.
 * Values that reach markdown are fixed text, validated counts, or generated links.
 */
export async function collectCompanyOperations({ readRepo = readPublicProject, now = Date.now() } = {}) {
  const results = await Promise.allSettled(PUBLIC_PROJECTS.map((project) => Promise.resolve().then(() => readRepo(project))));
  const lines = ["## Public operations across repositories", ""];
  const ids = new Set();
  const line = (message, id, owner) => {
    if (!id || ids.has(id)) {
      lines.push(`- ${message}`);
      return;
    }
    ids.add(id);
    lines.push(`- ${message} Owner: ${owner}. \`${id}\``);
  };
  for (const [index, project] of PUBLIC_PROJECTS.entries()) {
    const result = results[index].status === "fulfilled" ? results[index].value : null;
    if (project.workflow) showCi(project, result?.ci, result?.head, now, line);
    if (project.prs) showPrs(project, result?.prs, now, line);
  }
  return { markdown: lines.join("\n"), ids: [...ids] };
}

export async function selfTestCompanyOperations() {
  const { default: assert } = await import("node:assert/strict");
  const now = Date.parse("2026-12-20T18:00:00Z");
  const unsafe = "PRIVATE-looking [remote text](https://unsafe.invalid)";
  const head = "a".repeat(40);
  const page = (items, more = false) => ({ items, more });
  const run = (id, created_at, status, conclusion = null) => ({
    id, created_at, status, conclusion, head_sha: head, name: unsafe,
  });
  const pr = (number, updated_at, draft = false) => ({ number, updated_at, draft, body: unsafe, html_url: unsafe });
  const data = {
    "review-hub": { head, ci: page([
      run(43, "2026-12-20T16:00:00Z", "queued"),
      run(42, "2026-12-20T15:59:00Z", "in_progress"),
      run(41, "2026-12-20T15:00:00Z", "completed", "cancelled"),
      run(40, "2026-12-20T14:00:00Z", "completed", "failure"),
    ], true), prs: page([pr(1, "2026-12-10T09:00:00Z")]) },
    mcp: { head, ci: page([]), prs: page([
      pr(10, "2026-12-18T17:59:00Z"),
      pr(11, "2026-12-18T18:00:00Z"),
      pr(12, "2026-12-10T09:00:00Z", true),
    ]) },
    fleet: { prs: page([pr(99, "invalid date")], true) },
  };
  const readRepo = (project) => {
    if (!data[project.id]) throw new Error(unsafe);
    return data[project.id];
  };
  const result = await collectCompanyOperations({ readRepo, now });
  assert.deepEqual(result, await collectCompanyOperations({ readRepo, now }));
  assert.deepEqual(result.ids, [
    "company:ci:review-hub:failing", "company:ci:review-hub:stalled",
    "company:ci:mcp:evidence", "company:pr:mcp:10",
    "company:pr:fleet:evidence", "company:pr:portfolio:evidence",
  ]);
  assert.match(result.markdown, /failure\]\(https:\/\/github\.com\/DanFashauer\/SignalGrid-Review-Hub\/actions\/runs\/40\)/);
  assert.match(result.markdown, /1 observed pending run\(s\) older than 2h/);
  assert.match(result.markdown, /PR #10/);
  assert.doesNotMatch(result.markdown, /PR #(?:1|11|12)\b|PRIVATE-looking|unsafe\.invalid/);

  const ci = page([run(15, "2026-10-30T16:00:00Z", "completed", "success")]);
  const old = await collectCompanyOperations({
    readRepo: () => ({ head: "b".repeat(40), ci, prs: page([]) }), now,
  });
  assert.match(old.markdown, /SignalGrid MCP historical CI was \[success\]/);
  assert.ok(old.ids.includes("company:ci:mcp:evidence"));
  const unverified = await collectCompanyOperations({ readRepo: () => ({ ci, prs: page([]) }), now });
  assert.match(unverified.markdown, /current branch head unavailable/);
  const exact = await collectCompanyOperations({ readRepo: () => ({ head, ci, prs: page([]) }), now });
  assert.match(exact.markdown, /SignalGrid MCP latest decisive CI for current head.*was \[success\]/);
  assert.equal(exact.ids.length, 0);
  const partial = (current) => collectCompanyOperations({
    readRepo: () => ({ head: current, ci: page([...ci.items, { id: "malformed" }]), prs: page([]) }), now,
  });
  const historicalPartial = await partial("b".repeat(40));
  assert.match(historicalPartial.markdown, /SignalGrid MCP CI evidence partial/);
  assert.match(historicalPartial.markdown, /SignalGrid MCP historical CI was \[success\]/);
  assert.equal(historicalPartial.ids.filter((id) => id === "company:ci:mcp:evidence").length, 1);
  const exactPartial = await partial(head);
  assert.match(exactPartial.markdown, /SignalGrid MCP classifiable CI for current head.*was \[success\]/);
  assert.doesNotMatch(exactPartial.markdown, /latest decisive CI/);

  const requests = [];
  const env = { GITHUB_REPOSITORY: PUBLIC_PROJECTS[0].slug, GITHUB_TOKEN: "fixture-private-token" };
  const fetchImpl = (url, options) => {
    requests.push({ url, options });
    const path = url.pathname;
    const data = path.includes("/actions/") ? { workflow_runs: [] } : path.includes("/git/ref/")
      ? { ref: `refs/heads/${path.split("/").at(-1)}`, object: { type: "commit", sha: head } } : [];
    return Promise.resolve(new Response(JSON.stringify(data)));
  };
  for (const project of PUBLIC_PROJECTS) await readPublicProject(project, { env, fetchImpl });
  assert.equal(requests.length, 7);
  for (const { url, options } of requests) {
    assert.equal(url.origin, API_BASE);
    if (url.pathname.includes("/git/ref/")) assert.equal(url.search, "");
    else assert.equal(url.searchParams.get("per_page"), String(PAGE_SIZE));
    assert.equal(options.method, "GET");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    assert.equal(options.headers.Authorization,
      url.pathname.startsWith(`/repos/${PUBLIC_PROJECTS[0].slug}/`) ? "Bearer fixture-private-token" : undefined);
  }
}
