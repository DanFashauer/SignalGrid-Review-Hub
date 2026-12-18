// #206 (slice 2 of #51): refresh the GitLab raised-hands issue from `raised-hands.mjs --markdown`.
// Dry-run unless --apply. Transport and token are injectable; the defaults are forge.mjs's.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GITLAB, fetchTransport, readGitLabToken } from "./lib/forge.mjs";
import { isMainModule } from "./lib/is-main.mjs";
import { planRaisedHandsRefresh } from "./lib/raised-hands-gitlab.mjs";

const defaultMarkdown = () => execFileSync(process.execPath, [fileURLToPath(new URL("./raised-hands.mjs", import.meta.url)), "--markdown"], { encoding: "utf8", maxBuffer: 1 << 24 });

export async function run({ argv = [], readMarkdown = defaultMarkdown, transport = fetchTransport, token = () => readGitLabToken(), out = console.log } = {}) {
  try {
    const markdown = readMarkdown();
    const call = async (method, path, body, expect) => {
      const url = `${GITLAB.api}${path}`;
      // Only the gitlab.com project API; the token never leaves the header.
      if (!url.startsWith("https://gitlab.com/api/v4/projects/89699548/")) throw new Error("refusing a URL outside the gitlab.com project");
      const res = await transport({ method, url, headers: { "PRIVATE-TOKEN": token(), Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
      if (!expect.includes(res?.status)) throw new Error(`${method} ${path} returned HTTP ${res?.status}`);
      return JSON.parse(res.text);
    };
    const apply = argv.includes("--apply");
    // Reading the current issues is itself a call, so a dry-run (zero calls) plans against none unless applying.
    const issues = apply ? await call("GET", "/issues?labels=raised-hands&state=opened&per_page=100", undefined, [200]) : [];
    const plan = planRaisedHandsRefresh({ markdown, issues });
    if (!apply) {
      out(`dry-run (pass --apply to change GitLab); no issues were read, so the plan assumes none is open`);
      out(JSON.stringify({ action: plan.action, iid: plan.iid, commentOn: plan.commentOn }, null, 2));
      return 0;
    }
    let iid = plan.iid;
    if (plan.action === "update") await call("PUT", `/issues/${iid}`, { description: plan.body }, [200]);
    else iid = (await call("POST", "/issues", { title: "Raised hands", description: plan.body, labels: "raised-hands" }, [201])).iid;
    for (const id of plan.commentOn) await call("POST", `/issues/${iid}/notes`, { body: `New raised hand: ${id}` }, [201]);
    out(`${plan.action} issue #${iid}; commented on ${plan.commentOn.length} new hand(s)`);
    return 0;
  } catch (e) {
    out(`raised-hands-gitlab FAILED: ${String(e?.message ?? e).split(/\n/)[0]}`);
    return 1;
  }
}

if (isMainModule(process.argv[1], import.meta.url)) process.exit(await run({ argv: process.argv.slice(2) }));
