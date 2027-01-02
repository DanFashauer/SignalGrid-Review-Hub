#!/usr/bin/env node
// Get mainline from GitHub, or from the copy on GitLab when GitHub does not answer.
//
//   node scripts/mainline-source.mjs fetch   mainline into refs/signalgrid/mainline
//   node scripts/mainline-source.mjs check   are the two copies the same?
//   node scripts/mainline-source.mjs copy    bring the GitLab copy up to GitHub
//
// Add --json for one JSON line. It uses the git sign-in of the machine and reads no key.
// Exit: 0 done or equal · 1 different, or not copied · 2 nothing usable, unknown or bad use.
// When git itself fails, its reason goes to stderr.
// `fetch` also exits 0 on the backup copy, and says so in words: read `current` in JSON.
import { isMainModule } from "./lib/is-main.mjs";
import { checkCopies, copyToStandby, fetchMainline, LOCAL_REF } from "./lib/mainline-source.mjs";

export function main(argv, { cwd = process.cwd(), print = console.log, ...sources } = {}) {
  const json = argv.includes("--json");
  const [command, ...rest] = argv.filter((a) => a !== "--json");
  const show = (result, line) => print(json ? JSON.stringify(result) : line);
  if (rest.length > 0 || !["fetch", "check", "copy"].includes(command)) {
    print("Usage: node scripts/mainline-source.mjs fetch|check|copy [--json]");
    return 2;
  }
  if (command === "fetch") {
    const r = fetchMainline({ cwd, ...sources });
    show(r, r.usable ? `${r.current ? "CURRENT" : "BACKUP"} ${r.head} from ${r.source}, in ${LOCAL_REF}. ${r.reason}` : `NO MAINLINE. ${r.reason}`);
    return r.usable ? 0 : 2;
  }
  if (command === "check") {
    const r = checkCopies({ cwd, ...sources });
    show(r, `${r.state.toUpperCase()}: primary ${r.primary ?? "unreadable"}, standby ${r.standby ?? "unreadable"}`);
    return { equal: 0, different: 1, unknown: 2 }[r.state];
  }
  const r = copyToStandby({ cwd, ...sources });
  show(r, `${r.copied ? "COPIED" : "NOT COPIED"}. ${r.reason}`);
  return r.copied ? 0 : 1;
}

if (isMainModule(process.argv[1], import.meta.url)) process.exitCode = main(process.argv.slice(2));
