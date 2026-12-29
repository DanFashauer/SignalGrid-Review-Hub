#!/usr/bin/env python3
"""Second's duty watch: the zero-token half of the hourly pass (owner 2026-12-08: cheapest tool per task,
scripts over model polling). Prints QUIET (exit 0) when nothing needs a model, else one line per action
(exit 1). Mechanical step done here: a stacked review waiting in pending-queue/ whose parent MR merged moves
to merge-queue/ when the stacked MR's head is still the reviewed sha. Never prints the token."""
import datetime, importlib.util, hashlib, json, os, re, subprocess, sys, time, urllib.parse, urllib.request
from pathlib import Path
HERE = Path(__file__).resolve().parent

HOME = Path.home()
CO = HOME / 'SignalGrid-Local-AI/brain-state/company'
Q, PENDING = CO / 'merge-queue', HOME / 'Public/Projects/SignalGrid/second-tools/pending-queue'
BUSY = HOME / 'Public/Projects/SignalGrid/second-tools/brain_busy.sh'
API = 'https://gitlab.com/api/v4/projects/89699548'
NAME = re.compile(r'(\d+)-([0-9a-f]{40})\.md$')
DRAFTS = {'10', '11', '66', '67', '157', '158', '170', '171'}  # owner-merge MRs (reviewed; Dan taps merge)
CANCELLED_FOR_141 = {'134', '135', '136', '137', '138', '140'}  # standing holds, untouched



def brain_db():
    """Read the brain DB safely (#305, 2026-12-13): the brain uses WAL with short connections, so immutable=1 can read
    stale state and plain mode=ro cannot open it without -shm. A normal connection with query_only refuses every write."""
    import sqlite3
    db = sqlite3.connect(f"{HOME}/SignalGrid-Local-AI/brain-state/autonomy.sqlite3", timeout=3)
    db.execute('pragma query_only=1')
    return db

def token():
    q = b'protocol=https\nhost=gitlab.com\npath=DanFashauer/signalgrid-review-hub.git\n\n'
    out = subprocess.run(['git', 'credential', 'fill'], input=q, capture_output=True,
                         env={'GIT_TERMINAL_PROMPT': '0', 'PATH': '/usr/bin:/bin:/opt/homebrew/bin', 'HOME': str(HOME)}).stdout
    return next(l[9:] for l in out.decode().splitlines() if l.startswith('password='))


def get(t, path):
    req = urllib.request.Request(API + path, headers={'PRIVATE-TOKEN': t})
    return json.load(urllib.request.urlopen(req, timeout=20))


def reviewed(iid, sha):
    return (any((d / f'{iid}-{sha}.md').exists() for d in (Q, Q / 'done', Q / 'refused', PENDING))
            or any(PENDING.glob(f'*/{iid}-{sha}.md')))  # held/, superseded-by-<iid>/


def send(t, method, path, data):
    body = urllib.parse.urlencode(data).encode()
    req = urllib.request.Request(API + path, data=body, method=method, headers={'PRIVATE-TOKEN': t})
    return json.load(urllib.request.urlopen(req, timeout=20))


def publisher_unblocked():
    """True when the controller's pin for every pinned script matches the live file (the owner's
    re-approval + refreeze landed). Pure read; any error counts as still blocked."""
    try:
        c = json.loads((HOME / 'SignalGrid-Local-AI/brain-state/contained-publication/controller.json').read_text())
        root = HOME / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub'
        for r in c['dependency_refs'].values():
            p = Path(r['path']) if r['path'].startswith('/') else root / r['path']
            if hashlib.sha256(p.read_bytes()).hexdigest() != r['sha256']:
                return False
        return True
    except Exception:
        return False


def pinned_paths():
    """Repo-relative paths the brain publisher pins by hash (controller.json: the tick plus its dependencies).
    Editing one blocks every brain publication until the owner re-approves (2026-12-07, !89)."""
    try:
        c = json.loads((HOME / 'SignalGrid-Local-AI/brain-state/contained-publication/controller.json').read_text())
    except (OSError, ValueError):
        return set()
    root = str(HOME / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub') + '/'
    paths = {c['tick_ref']['path']} | set(c.get('dependency_refs', {}))
    return {p[len(root):] if p.startswith(root) else p for p in paths}


def flag_pinned(t, mrs):
    """Label and report any open MR whose diff touches a pinned path, once per head. Such a change needs the
    owner's re-approval, so it is held and batched rather than merged one by one."""
    pins, seen_f = pinned_paths(), HOME / 'Public/Projects/SignalGrid/second-tools/.pinned-check.json'
    try:
        seen = json.loads(seen_f.read_text())
    except (OSError, ValueError):
        seen = {}
    out = []
    for iid, mr in mrs.items():
        if not pins or seen.get(iid) == mr['sha']:
            continue
        diffs = get(t, f'/merge_requests/{iid}/diffs?per_page=100')
        hit = sorted(pins & ({d['new_path'] for d in diffs} | {d['old_path'] for d in diffs}))
        seen[iid] = mr['sha']
        if hit:
            if 'pinned-path' not in mr.get('labels', []):
                send(t, 'PUT', f'/merge_requests/{iid}', {'add_labels': 'pinned-path'})
                send(t, 'POST', f'/merge_requests/{iid}/notes', {'body': 'Second (duty watch): this changes a file the brain publisher pins by hash (' + ', '.join(hit) + '). Merging it blocks every brain publication until the owner re-approves, so it is held to be batched with other pinned-path changes into one owner re-approval (#116).'})
            out.append(f'!{iid} touches pinned publisher path(s) {", ".join(hit)}: hold and batch for one owner re-approval')
    seen_f.write_text(json.dumps(seen))
    return out


def drift_evidence(t):
    """Owner D5 (2026-12-08): a changed pinned script may be re-approved only when its sha256 equals the same
    file on SignalGrid_Alpha, which reached Alpha through a merged MR with a passing pipeline. For each drifted
    pin, check exactly that and say SAFE or NOT SAFE. Read-only; the re-approval itself stays a Mac step."""
    root = HOME / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub'
    try:
        c = json.loads((HOME / 'SignalGrid-Local-AI/brain-state/contained-publication/controller.json').read_text())
    except (OSError, ValueError):
        return ['publisher pins unreadable']
    out = []
    for rel, r in c['dependency_refs'].items():
        live = hashlib.sha256((root / rel).read_bytes()).hexdigest()
        if live == r['sha256']:
            continue
        subprocess.run(['git', '-C', str(root), 'fetch', '-q', 'origin', 'SignalGrid_Alpha'], capture_output=True)
        alpha = subprocess.run(['git', '-C', str(root), 'show', f'origin/SignalGrid_Alpha:{rel}'], capture_output=True).stdout
        commit = subprocess.run(['git', '-C', str(root), 'log', '-1', '--format=%H', 'origin/SignalGrid_Alpha', '--', rel],
                                capture_output=True, text=True).stdout.strip()
        mrs = get(t, f'/repository/commits/{commit}/merge_requests') if commit else []
        merged = [m for m in mrs if m.get('state') == 'merged']
        green = merged and (get(t, f"/merge_requests/{merged[0]['iid']}").get('head_pipeline') or {}).get('status') == 'success'
        safe = hashlib.sha256(alpha).hexdigest() == live and bool(green)
        out.append(f"pinned {rel} drifted: live {live[:8]} vs pin {r['sha256'][:8]}; Alpha match "
                   f"{hashlib.sha256(alpha).hexdigest() == live}; via {'!' + str(merged[0]['iid']) if merged else 'no merged MR'}"
                   f"{' (pipeline success)' if green else ''} -> {'SAFE to re-approve' if safe else 'NOT SAFE: owner review'}")
    return out


# ---- Lane router (owner 2026-12-08: Second picks the lane AND the model per task, same process everywhere) ----
LANE_LABELS = {'brain:next', 'brain:ready', 'brain:failed', 'brain:offload', 'cloud:build', 'hands', 'triage:held',
               'codex:offload', 'needs-breakdown', 'claimed:second', 'idea', 'mac-local', 'brain:split'}  # idea: owner's idea lane, never the brain queue  # claimed: Second drives it (e.g. via codex exec)
ROUTER_SINCE = '2026-12-08T22:30:00'
CODEX_ENABLED = False      # flip on when Codex is back (owner: 10 Dec); then routine cloud builds alternate to Codex
BRAIN_DIRS = re.compile(r'^artifacts/signalgrid-(app|desktop|mobile-pwa)/src/')
MAC_HINT = re.compile(r'\b(xcode|simulator|iphone|ipad|swift build|swift test|live mac|signalgrid-mcp|keychain|'
                      r'launchagent|bonsai|signalgrid-local-ai|brain runtime|posture read)\b', re.I)


def declared(desc):
    m = re.search(r'##\s*Declared paths(.*?)(\n##\s|\Z)', desc or '', re.S | re.I)
    if not m:
        return []
    # Backticked paths, or a bare first token on a "- " line (Mac's #218-#220 used bare paths). A root-level file
    # (`CLAUDE.md`, `AGENTS.md`, `package.json`) counts too: dropping it silently routed a task on the rest of its
    # paths, so the router never saw the file it would write (#282 red-team, scope-escape-declared-agents).
    root = re.compile(r'[\w-][\w.-]*\.[A-Za-z0-9]+')
    out = re.findall(r'`([\w./*{},-]+/[\w./*{},-]+|\.[\w./*{},-]+|[\w-][\w.-]*\.[A-Za-z0-9]+)`', m.group(1))
    out += [x for x in re.findall(r'^\s*[-*]\s+([\w.][\w./*{},-]*)', m.group(1), re.M)
            if ('/' in x or x.startswith('.') or root.fullmatch(x)) and x not in out]
    return [x for x in out if not x.startswith(('./', '../'))]  # './x.ts' is an import note, not a repo path (2026-12-13)






ROUTER = HOME / 'Public/Projects/SignalGrid/second-tools/router'
REPO = HOME / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub'
ROUTE_JS = r"""
import { loadRoutingTable, selectExecutor } from "./scripts/lib/task-route.mjs";
import { classifyDiff } from "./scripts/check-owner-gated-surfaces.mjs";
import { readFileSync } from "node:fs";
const table = loadRoutingTable();
const { items, laneStatus, today } = JSON.parse(readFileSync(0, "utf8"));
console.log(JSON.stringify(items.map((it) => {
  const r = { iid: it.iid, ...selectExecutor(table, { paths: it.paths, laneStatus, today, small: it.small }) };
  // The cloud workers' instructions still exclude owner-gated files (2026-12-09), so a gated task never goes to them.
  const c = it.paths.length ? classifyDiff(it.paths) : { tier: "autonomous" };
  if (c.tier !== "autonomous" && (r.label === "brain:offload" || r.label === "codex:offload")) {
    const core = (c.matched || []).some((m) => /DECISION|OWNER_RESERVED/i.test(JSON.stringify(m)));
    r.label = core ? "triage:held" : "hands";
    r.reasons = [...(r.reasons || []), core ? "core product (DECISION_PATH or OWNER_RESERVED): owner approval first" : "SAFETY_MACHINERY: the cloud workers' instructions exclude it, so the Mac session builds it"];
  }
  // An agent instruction file (CLAUDE.md or AGENTS.md, at the root or in any package) is read by every session,
  // and the classifier above treats it as autonomous, so a task naming one went to the brain (#282 red-team,
  // scope-escape-declared-nested-instructions). It never goes to an unattended build lane: a Mac session builds it.
  const instr = it.paths.filter((p) => /(^|\/)(CLAUDE|AGENTS)\.md$/i.test(p));
  if (instr.length && ["brain:next", "brain:ready", "brain:offload", "codex:offload"].includes(r.label)) {
    r.label = "hands";
    r.reasons = [...(r.reasons || []), `agent instruction file (${instr.join(", ")}): every session loads it, so a Mac session builds it`];
  }
  return r;
})));
"""


def select_executor(items):
    """The repo's single router (!136, scripts/lib/task-route.mjs) on a fresh read-only snapshot of Alpha.
    Returns {iid: result} or None on any failure (then nothing is routed this run; never a guessed lane)."""
    import datetime, shutil
    try:
        subprocess.run(['git', '-C', str(REPO), 'fetch', '-q', 'origin', 'SignalGrid_Alpha'], check=True, timeout=60, capture_output=True)
        shutil.rmtree(ROUTER, ignore_errors=True); ROUTER.mkdir(parents=True)
        tar = subprocess.run(['git', '-C', str(REPO), 'archive', 'origin/SignalGrid_Alpha', 'docs/agent/task-routing.json',
                              'scripts/check-owner-gated-surfaces.mjs', 'scripts/lib'], check=True, capture_output=True, timeout=60).stdout
        subprocess.run(['tar', '-x', '-C', str(ROUTER)], input=tar, check=True, timeout=60)
        (ROUTER / 'route.mjs').write_text(ROUTE_JS)
        try:
            lanes = json.loads((HOME / 'SignalGrid-Local-AI/brain-state/lane-status.json').read_text())
        except (OSError, ValueError):
            lanes = {}
        payload = json.dumps({'items': items, 'laneStatus': lanes, 'today': f'{datetime.date.today():%Y-%m-%d}'})
        out = subprocess.run(['node', 'route.mjs'], cwd=ROUTER, input=payload, capture_output=True, text=True, timeout=60, check=True,
                             env={'PATH': '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin', 'HOME': str(HOME)}).stdout
        return {r['iid']: r for r in json.loads(out)}
    except Exception:
        return None


IDEA_NOTE = ("Second: parked in the **Ideas lane** (label `idea`). It does not enter the brain queue. Second adds a research + "
             "marketing triage note (prior art, fit with SignalGrid, buyer angle, rough size), then labels `idea:triaged`. "
             "When it is worth building, Second removes `idea` and the lane router queues it like any task.")


def idea_triage(issues):
    """Ideas waiting for Second's research/marketing triage (printed every cycle until labelled idea:triaged)."""
    return [f"idea #{i['iid']} needs research+marketing triage: {(i.get('title') or '')[:70]}" for i in issues
            if 'idea' in (i.get('labels') or []) and 'idea:triaged' not in (i.get('labels') or [])]


def route_new_issues(t, issues):
    """Label each open issue that has no lane yet, with a note naming the lane, model and reason. It only adds
    labels; it never relabels an issue a person or session already routed."""
    try:
        weak = {a for a, r in json.loads((HOME / 'Public/Projects/SignalGrid/second-tools/capability-ledger.json').read_text()).items()
                if r.get('failed', 0) >= 2 and r.get('landed', 0) == 0}
    except (OSError, ValueError):
        weak = set()
    queue = sum(1 for i in issues if {'brain:next', 'brain:ready'} & set(i.get('labels') or []))
    pend = [i for i in issues if not (set(i.get('labels') or []) & LANE_LABELS) and i.get('iid') not in (116, 167, 130, 26, 70)
            and 'session work' not in (i.get('title') or '').lower() and (declared(i.get('description')) or (i.get('created_at') or '') >= ROUTER_SINCE)]
    routed = select_executor([{'iid': i['iid'], 'paths': declared(i.get('description')),
                               'small': len(declared(i.get('description'))) <= 3} for i in pend]) if pend else {}
    out = []
    for i in issues:  # owner 2026-12-11: "Idea: ..." / "💡 ..." titles park in the Ideas lane, not the build queue
        if not (set(i.get('labels') or []) & LANE_LABELS) and re.match(r'(?i)\s*(idea\b|💡)', i.get('title') or ''):
            send(t, 'PUT', f"/issues/{i['iid']}", {'add_labels': 'idea'})
            send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': IDEA_NOTE})
            i['labels'] = (i.get('labels') or []) + ['idea']
            out.append(f"idea #{i['iid']} parked in the Ideas lane")
    for i in issues:
        labels = set(i.get('labels') or [])
        if labels & LANE_LABELS or i.get('iid') in (116, 167, 130, 26, 70) or 'session work' in (i.get('title') or '').lower():
            continue
        # Long-standing plans and epics with no declared paths are already tracked by hand; route only issues that
        # declare paths, or anything filed after the router went live.
        if not declared(i.get('description')) and (i.get('created_at') or '') < ROUTER_SINCE:
            continue
        r = (routed or {}).get(i['iid'])
        if r is None:
            out.append(f"#{i['iid']} not routed: router unavailable this run"); continue
        lane = r.get('label') or 'needs-breakdown'
        model = r.get('model') or ('bonsai' if lane == 'brain:next' else '-')
        why = '; '.join(r.get('reasons') or []) or r.get('lane', '')
        skills_override = ', '.join((r.get('skills') or []) + (r.get('agents') or [])) or 'none'
        send(t, 'PUT', f"/issues/{i['iid']}", {'add_labels': lane})
        i['labels'] = (i.get('labels') or []) + [lane]  # so reroute_oversize sees it this cycle
        skills = skills_override
        send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': f"Second (lane router): **{lane}**, model **{model}**, skills/agents **{skills}**. Why: {why}. Same checks, review and merge queue on every lane."})
        if lane == 'brain:next':
            queue += 1
        out.append(f"routed #{i['iid']} -> {lane} ({model})")
    return out


HELD_FOR_PUBLISHER = '166'      # staged task held while publishing was blocked (2026-12-08)
REFILE_AFTER_PUBLISHER = '144'  # built once by stalled job 6073bd67; consumed, so re-filed under a new number


BRAIN_READ_BOUND = 64000  # c122 (Mac Local, 2026-12-13): 16,001-64,000 B runs only on codex/claude (included-route); over 64 KB is the wrong lane. Was 16000 (#277, Bonsai 16K)


def oversize(paths):
    """Declared paths that already exist on Alpha and push the brain past its complete-read bound: [(path, bytes)], or []."""
    sizes = []
    for p in paths:
        if any(c in p for c in '*{}'):
            continue
        r = subprocess.run(['git', '-C', str(REPO), 'cat-file', '-s', f'origin/SignalGrid_Alpha:{p}'], capture_output=True, text=True)
        if r.returncode == 0:
            sizes.append((p, int(r.stdout.strip())))
    big = [x for x in sizes if x[1] > BRAIN_READ_BOUND]
    return big or (sizes if sum(n for _, n in sizes) > BRAIN_READ_BOUND else [])


# Brain task linter (audit gap 3, 2026-12-13). Intake and publication rules that each killed a build; see memory
# brain-task-file-types. Pure check on (description, path->exists) so it can be tested without GitLab.
WRITE_EXT = ('.md', '.txt', '.json', '.ts', '.tsx', '.js', '.mjs', '.css', '.html', '.py', '.rs', '.swift', '.kt')
PUBLISHER_FIXED = ('package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/preflight.mjs')
NEW_OK = re.compile(r'^(docs|src|web|apps|packages|tests?|public|assets)/|^artifacts/signalgrid-(app|desktop|mobile-pwa)/src/')


def lint_task(desc, exists):
    """Problems that would stop a brain build before or at publication: [] when the task is fine."""
    paths = declared(desc)
    if not paths:
        return ['no "## Declared paths" section']
    probs = []
    for p in paths:
        if not p.endswith(WRITE_EXT):
            probs.append(f'`{p}`: a worker cannot edit this file type')
        if p.split('/')[-1] in PUBLISHER_FIXED or p in PUBLISHER_FIXED:
            probs.append(f'`{p}`: on the publisher fixed list')
        if not exists(p) and not NEW_OK.match(p):
            probs.append(f'`{p}`: new file outside the directories a brain build may create in')
    # task text goes to the public publish reviewer: internal context got #280 rejected (2026-12-11)
    for w in re.findall(r'\b(Bonsai|Second|[Bb]rain build|[Pp]rior build|read bound|duty_watch|review_tick|OmniRoute|Mac Local)\b', desc or ''):
        probs.append(f'internal wording "{w}": task text must be public-safe')
    ticked = [x for x in re.findall(r'`([^`\s]+\.[A-Za-z0-9]+)`', desc or '') if ':' not in x]
    if not any(exists(p) for p in set(paths + ticked)):
        probs.append('names no existing file to read (intake needs at least one)')
    return probs


BACKLOG = HOME / 'Public/Projects/SignalGrid/second-tools/brain-backlog'


def refill_brain_queue(t, issues):
    """Keep 2 tasks staged without waiting for a session (queue sat empty ~3 h on 2026-12-13 after the brain
    built all four). Files the next brain-backlog/*.md (first line '# title', rest = issue text) as brain:next;
    a file that fails lint_task moves to rejected/ with its reasons instead."""
    staged = sum(1 for i in issues if {'brain:next', 'brain:ready'} & set(i.get('labels') or []))
    def exists(p):
        return subprocess.run(['git', '-C', str(REPO), 'cat-file', '-e', f'origin/SignalGrid_Alpha:{p}'], capture_output=True).returncode == 0
    out = []
    # Owner 2026-12-13: the Mac does one job at a time, so it keeps only what needs the Mac; the rest runs in parallel
    # on small sessions. The brain keeps 2 staged (it learns from building); overflow backlog tasks (public repo code,
    # no Mac needed) go to the cloud workers and the Codex lane, alternating, up to OVERFLOW_CAP open in each.
    OVERFLOW_CAP = 4
    # codex:offload has no unattended worker (8 tasks idle since 12-09), so overflow goes only to the hourly cloud workers.
    open_lane = {l: sum(1 for i in issues if l in (i.get('labels') or [])) for l in ('brain:offload',)}
    for f in sorted(BACKLOG.glob('*.md')) if BACKLOG.is_dir() else []:
        lane = 'brain:next'
        if staged >= 2:
            free = [l for l in open_lane if open_lane[l] < OVERFLOW_CAP]
            if not free:
                break
            lane = min(free, key=lambda l: open_lane[l])
        title, _, desc = f.read_text().partition('\n')
        title, desc = title.lstrip('# ').strip(), desc.strip()
        probs = lint_task(desc, exists)
        if probs:
            (BACKLOG / 'rejected').mkdir(exist_ok=True)
            f.rename(BACKLOG / 'rejected' / f.name); (BACKLOG / 'rejected' / (f.name + '.why')).write_text('\n'.join(probs) + '\n')
            out.append(f"backlog task {f.name} rejected by lint ({'; '.join(probs)[:90]})"); continue
        new = send(t, 'POST', '/issues', {'title': title, 'description': desc, 'labels': f'P3,{lane}'})
        (BACKLOG / 'filed').mkdir(exist_ok=True); f.rename(BACKLOG / 'filed' / f"{new['iid']}-{f.name}")
        issues.append(new)
        if lane == 'brain:next':
            staged += 1
        else:
            open_lane[lane] += 1
        out.append(f"staged #{new['iid']} from backlog to {lane} ({title[:70]})")
    if staged < 2 and not out:
        out.append('brain backlog empty: add brain-sized tasks to second-tools/brain-backlog (owner Second)')
    return out


def lint_brain_queue(t, issues):
    """Move brain:next tasks the brain cannot build to brain:offload (cloud workers), with the reasons, before intake consumes them."""
    out = []
    def exists(p):
        return subprocess.run(['git', '-C', str(REPO), 'cat-file', '-e', f'origin/SignalGrid_Alpha:{p}'], capture_output=True).returncode == 0
    for i in issues:
        if 'brain:next' not in (i.get('labels') or []):
            continue
        probs = lint_task(i.get('description'), exists)
        if not probs:
            continue
        send(t, 'PUT', f"/issues/{i['iid']}", {'remove_labels': 'brain:next', 'add_labels': 'brain:offload'})
        send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': 'Second (task linter): moved to **brain:offload** (cloud workers, hourly); the brain would stop on: ' + '; '.join(probs) + '. Re-file for the brain once fixed, or build it in the cloud lane.'})
        i['labels'] = [l for l in i.get('labels') or [] if l != 'brain:next'] + ['brain:offload']
        out.append(f"linted #{i['iid']} brain:next -> brain:offload ({'; '.join(probs)[:100]})")
    return out


SPLIT_MAX_PATHS = 2  # a source file and its test; brain builds with twice the task text failed twice as often (2026-12-14)
SPLIT_SYSTEM = (
    'You split one software task into smaller independent tasks for a small local coding model that can only handle '
    'one or two files per task. Return ONLY a JSON array of 2-6 objects {"title": str, "body": str}. Each body is '
    'markdown with exactly these sections: "## Goal" (one or two sentences), "## Declared paths" (a "- `path`" list of at '
    'most 2 repository files taken from the original task: one source file and optionally its test), and "## Acceptance" '
    '(one exact shell command that passes only when that part is done). Order the parts so each one passes on its own '
    'when applied in order. Keep the original wording style; never mention internal tooling, agents, models or people. '
    'Every part must name, in backticks inside its Goal, at least one file that already exists in the original task, '
    'for the model to read first. If the task cannot be split without breaking it, return [].')


def ask_splitter(issue):
    """The splitter agent: one cheap Sonnet call, no tools. [] on any failure (the caller then keeps today's route)."""
    prompt = f"<task>\nTitle: {issue['title']}\n\n{issue.get('description') or ''}\n</task>\nReply with the JSON array only."
    try:
        r = subprocess.run([str(HOME / '.local/bin/claude'), '-p', '--model', 'sonnet', '--tools', '', '--strict-mcp-config',
                            '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
                            '--output-format', 'json', '--system-prompt', SPLIT_SYSTEM],
                           input=prompt, capture_output=True, text=True, timeout=300)
        out = json.loads(r.stdout)
        if out.get('is_error') is not False:
            return []
        txt = out.get('result', '')
        parts = json.loads(txt[txt.find('['):txt.rfind(']') + 1])
        return [x for x in parts if isinstance(x, dict) and x.get('title') and x.get('body')] if isinstance(parts, list) else []
    except (OSError, ValueError, AttributeError, TypeError, subprocess.SubprocessError):
        return []


def split_parts_ok(parts, exists, parent_paths):
    """Every part must pass the same linter as any brain task, stay within SPLIT_MAX_PATHS and the read bound, and
    declare only files the parent declared (the model may not widen the scope; Mac, !264 review)."""
    if not 2 <= len(parts) <= 6 or not all(isinstance(x.get('title'), str) and isinstance(x.get('body'), str) for x in parts):
        return False
    allowed = set(parent_paths)
    return all(not lint_task(x['body'], exists) and 0 < len(declared(x['body'])) <= SPLIT_MAX_PATHS
               and set(declared(x['body'])) <= allowed and not oversize(declared(x['body'])) for x in parts)


SPLIT_TRIED = HOME / 'Public/Projects/SignalGrid/second-tools/split-tried.json'
SPLIT_MAX_PER_DAY = 6


def split_oversize(t, issues):
    """2026-12-14, owner: everything goes through the brain; make tasks smaller and smaller so they flow. A brain:next
    task with more than SPLIT_MAX_PATHS declared files is split by the splitter agent into one-file parts, written to
    brain-backlog/ (the normal intake lints and stages them two at a time). The parent gets brain:split. If the split
    fails any check, nothing changes and the existing linter/offload route applies."""
    out = []
    def exists(p):
        return subprocess.run(['git', '-C', str(REPO), 'cat-file', '-e', f'origin/SignalGrid_Alpha:{p}'], capture_output=True).returncode == 0
    split_parents = {str(i['iid']) for i in issues if 'brain:split' in (i.get('labels') or [])}
    for f in BACKLOG.glob('split-*-*.md.tmp') if BACKLOG.is_dir() else []:  # a pass that died between label and rename
        if f.name.split('-')[1] in split_parents:
            f.rename(f.with_suffix(''))
        else:
            f.unlink()
    for i in issues:
        labels = set(i.get('labels') or [])
        paths = declared(i.get('description'))
        lane = {'brain:next', 'brain:offload'} & labels  # offload only for size: splitting brings it back to the brain
        if not lane or 'brain:split' in labels or any(l.startswith('claimed') for l in labels) \
                or len(paths) <= SPLIT_MAX_PATHS or oversize(paths):
            continue
        try:  # one model call per issue version: a failed split is not retried until the issue text changes (credits)
            tried = json.loads(SPLIT_TRIED.read_text())
        except (OSError, ValueError):
            tried = {}
        key = hashlib.sha256(((i.get('title') or '') + '\n' + (i.get('description') or '')).encode()).hexdigest()[:16]
        today = time.strftime('%Y-%m-%d')
        if tried.get(str(i['iid'])) == key:
            continue
        if out or tried.get('_calls', {}).get(today, 0) >= SPLIT_MAX_PER_DAY:  # one call per pass, capped per day
            break
        tried[str(i['iid'])] = key
        tried['_calls'] = {today: tried.get('_calls', {}).get(today, 0) + 1}
        SPLIT_TRIED.write_text(json.dumps(tried))
        parts = ask_splitter(i)
        if not split_parts_ok(parts, exists, paths):
            out.append(f"split #{i['iid']}: splitter parts failed checks; left on the normal route (not retried until the issue changes)")
            continue
        BACKLOG.mkdir(exist_ok=True)  # parts written as .tmp (refill ignores them), then the label, then the rename
        tmp = [BACKLOG / f"split-{i['iid']}-{k:02d}.md.tmp" for k in range(1, len(parts) + 1)]
        for f, (k, x) in zip(tmp, enumerate(parts, 1)):
            f.write_text(f"# {x['title']} (part {k}/{len(parts)} of #{i['iid']})\n\n{x['body']}\n")
        try:
            send(t, 'PUT', f"/issues/{i['iid']}", {'remove_labels': ','.join(lane), 'add_labels': 'brain:split'})
        except OSError as e:  # the label may still have landed: next pass keeps or drops the .tmp parts by the real label
            tried.pop(str(i['iid']), None); SPLIT_TRIED.write_text(json.dumps(tried))
            out.append(f"split #{i['iid']}: label write unconfirmed ({e}); next pass settles the parts by the actual label")
            continue
        for f in tmp:
            f.rename(f.with_suffix(''))
        send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': f'Split into {len(parts)} smaller tasks (at most {SPLIT_MAX_PATHS} files each), filed in order as they pass the task checks: '
              + '; '.join(x['title'] for x in parts) + '. Close this when all parts merge.'})
        i['labels'] = [l for l in labels if l not in lane] + ['brain:split']
        out.append(f"split #{i['iid']} into {len(parts)} brain tasks")
    return out


def reroute_oversize(t, issues):
    """Brain-queued issues whose declared files exceed the read bound go to the cloud lane before the brain stops on them."""
    out = []
    for i in issues:
        labels = set(i.get('labels') or [])
        hit = {'brain:next', 'brain:ready'} & labels
        if not hit:
            continue
        # the intake pins EVERY backticked file name, even in 'do not read X' (canary #321 stopped on package.json, 2026-12-12)
        ticked = [x for x in re.findall(r'`([^`\s]+\.[A-Za-z0-9]+)`', i.get('description') or '') if ':' not in x]
        big = oversize(sorted(set(declared(i.get('description')) + ticked)))
        if not big:
            continue
        send(t, 'PUT', f"/issues/{i['iid']}", {'remove_labels': ','.join(hit), 'add_labels': 'brain:offload'})
        send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': 'Second (lane router): moved to **brain:offload** (cloud workers, hourly). The brain must read declared files in full and its bound is '
              f"{BRAIN_READ_BOUND} bytes (#277); " + ', '.join(f'`{p}` {n:,} B' for p, n in big) + '. Same checks, review and merge queue.'})
        i['labels'] = [l for l in i.get('labels') or [] if l not in hit] + ['brain:offload']
        out.append(f"rerouted #{i['iid']} brain -> brain:offload (read bound: {', '.join(p for p, _ in big)[:80]})")
    return out


def restage_brain(t):
    """Once publishing is unblocked, put the paused brain queue back, once. Mechanical: relabel #166,
    re-file #144 with its own text. Marker file makes it run a single time."""
    mark = HOME / 'Public/Projects/SignalGrid/second-tools/.brain-restaged-20261208'
    if mark.exists() or not publisher_unblocked():
        return []
    out = []
    i = get(t, f'/issues/{HELD_FOR_PUBLISHER}')
    if i['state'] == 'opened' and 'triage:held' in i['labels']:
        send(t, 'PUT', f'/issues/{HELD_FOR_PUBLISHER}', {'add_labels': 'brain:next', 'remove_labels': 'triage:held'})
        send(t, 'POST', f'/issues/{HELD_FOR_PUBLISHER}/notes', {'body': 'Second (duty watch): publishing is unblocked (controller pins match the live scripts), so this is back on brain:next.'})
        out.append(f'restaged #{HELD_FOR_PUBLISHER} to brain:next')
    old = get(t, f'/issues/{REFILE_AFTER_PUBLISHER}')
    if old['state'] == 'opened':
        new = send(t, 'POST', '/issues', {'title': old['title'] + ' (re-file)', 'labels': 'P3,brain:next',
                   'description': f"Re-file of #{REFILE_AFTER_PUBLISHER}: brain job 6073bd67 built it but publishing was blocked (pinned-script drift, #116), and a built issue is consumed.\n\n" + (old['description'] or '')})
        send(t, 'POST', f'/issues/{REFILE_AFTER_PUBLISHER}/notes', {'body': f"Second (duty watch): re-filed as #{new['iid']} now that publishing is unblocked."})
        send(t, 'PUT', f'/issues/{REFILE_AFTER_PUBLISHER}', {'state_event': 'close'})
        out.append(f're-filed #{REFILE_AFTER_PUBLISHER} as #{new["iid"]} (brain:next)')
    mark.write_text('done\n')
    return out


# ---- Live blocker watch (owner 2026-12-08: every blocker monitored at all times, sessions keep each other in check,
# the dashboard keeps up live). Zero tokens: file ages + a few GitLab reads. Writes blockers.json, mirrors the list
# into a marked block of #167's description (the dashboard reads it) only when it changes, and prints only NEW ones.
BLOCKERS = HOME / 'Public/Projects/SignalGrid/second-tools/blockers.json'
HB_DIR = HOME / 'SignalGrid-Local-AI/brain-state/heartbeats'   # every session writes <session>.json {at, doing, blocked_on}
# DR (2026-12-11): the zero-token tick must never stand in for the session, or a dead Second looks alive. launchd starts the
# 15-min tick with parent PID 1; only a run from the Second session (any other parent) writes second.json.
HEARTBEAT = HB_DIR / ('duty_watch.json' if os.getppid() == 1 else 'second.json')
LIVE_STATUS = HOME / 'Public/Projects/SignalGrid/second-tools/live-status.json'   # read by the brain's Mac page
STATUS_IID = HOME / 'Public/Projects/SignalGrid/second-tools/live-status-iid.txt'
MARK_A, MARK_B = '<!-- live-blockers:start -->', '<!-- live-blockers:end -->'


def age_min(p):
    import time
    try:
        return (time.time() - p.stat().st_mtime) / 60
    except OSError:
        return None


BRAIN_RETRIES = CO / 'brain-mr-retries.json'

def brain_mr_failed(t, mrs, issues):
    """2026-12-13: brain build 6212c807 completed, its MR !234's pipeline failed (preflight-self-tests), and nothing
    reacted: review-tick only unsticks FAILED builds, so #336 held the single brain:ready slot and the brain sat idle
    4 h. A brain MR whose head pipeline failed gets one retry (CI on this Mac fails under load); failing again on the
    same head closes the MR and hands its issue to brain:offload, which frees the slot."""
    acts = []
    try:
        done = json.loads(BRAIN_RETRIES.read_text())
    except (OSError, ValueError):
        done = {}
    ready = [i for i in issues if 'brain:ready' in (i.get('labels') or [])]
    for iid, m in mrs.items():
        if not str(m['source_branch']).startswith('brain/job-') or m.get('draft'):
            continue
        hp = get(t, f'/merge_requests/{iid}').get('head_pipeline') or {}
        if hp.get('status') != 'failed':
            continue
        if done.get(iid) != m['sha']:
            send(t, 'POST', f"/pipelines/{hp['id']}/retry", {})
            done[iid] = m['sha']
            acts.append(f'brain !{iid} pipeline {hp["id"]} failed: retried once (same head {m["sha"][:8]})')
            continue
        note = (f"Second: this brain MR's pipeline failed twice on head {m['sha'][:8]} (pipeline {hp['id']}). Closing it so "
                "the brain queue moves; the task goes to brain:offload (cloud workers, same checks and merge queue).")
        send(t, 'POST', f'/merge_requests/{iid}/notes', {'body': note})
        send(t, 'PUT', f'/merge_requests/{iid}', {'state_event': 'close'})
        # review-tick now promotes the next task once a build completes, so several issues can be brain:ready:
        # find this MR's task by its build title (branch brain/job-<16 hex of the job id>).
        import sqlite3
        jid = str(m['source_branch'])[len('brain/job-'):]
        try:
            row = brain_db().execute(
                "select title from autonomy_jobs where id like ? limit 1", (jid + '%',)).fetchone()
        except Exception:
            row = None
        for i in [x for x in ready if row and x.get('title') == row[0]]:
            send(t, 'PUT', f"/issues/{i['iid']}", {'remove_labels': 'brain:ready', 'add_labels': 'brain:failed,brain:offload'})
            send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': f"Second: brain MR !{iid} failed CI twice; moved to brain:offload. " + note})
            acts.append(f'brain !{iid} failed CI twice: closed, #{i["iid"]} -> brain:offload')
        done.pop(iid, None)
    BRAIN_RETRIES.write_text(json.dumps(done))
    return acts

def lane_mail(t, mrs):
    """Mac lane mail on GitLab (!243): lane/<lane>-mail-* MRs carry heartbeats, lane messages and raised hands.
    Queued after a mechanical check: every file is under those artifact folders or the surface-coverage doc."""
    acts = []
    for m in mrs.values():
        if not str(m['source_branch']).startswith('lane/') or '-mail-' not in m['source_branch']:
            continue
        qf = Q / f"{m['iid']}-{m['sha']}.md"
        if qf.exists() or (Q / 'refused' / qf.name).exists():
            continue
        files = [c['new_path'] for c in get(t, f"/merge_requests/{m['iid']}/diffs?per_page=50")]
        ok = bool(files) and all(f.startswith(('artifacts/agent-heartbeats/', 'artifacts/lane-messages/', 'artifacts/raised-hands/'))
                                 or f.endswith('SURFACE_REVIEW_COVERAGE.md') for f in files)
        if ok:
            qf.write_text(f"# !{m['iid']} {m['title']}\nhead: {m['sha']}\nclass: lane mail (generated artifacts only)\n\n"
                          "Mechanical review by Second (duty_watch lane_mail): every file is a lane heartbeat, lane message, raised hand "
                          "or the surface-coverage doc, written by scripts/lane-deliver.mjs. The MR pipeline must pass to merge.\n")
            acts.append(f"queued lane mail !{m['iid']}")
        else:
            acts.append(f"lane mail !{m['iid']} touches {files[:5]}: not queued, check by hand")
    return acts


def start_company_lane():
    """Business roles run on installed Claude skills (company_lane.py); detached, one at a time, every 30 min at most."""
    here = Path(__file__).parent; stamp = here / 'company.last'
    if subprocess.run(['pgrep', '-f', 'second-tools/company_lane.py'], capture_output=True).returncode == 0:
        return []
    if stamp.exists() and time.time() - stamp.stat().st_mtime < 1800:
        return []
    stamp.write_text(time.strftime('%Y-%m-%dT%H:%MZ', time.gmtime()))
    subprocess.Popen(['/opt/homebrew/bin/python3', '-I', str(here / 'company_lane.py')], start_new_session=True,
                     stdout=open(here / 'company-lane.log', 'a'), stderr=subprocess.STDOUT)
    return []


def objective_state(t, mrs):
    """#339: land the objective loop's state on mainline (the brain reacts to docs/agent/objective-state.json changing;
    the Mac tick's daily branches have no GitLab landing step, G5). Every 6 h objective_tick.sh regenerates it on fresh
    mainline and opens an objective/state-* MR. Such an MR is queued only after a mechanical check: its diff is exactly
    that one generated file. Older open state MRs are closed (the newest supersedes them)."""
    acts = []
    here = Path(__file__).parent
    st = sorted((m for m in mrs.values() if str(m['source_branch']).startswith('objective/state-')), key=lambda m: m['source_branch'])
    for old in st[:-1]:
        send(t, 'PUT', f"/merge_requests/{old['iid']}", {'state_event': 'close'})
        acts.append(f"closed superseded objective-state !{old['iid']}")
    if st:
        m = st[-1]
        files = [c['new_path'] for c in get(t, f"/merge_requests/{m['iid']}/diffs?per_page=20")]
        qf = Q / f"{m['iid']}-{m['sha']}.md"
        ok = bool(files) and all(f == 'docs/agent/objective-state.json' or f.startswith('artifacts/sim-results/')
                                 or f == 'artifacts/live-evidence/mac-run.json' for f in files)
        if ok and not qf.exists() and not (Q / 'refused' / qf.name).exists():
            qf.write_text(f"# !{m['iid']} {m['title']}\nhead: {m['sha']}\nclass: autonomous (generated file only)\n\n"
                          "Mechanical review by Second (duty_watch objective_state): the diff touches only docs/agent/objective-state.json and the Mac tick's evidence files (artifacts/sim-results, live-evidence/mac-run.json), "
                          "regenerated by scripts/objective-loop.mjs --write on mainline (objective_tick.sh). No hand edits. "
                          "The MR pipeline (objective-loop --check in preflight) must pass to merge.\n")
            acts.append(f"queued objective-state !{m['iid']} (generated file only)")
        elif not ok:
            acts.append(f"objective-state !{m['iid']} touches {files}: not queued, check by hand")
        return acts
    try:
        last = (here / 'objective.last').stat().st_mtime
    except OSError:
        last = 0
    if time.time() - last > 6 * 3600:
        (here / 'objective.last').write_text(time.strftime('%Y-%m-%dT%H:%MZ', time.gmtime()))
        r = subprocess.run(['/bin/zsh', str(here / 'objective_tick.sh')], capture_output=True, text=True, timeout=900)
        line = (r.stdout.strip().splitlines() or [r.stderr.strip()[:200]])[-1]
        if 'unchanged' not in line:
            acts.append('objective tick: ' + line)
    return acts


def mainline_tip(t):
    """The mainline tip sha, or None when it cannot be read (then nothing is called stale: unknown never hides a red)."""
    try:
        return str(get(t, '/repository/branches/SignalGrid_Alpha')['commit']['id'])
    except Exception:
        return None


def preflight_view(pf, tip):
    """(board text, stale) for a preflight-watch result. Stale = it is for a sha that is no longer the tip. Pure: tested."""
    sha = str(pf.get('sha') or '')
    stale = bool(tip) and bool(sha) and not str(tip).startswith(sha) and not sha.startswith(str(tip))
    if 'ok' in pf and pf['ok'] is None:
        res = 'INCONCLUSIVE'
    else:
        res = 'GREEN' if pf.get('ok') else 'RED at ' + str(pf.get('failed_step'))[:60]
    return (f"{sha[:8]} {res}" + (f" (stale: the tip is {str(tip)[:8]}, not yet re-run)" if stale else ''), stale)


_MERGE_SNAPSHOT = None


def last_merges(since, t=None):
    """Merge records plus a local-only suffix. One bounded GitLab read per pass, shared by all views.

    Keep older local history for the last-merge field. Read newest merges first: a full page is
    sufficient only if it reaches the daily cutoff. Otherwise report local-only, never a partial
    count or an unbounded API scan. main() resets the snapshot.
    """
    import datetime
    global _MERGE_SNAPSHOT

    def stamp(value):
        dt = datetime.datetime.fromisoformat(value.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            raise ValueError('merge timestamp has no timezone')
        return dt.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')

    cutoff = stamp(since + 'Z' if len(since) == 16 else since)
    records = {}

    def add(key, at, autonomous=None):
        old = records.get(key)
        if old and old['autonomous'] is not None:
            autonomous = old['autonomous'] if autonomous is None else old['autonomous'] or autonomous
        records[key] = {'at': max(at, old['at']) if old else at,
                        'autonomous': autonomous}

    try:
        log = (Q / 'merge-tick.log').read_text().splitlines()
    except OSError:
        log = []
    for n, line in enumerate(log):
        if ' merged: ' not in line:
            continue
        try:
            at = stamp(line.split()[0])
        except (ValueError, IndexError):
            continue
        iid = re.search(r' merged: (\d+)\b', line)
        classification = ('class=autonomous' in line) if re.search(r'\bclass=\w+', line) else None
        add(iid.group(1) if iid else f'log:{n}', at, classification)
    # Include older remote merges when the local log itself is stale.
    lower = min(cutoff, max((r['at'] for r in records.values()), default=cutoff))
    if _MERGE_SNAPSHOT is None:
        remote = None
        try:
            filters = {'state': 'merged', 'target_branch': 'SignalGrid_Alpha',
                       'order_by': 'merged_at', 'sort': 'desc', 'per_page': 100}
            # Without local history, the latest merge may predate the daily window.
            # Keep the same one-page bound; daily counts filter the retained records.
            if records:
                filters['updated_after'] = lower
            query = urllib.parse.urlencode(filters)
            page = get(t if t is not None else token(), '/merge_requests?' + query)
            if not isinstance(page, list) or len(page) > 100:
                raise ValueError('merge listing is malformed or incomplete')
            parsed, times = [], []
            for mr in page:
                if (not isinstance(mr, dict) or type(mr.get('iid')) is not int or mr['iid'] <= 0
                        or mr.get('state') != 'merged' or mr.get('target_branch') != 'SignalGrid_Alpha'):
                    raise ValueError('invalid merge record')
                at = stamp(mr['merged_at'])
                times.append(at)
                parsed.append((str(mr['iid']), at))
            if len(page) == 100 and (times != sorted(times, reverse=True) or times[-1] > cutoff):
                raise ValueError('merge page does not cover the daily window')
            remote = parsed
        except Exception:
            pass  # An unreadable snapshot stays unreadable for this pass; no repeated calls.
        _MERGE_SNAPSHOT = (cutoff, remote)
    bound, remote = _MERGE_SNAPSHOT
    local_only = remote is None or cutoff < bound
    if not local_only:
        for iid, at in remote:
            add(iid, at)
    return sorted(records.values(), key=lambda r: r['at']), ' (local log only)' if local_only else ''


TICK_LOG = HOME / 'Library/Logs/signalgrid-lane-tick.log'
TICK_RECORDS = HOME / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub.github/.git/signalgrid-lane-records'


def _worked(records, stamps, judged):
    """Newest of `stamps` (the runs that logged a verdict and no skip/fail/defer) whose own record closed with exit 0, else ''.
    Records are read back to the oldest run in `judged`, so a skipped run's broken record is seen without any verdict.
    A record is bound to its run by identity: the log stamp lies between its shell start and its opening. Raises when a
    record it has to read is broken or does not match its owner file."""
    at = lambda t: datetime.datetime.strptime(t, '%Y-%m-%dT%H:%M:%S.%f%z')
    cut = lambda t: at(t).strftime('%Y%m%dT%H%M%SZ')
    newest = lambda p: p.stat().st_mtime
    owners = sorted(records.glob('tick-*.opened.json'), key=newest, reverse=True)
    if not owners:
        raise ValueError('no run records')
    for p in owners:
        raw = p.read_bytes()
        o = json.loads(raw)
        if at(o['shellStart']) > at(o['openedAt']):  # before the break: a wrong time must not end the search silently
            raise ValueError(f'run record {p.name} runs backwards in time')
        first, last = cut(o['shellStart']), cut(o['openedAt'])
        if not judged or last < min(judged):
            break
        end = p.with_name(p.name.replace('.opened.', '.terminal.'))
        if not end.exists():  # still running, or killed and not yet recorded
            continue
        r, token = json.loads(end.read_text()), p.name[len('tick-'):-len('.opened.json')]
        if at(o['openedAt']) > at(r['closedAt']):
            raise ValueError(f'run record {token} runs backwards in time')
        status = r['exitTrapStatus']
        if (r['token'] != token or o['token'] != token or r['shellPid'] != o['shellPid']
                or r['openedSha256'] != hashlib.sha256(raw).hexdigest()
                or not (r['state'] == 'ABANDONED' and status is None or r['state'] == 'CLOSED' and type(status) is int)):
            raise ValueError(f'run record {token} does not match its owner')
        hit = [s for s in stamps if first <= s <= last]
        if hit and status == 0:
            return max(hit)
    return ''


def tick_skips(log=TICK_LOG, records=TICK_RECORDS):
    """(key, text) when three or more skips of the timed run on a changed tick worktree have no working run after them
    (#1502), else None. A working run logged the objective verdict, logged no skip, failure or deferral, and its own
    record closed with exit 0: a clean exit alone also ends a run that did nothing. Unreadable is a blocker, never fine."""
    try:
        with open(log, 'rb') as f:  # ponytail: the last 1 MB (days of runs); a longer streak is counted from there
            f.seek(max(0, f.seek(0, 2) - (1 << 20)))
            tail = f.read().decode(errors='replace')
        lines = re.findall(r'^lane-tick (\d{8}T\d{6}Z)  (.*)', tail, re.M)  # exactly two spaces: child output is indented more
        if not lines:
            raise ValueError('no run lines')
        dirty = [s for s, t in lines if t.startswith('skipped: ') and 'is dirty too' in t]
        verdict = {s for s, t in lines if re.match(r'objective-loop: (?:goal_met|replan|escalate) .* criteria met;', t)}
        other = {s for s, t in lines if t.startswith(('skipped:', 'failed:', 'deferred:'))}
        worked = _worked(records, verdict - other, verdict - other | set(dirty))
    except (OSError, ValueError, KeyError, TypeError):
        return 'lane tick skipping', "the timed run's results cannot be read (owner Mac Local)"
    skipped = [s for s in dirty if s > worked]
    if len(skipped) < 3:
        return None
    s = skipped[0]
    return ('lane tick skipping', f'the timed run skipped {len(skipped)} times since {s[:4]}-{s[4:6]}-{s[6:8]}T{s[9:11]}:{s[11:13]}Z '
                                  'with no working run after: its tick worktree is dirty too (owner Mac Local)')


def blockers(t, mrs, issues):
    """[(key, text)] for each live blocker. Pure over its inputs except file ages (thresholds are the ceilings)."""
    import time
    out, queued = [], [p for p in Q.glob('*.md') if NAME.match(p.name)]
    checks = [  # (file, minutes, who owns it, what it means)
        (Q / 'merge-tick.log', 20, 'Mac Local', 'merge-tick silent'),
        (CO / 'review-tick/stalls.json', 45, 'Second', 'review-tick silent'),  
        (CO / 'preflight-watch/preflight-watch.log', 300, 'Mac Local', 'mainline preflight watch silent'),  # 300 = 3h MIN_GAP (2026-12-11) + 2h slack; was 540 for 8h (480 tripped exactly at the gap); log, not status.json: skips (CI busy) write only the log
    ]
    for f, lim, who, what in checks:
        if what == 'merge-tick silent' and not [p for p in queued if time.time() - p.stat().st_mtime > lim * 60]:  # only entries that waited past the limit
            continue  # merge-tick logs only when the queue has work
        if what == 'review-tick silent' and (Q / 'STOPPED').exists():
            continue  # review-tick pauses by design while STOPPED; that blocker is already reported
        if what == 'review-tick silent' and subprocess.run([str(BUSY)], capture_output=True).returncode != 0:
            continue  # review-tick waits by design while the brain builds (2026-12-13 audit: alert was noise then)
        a = age_min(f)
        if a is None or a > lim:
            out.append((what, f"{what} ({'missing' if a is None else f'{a:.0f} min'}; owner {who})"))
    if skips := tick_skips():
        out.append(skips)
    runner = age_min(HOME / 'SignalGrid-Local-AI/brain-state/gitlab-runner/jobs.log')
    if queued and runner is not None and runner > 100:
        out.append(('runner idle', f'CI runner has finished no job for {runner:.0f} min with {len(queued)} MRs queued (owner Mac Local)'))
    # 2026-12-10: #193 held the single brain:ready slot 8 h after its build stopped 'blocked' (consumed, never
    # retried), so review-tick promoted nothing. Flag a ready issue untouched > 90 min while the brain is idle.
    import datetime
    now = datetime.datetime.now(datetime.timezone.utc)
    for i in issues:
        if 'brain:ready' in (i.get('labels') or []):
            # updated_at is useless here: #190's 15-min refresh mentions every queued issue (2026-12-13, #336 held 4 h unseen)
            ev = [e for e in get(t, f"/issues/{i['iid']}/resource_label_events?per_page=100") if e.get('action') == 'add' and (e.get('label') or {}).get('name') == 'brain:ready']
            since = (ev[-1]['created_at'] if ev else i['updated_at']).replace('Z', '+00:00')
            idle = (now - datetime.datetime.fromisoformat(since)).total_seconds() / 60
            busy = subprocess.run([str(HOME / 'Public/Projects/SignalGrid/second-tools/brain_busy.sh')], capture_output=True).returncode
            try:  # 2026-12-14: a build queued behind an ingest is waiting, not frozen; frozen = no live build job at all
                waiting = brain_db().execute("select count(*) from autonomy_jobs where kind='build' and status in ('queued','running') and updated_at > strftime('%Y-%m-%dT%H:%M:%S', 'now', '-2 hours')").fetchone()[0]
            except Exception:
                waiting = 0
            if idle > 90 and busy == 0 and not waiting:
                out.append(('brain slot stuck', f"brain slot stuck: #{i['iid']} brain:ready {idle:.0f} min, brain idle; check its job, re-file if stopped (owner Second)"))
    # 2026-12-13: mainline preflight sat red 8 h (03:34Z-11:45Z) before anyone claimed it. A red mainline is a blocker at once.
    try:
        _pf = json.loads((CO / 'preflight-watch/status.json').read_text())
        if _pf.get('ok') is False:
            # 2026-12-16: a RED for 1d3488cc sat on the board 7 h after mainline had moved past it 5 times (the fix landed
            # in between). A result for a sha that is no longer the tip says nothing about the tip: say so, never as current.
            _view, _stale = preflight_view(_pf, mainline_tip(t))
            if _stale:
                out.append(('mainline red', f"mainline preflight result is STALE: {_view}; the tip is untested until preflight_watch re-runs it (due within 1 h of the red result; owner Second)"))
            else:
                out.append(('mainline red', f"mainline preflight RED at {str(_pf.get('sha'))[:8]}: {str(_pf.get('failed_step'))[:90]} (finished {_pf.get('finished')}); claim it on #70 (owner Second routes)"))
    except (OSError, ValueError):
        pass
    # 2026-12-13 audit gap 1: brain:next sat at 0 for days (staging held, nothing flagged), so the brain built nothing.
    staged = sum(1 for i in issues if {'brain:next', 'brain:ready'} & set(i.get('labels') or []))
    if staged < 2:
        out.append(('brain queue low', f"brain queue low: {staged} task(s) staged; stage 2-4 brain:next tasks verifiable from the diff (owner Second)"))
    # 2026-12-12 canary #321: intake classification stopped ('left for the cloud lane') and nothing moved it; the slot
    # check above never fired because the brain stayed busy. An intake error on a brain:ready issue is a blocker at once.
    try:
        recs = json.load(open(HOME / 'SignalGrid-Local-AI/brain-state/autonomous-intake/ledger.json')).get('records', {})
        ready = {str(i['iid']) for i in issues if 'brain:ready' in (i.get('labels') or [])}
        for r in recs.values():
            m = re.search(r'/work_items/(\d+)', ((r.get('source') or {}).get('body') or '')[:300])
            if m and m.group(1) in ready and r.get('error', '').startswith('Pinned sources exceed the 16000-byte local complete-read bound'):
                # the intake's 'left for the cloud lane' makes no forge call (Mac Local, signalgrid_intake_actions.py:1591/1745):
                # do the handoff here. Relabelling removes brain:ready, so this runs once per issue.
                send(t, 'PUT', f"/issues/{m.group(1)}", {'remove_labels': 'brain:ready', 'add_labels': 'brain:offload'})
                send(t, 'POST', f"/issues/{m.group(1)}/notes", {'body': f"Second (lane router): moved to **brain:offload** (cloud workers, hourly). The brain intake stopped: {r['error'][:200]}. Same checks, review and merge queue."})
                ready.discard(m.group(1))
            elif m and m.group(1) in ready and r.get('error') and offload_if_routed(t, issues, m.group(1), r['error']):
                ready.discard(m.group(1))
            elif m and m.group(1) in ready and r.get('error'):
                out.append((f"intake error {m.group(1)}", f"brain intake stopped on #{m.group(1)}: {r['error'][:160]} (re-file without the cause; owner Second)"))
    except (OSError, ValueError):
        pass
    # Owner-adopted eval (2026-12-11, 9-evals list): brain task success target 90%, a blocker below it once 10 jobs finished.
    try:
        w = dict(brain_db().execute("select status, count(*) from autonomy_jobs where kind='build' and status in ('completed','failed','blocked') "
                                    "and updated_at > strftime('%Y-%m-%dT%H:%M:%S','now','-7 days') group by status").fetchall())
        n, ok = sum(w.values()), w.get('completed', 0)
        if n >= 10 and ok / n < 0.9:
            out.append(('brain success below target', f"brain task success {ok}/{n} over 7 days ({ok / n:.0%}), under the 90% target: read the failed jobs' results (owner Mac Local)"))
    except Exception:
        pass
    try:  # 2026-12-14 audit: the brain-page blockers (silent / blocked / model not ready) were computed but never raised.
        bl = local_brain_view(local_brain())[1]  # readiness probe goes stale ~1 min between checks: need 2 passes in a row
        flag = HOME / 'Public/Projects/SignalGrid/second-tools/.model-not-ready'
        if any(k == 'brain model not ready' for k, _ in bl):
            if not flag.exists():
                flag.touch(); bl = [b for b in bl if b[0] != 'brain model not ready']
        else:
            flag.unlink(missing_ok=True)
        out += bl
    except Exception:
        pass
    # 2026-12-14: build 780a8320 sat in 'review' 12 h and no MR ever opened; nothing flagged finished work that never published.
    try:
        db = brain_db()
        branches = {str(m.get('source_branch', '')) for m in (mrs.values() if isinstance(mrs, dict) else mrs)}
        all_mrs = None
        for jid, title, upd in db.execute("select id, title, updated_at from autonomy_jobs where kind='build' and status='review' "
                                          "and updated_at < strftime('%Y-%m-%dT%H:%M:%S','now','-60 minutes')").fetchall():
            if not any(b.startswith('brain/job-' + jid[:16]) for b in branches):
                if all_mrs is None:
                    all_mrs = {str(m.get('source_branch', '')) for m in get(t, '/merge_requests?state=all&per_page=100&order_by=updated_at')}
                if any(b.startswith('brain/job-' + jid[:16]) for b in all_mrs) or \
                        get(t, f"/merge_requests?state=all&source_branch=brain/job-{jid[:16]}&per_page=1"):  # older than page 1
                    continue
                out.append((f'unpublished {jid[:8]}', f"brain build {jid[:8]} in review since {upd[:16]} with no MR: {title[:70]} (publication stalled; owner Mac Local)"))
    except Exception:
        pass
    # Owner 2026-12-11: zero brain output went unseen for ~55 h because each stop was handled one by one.
    # Throughput check: no completed build in 24 h while the brain queue holds work = blocker.
    try:
        import sqlite3
        db = brain_db()
        last_ok = db.execute("select max(updated_at) from autonomy_jobs where kind='build' and status='completed'").fetchone()[0] or ''
        stops = db.execute("select count(*) from autonomy_jobs where kind in ('build','goal') and status in ('failed','blocked') and updated_at > ?", (last_ok,)).fetchone()[0]
        hrs = (now - datetime.datetime.fromisoformat(last_ok.replace('Z', '+00:00'))).total_seconds() / 3600 if last_ok else 999
        if hrs > 24 and any({'brain:next', 'brain:ready'} & set(i.get('labels') or []) for i in issues):
            out.append(('brain zero output', f"brain zero output: no completed build for {hrs:.0f} h ({stops} stops since); fix the causes, not the tasks (owner Mac Local, Second escalates)"))
    except Exception as e:
        out.append(('brain output unreadable', f'brain output check failed: {type(e).__name__}'))
    try:
        day = (now - datetime.timedelta(hours=24)).strftime('%Y-%m-%dT%H:%M')
        merges, qualifier = last_merges(day, t)
        last = max(r['at'] for r in merges)
        import datetime
        h = (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(last.replace('Z', '+00:00'))).total_seconds() / 3600
        if queued and h > 3:
            out.append(('no merges', f'nothing merged for {h:.1f} h with {len(queued)} MRs queued: CI throughput (#186, !137, !141){qualifier}'))
    except (OSError, ValueError):
        pass
    import shutil
    free_gb = shutil.disk_usage('/System/Volumes/Data').free / 2**30
    if free_gb < 20:  # 2026-12-11: the disk hit 1.6 GB free, gates failed with ENOSPC and the Mac froze
        out.append(('disk low', f'disk low: {free_gb:.1f} GB free (under 20): gates fail and apps freeze near 0; the largest are brain-state evidence, runner VM images and Docker, all owner/Mac Local calls'))
    # CI starvation (2026-12-12: five queued MRs sat `pending` 3 h while the preflight watch and the brain held the Mac;
    # every runner job timed out in prepare.sh's 50-min idle wait). A queued review whose head pipeline has not left
    # pending/created for 90 min is a blocker, not a wait.
    for f in queued:
        m = NAME.match(f.name)
        if not m or m.group(1) not in mrs:
            continue
        hp = get(t, f'/merge_requests/{m.group(1)}').get('head_pipeline') or {}  # the list view omits head_pipeline
        if hp.get('status') in ('pending', 'created') and hp.get('created_at'):
            age = (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(hp['created_at'].replace('Z', '+00:00'))).total_seconds()
            if age > 90 * 60:
                out.append(('ci starved', f'CI starved: !{m.group(1)} pipeline {hp.get("id")} pending {age / 3600:.1f} h (check busy.json holder, prepare.sh waits, duplicate pipelines)'))
                break
    try:  # sentinel.py (launchd, 10 min): progress-based findings that persisted 2 runs
        for f in json.loads((Path(__file__).parent / 'sentinel.json').read_text()).get('findings', []):
            if f.get('level') == 'act':
                out.append(('sentinel', 'sentinel: ' + f['text']))
    except (OSError, ValueError):
        pass
    try:  # host_health.py forecasts (launchd, 10 min): an 'act' finding is a blocker before it becomes a freeze
        hh = json.loads((Path(__file__).parent / 'host-health.json').read_text())
        for f in hh.get('findings', []):
            if f.get('level') == 'act':
                out.append(('host health', 'host health: ' + f['text']))
    except (OSError, ValueError):
        pass
    lab = lambda i: set(i.get('labels') or [])
    if not any('brain:next' in lab(i) for i in issues):
        out.append(('brain queue empty', 'no brain:next task staged: Second restocks 2-4'))
    offload = [i for i in issues if 'brain:offload' in lab(i)]
    cloud_mrs = [m for m in mrs.values() if str(m['source_branch']).startswith('claude/offload')]
    # a worker claims with a note (bumps updated_at) long before its MR exists; silent = no touch in 3 h
    touched = max((i.get('updated_at') or '' for i in offload), default='')
    recent = touched and (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(touched.replace('Z', '+00:00'))).total_seconds() < 3 * 3600
    if offload and not cloud_mrs and not recent:
        out.append(('cloud lane silent', f'{len(offload)} brain:offload tasks and no open cloud-worker MR (claude/offload-*): check the :07/:37 workers'))
    import datetime, time
    HS = harness_sessions()
    for hb in sorted(HB_DIR.glob('*.json')):
        a = age_min(hb)
        try:
            _h = json.loads(hb.read_text()); parked = _h.get('parked') or _h.get('state') == 'parked'  # owner closed this session on purpose; restart with claude --resume when needed
            parked = parked or _h.get('writer') == 'duty_watch'  # the repo copy's script file, not a session (2026-12-14)
            # 2026-12-14: sessions write their heartbeat only on turns they work (a timer bump would fake liveness), so
            # a quiet gap is real, but jobs they started keep running. A live 'pid N' named in 'doing' is not an outage.
            parked = parked or (a is not None and a < 24 * 60 and any(  # capped: a reused pid must not keep it alive forever
                subprocess.run(['kill', '-0', pid], capture_output=True).returncode == 0
                for pid in re.findall(r'\bpid (\d+)', str(_h.get('doing', '')))))
        except Exception:
            parked = False
        live = HS.get(_norm(hb.stem))
        if live is not None and _norm(hb.stem) == 'codex':
            if live['mins'] > 120 and a is not None and a > 120:
                out.append((f'hb {hb.stem}', f"Codex: no session activity for {live['mins'] / 60:.1f} h (usage limit, or the app is closed)"))
            continue
        if live is not None and _norm(hb.stem) != 'dutywatch':
            if not live['alive']:
                out.append((f'hb {hb.stem}', f"session {live['name']} has stopped (its process is gone; Claude Code record): restart it with claude --resume"))
            continue  # alive per Claude Code's own record: a quiet heartbeat file is not an outage
        if not parked and a is not None and a > 120:
            out.append((f'hb {hb.stem}', f'session {hb.stem} heartbeat {a/60:.1f} h old: check that session (archived in the Claude app? unarchive it, and ask on its issue before starting a copy)'))
    # MR triage (Mac Local ask, 2026-12-09): idle over 48 h, or failed pipeline untouched over 12 h. Listed, not auto-closed.
    nowu = datetime.datetime.now(datetime.timezone.utc)
    for iid, hours in unreviewed_green(mrs, nowu, pipeline=lambda i: (get(t, f'/merge_requests/{i}').get('head_pipeline'))):
        out.append((f"mr unreviewed {iid} {mrs[iid]['sha']}", f"!{iid} unreviewed for {hours:.1f} h (merge status "
                    f"{mrs[iid].get('detailed_merge_status')}): Second reviews it or hands it to a cloud reviewer (#167 done-means: 2 h)"))
    for iid, m in mrs.items():
        if iid in DRAFTS:
            continue
        idle = (nowu - datetime.datetime.fromisoformat(m['updated_at'].replace('Z', '+00:00'))).total_seconds() / 3600
        if idle > 48:
            out.append((f'mr idle {iid}', f'!{iid} untouched {idle:.0f} h: finish, hand off or close'))
        elif m.get('detailed_merge_status') == 'ci_must_pass' and idle > 12 and not any(
                f.name.startswith(f'{iid}-') for f in (PENDING / 'held').iterdir()):
            # a held/ note already records why and when it is released (e.g. !202 waits on !216)
            out.append((f'mr failed {iid}', f'!{iid} pipeline failed and untouched {idle:.0f} h: route to its author or offload'))
    # Mac-only brain runtime history (owner 2026-12-09: never pushed). Commits on change; exit 1 = token-like string or a remote.
    rh = subprocess.run(['/bin/bash', str(CO / 'runtime_history.sh')], capture_output=True, text=True, timeout=120)
    if rh.returncode != 0:
        out.append(('runtime history', 'brain runtime history refused: ' + (rh.stdout.strip().splitlines() or ['?'])[-1][:100] + ' (owner Mac Local)'))
    if (Q / 'STOPPED').exists():
        out.append(('STOPPED', 'merge queue STOPPED: Second reads merge-tick.log, fixes, clears'))
    return out


def commander_summary():
    """Owner 2026-12-13: the dashboard and the brain are one commander. A few lines of what the system did and holds,
    rebuilt every run from the brain DB, merge log, lanes, capability ledger and the GitHub backup copy."""
    import sqlite3, datetime, glob
    lines = []
    day = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=24)).strftime('%Y-%m-%dT%H:%M')
    try:
        db = brain_db()
        c = dict(db.execute("select status, count(*) from autonomy_jobs where kind='build' and created_at>? group by status", (day,)).fetchall())
        act = db.execute("select substr(title,1,60) from autonomy_jobs where kind='build' and status='running' limit 1").fetchone()
        lines.append(f"**Brain, last 24 h:** {c.get('completed', 0)} builds completed · {c.get('failed', 0)} failed"
                     + (f" · building now: {act[0]}" if act else ' · idle'))
    except Exception:
        pass
    try:
        merges, qualifier = last_merges(day)
        ml = [r for r in merges if r['at'] > day + ':00Z']
        classes = f"{sum(r['autonomous'] is True for r in ml)} brain/autonomous"
        unknown = sum(r['autonomous'] is None for r in ml)
        if unknown:
            classes += f', {unknown} class unknown'
        lines.append(f"**Merged, last 24 h:** {len(ml)} ({classes}){qualifier}")
    except OSError:
        pass
    iss = ISSUES_SEEN or []
    n = lambda l: sum(1 for i in iss if l in (i.get('labels') or []))
    lines.append(f"**Work queued:** brain {n('brain:next') + n('brain:ready')} · cloud workers {n('brain:offload')} · Codex {n('codex:offload')}"
                 f" · Mac {n('hands')} · needs breakdown {n('needs-breakdown')} · backlog files {len(glob.glob(str(Path(__file__).parent / 'brain-backlog/*.md')))}")
    try:
        led = json.loads((Path(__file__).parent / 'capability-ledger.json').read_text())
        lines.append('**Learned (landed/failed by area):** ' + ' · '.join(f"{a.split('/')[-1] or a} {v.get('landed', 0)}/{v.get('failed', 0)}" for a, v in sorted(led.items())[:8]))
    except (OSError, ValueError):
        pass
    b = sorted(glob.glob(str(HOME / 'SignalGrid-Backups/*.bundle')))
    if b:
        lines.append(f"**Backups:** GitLab is primary; latest full copy {Path(b[-1]).stem[-8:]} (GitHub is a backup mirror)")
    return '\n'.join(lines)


REPAIRED = HOME / 'Public/Projects/SignalGrid/second-tools/repaired-asides.txt'


def repair_aside(t, iid, sha, why):
    """2026-12-14: two set-asides were mechanical, not review findings. !255: its cloud-evidence line named an older head;
    !256: the head had no pipeline at all. Both just need a full pipeline on the exact head; merge_tick still requires
    it to pass. Anything else stays for Second. Returns True when repaired."""
    done = REPAIRED
    attempts = done.read_text().split().count(f'{iid}-{sha}') if done.exists() else 0
    if attempts >= 2:  # bounded: a head set aside again after two repairs is Second's
        return False
    mr = get(t, f'/merge_requests/{iid}')
    if mr.get('sha') != sha:
        return False
    eligible = ('cloud evidence missing or stale' in why and sha not in (mr.get('description') or '')) or \
               ('ci_must_pass' in why and not mr.get('head_pipeline'))
    if not eligible:
        return False
    with done.open('a') as fh:
        fh.write(f'{iid}-{sha}\n')
    if 'cloud evidence missing or stale' in why:
        d = mr.get('description') or ''
        if sha in d:  # evidence names this head: not stale, so the cause is something else
            return False
        nd = '\n'.join(l if 'Cloud gate evidence:' not in l else '(Cloud gate evidence for an older head removed by Second: '
                       'this head runs full validation instead.)' for l in d.split('\n'))
        send(t, 'PUT', f'/merge_requests/{iid}', {'description': nd})
    elif 'ci_must_pass' in why and not mr.get('head_pipeline'):
        pass
    else:
        return False
    return bool(send(t, 'POST', f'/merge_requests/{iid}/pipelines', {}))


REVIEW_LABELS = ('review:queued', 'review:stacked', 'review:held')


def review_state(iid, sha):
    """The label for an open MR at this head, from the local queue files. None = not yet reviewed at this head."""
    if any(p.exists() for p in (Q / f'{iid}-{sha}.md', Q / 'done' / f'{iid}-{sha}.md')):
        return 'review:queued'
    if (PENDING / 'held' / f'{iid}-{sha}.md').exists() or (Q / 'refused' / f'{iid}-{sha}.md').exists():
        return 'review:held'
    if (PENDING / f'{iid}-{sha}.md').exists():
        return 'review:stacked'
    return None


def unreviewed_green(mrs, now, state=reviewed, pipeline=None, cap=10):
    """(iid, hours) for each non-draft MR past CI's waiting states, unreviewed at its head, not updated for over 2 h."""
    # Default is reviewed() (top of file), not review_state(): it also sees held/ and superseded-by-*/ notes.
    # ponytail: age is updated_at (a comment resets it). pipeline(iid) -> head_pipeline dict re-reads CI at the exact head,
    # at most `cap` reads per call; past the cap the rest are listed unchecked (loosening to a blocker row, never hiding one).
    import datetime
    out, reads = [], 0
    for iid, m in mrs.items():
        if m.get('draft') or iid in DRAFTS or m.get('detailed_merge_status') in ('ci_must_pass', 'ci_still_running', 'checking'):
            continue
        hours = (now - datetime.datetime.fromisoformat(m['updated_at'].replace('Z', '+00:00'))).total_seconds() / 3600
        if hours > 2 and not state(iid, m['sha']):
            if pipeline and reads < cap:
                reads += 1
                hp = pipeline(iid) or {}
                if hp.get('status') != 'success' or hp.get('sha') != m['sha']:
                    continue  # not green at THIS head: CI's problem, not a review stall
            out.append((iid, hours))
    return out


def sync_review_labels(t, mrs):
    """2026-12-14: a cloud check-in told the owner to press Merge on !249, which Second was holding: review state lived
    only in local files. Each open MR now carries review:queued / review:stacked / review:held (none = not yet
    reviewed at this head), so every session reads the same state from GitLab. Returns the change lines."""
    acts = []
    for iid, m in mrs.items():
        want = review_state(iid, m.get('sha', ''))
        have = [l for l in (m.get('labels') or []) if l in REVIEW_LABELS]
        if have == ([want] if want else []):
            continue
        data = {'remove_labels': ','.join(l for l in have if l != want)}
        if want and want not in have:
            data['add_labels'] = want
        try:
            send(t, 'PUT', f'/merge_requests/{iid}', {k: v for k, v in data.items() if v})
            acts.append(f'!{iid} review label -> {want or "(none: not yet reviewed at this head)"}')
        except OSError as e:
            acts.append(f'!{iid} review label update failed: {e}')
    return acts


def offload_if_routed(t, issues, iid, error):
    """2026-12-14: #357 held the single brain slot 6.6 h after two local attempts stopped (model output failed validation;
    a stopped build is never retried). Move such an issue to the cloud workers, but only if the repo router says its
    declared paths may go there. Returns True when moved."""
    i = next((x for x in issues if str(x['iid']) == str(iid)), None)
    paths = declared((i or {}).get('description') or '')
    if not i or not paths:
        return False
    r = (select_executor([{'iid': int(iid), 'paths': paths, 'small': True}]) or {}).get(int(iid)) or {}
    if r.get('label') != 'brain:offload':
        return False
    send(t, 'PUT', f'/issues/{iid}', {'remove_labels': 'brain:ready', 'add_labels': 'brain:offload'})
    send(t, 'POST', f'/issues/{iid}/notes', {'body': 'Second (lane router): moved to **brain:offload** (cloud workers). The local brain '
         'stopped before any change and a stopped build is not retried, so this issue would hold the single ready slot. '
         'Same checks, review and merge queue.'})
    return True


def _norm(name):
    return re.sub(r'[^a-z0-9]', '', str(name).lower())


def harness_sessions():
    """2026-12-14: liveness kept coming from heartbeat files the sessions write about themselves, so a busy session
    whose file lapsed read as dead (cloud check-in: "Mac silent 19 h") and copies drifted. Claude Code itself keeps
    ~/.claude/sessions/<pid>.json (name, busy/idle, last activity); the model cannot fake it. {norm name: row}."""
    out = {}
    for f in (HOME / '.claude/sessions').glob('*.json'):
        try:
            d = json.loads(f.read_text())
            alive = subprocess.run(['kill', '-0', str(d['pid'])], capture_output=True).returncode == 0
            mins = (time.time() * 1000 - d.get('updatedAt', 0)) / 60000
            k, row = _norm(d.get('name') or d['pid']), {'name': d.get('name') or str(d['pid']), 'alive': alive,
                                                         'status': d.get('status', '?'), 'mins': mins}
            old = out.get(k)
            if old is None or (alive, -mins) > (old['alive'], -old['mins']):
                out[k] = row
        except (OSError, ValueError, KeyError):
            pass
    try:  # Codex (local app/CLI) writes ~/.codex/sessions/YYYY/MM/DD/*.jsonl on every turn: its own record
        newest = max((f.stat().st_mtime for f in (HOME / '.codex/sessions').rglob('*.jsonl')), default=0)
        if newest:
            out['codex'] = {'name': 'Codex (local)', 'alive': True, 'status': 'session files',
                            'mins': (time.time() - newest) / 60}
    except OSError:
        pass
    return out


OMNI_DB = HOME / 'SignalGrid-Local-AI/brain-state' / 'repository-reconciliation-20261022/autonomous-intake-execution-20261024T190114Z/extensions-install-recovery-1/omniroute-state/storage.sqlite'


def activity_sources(t):
    """2026-12-14 (owner: the project lives on the Mac, so read every system it can see): last activity per source,
    read-only. Rows: (source, last seen, note). A source that cannot be read says so instead of disappearing."""
    rows = []
    try:
        b = get(t, '/repository/branches/SignalGrid_Alpha')['commit']
        rows.append(('GitLab mainline', b['committed_date'][:16], b['id'][:8]))
    except OSError as e:
        rows.append(('GitLab mainline', '?', f'unreadable: {e}')); b = None
    try:
        g = json.loads(subprocess.run(['gh', 'api', 'repos/DanFashauer/SignalGrid-Review-Hub/branches/SignalGrid_Alpha'],
                                      capture_output=True, text=True, timeout=20).stdout)['commit']
        lag = '' if b and g['sha'] == b['id'] else ' behind GitLab'
        rows.append(('GitHub mirror (public)', g['commit']['committer']['date'][:16], g['sha'][:8] + lag))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as e:
        rows.append(('GitHub mirror (public)', '?', f'unreadable: {type(e).__name__}'))
    try:  # calls only, never keys: caller label, count, models
        import sqlite3
        c = sqlite3.connect(f'file:{OMNI_DB}?mode=ro', uri=True, timeout=3)
        last, n24 = c.execute("select max(timestamp), sum(timestamp > strftime('%Y-%m-%dT%H:%M:%S', 'now', '-24 hours')) from call_logs").fetchone()
        rows.append(('OmniRoute', (last or '?')[:16], f'{n24 or 0} calls in 24 h'))
    except Exception as e:
        rows.append(('OmniRoute', '?', f'unreadable: {type(e).__name__}'))
    try:
        r = brain_db().execute("select max(updated_at) from autonomy_jobs where kind='build' and status='completed'").fetchone()
        rows.append(('Brain (last finished build)', (r[0] or '?')[:16], ''))
    except Exception as e:
        rows.append(('Brain (last finished build)', '?', f'unreadable: {type(e).__name__}'))
    return rows


def ops_visual():
    """Owner 2026-12-13: brain and dashboard show real operations, visually, to every session on any device.
    GitLab renders mermaid in #167, so this draws live counts from the brain DB, queue, lanes and heartbeats."""
    import sqlite3, datetime, glob
    clean = lambda x: re.sub(r'[^A-Za-z0-9 .,:#/+-]', ' ', str(x))[:48]
    day = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=24)).strftime('%Y-%m-%dT%H:%M')
    c, act, qb = {}, None, 0
    try:
        db = brain_db()
        c = dict(db.execute("select status, count(*) from autonomy_jobs where kind='build' and created_at>? group by status", (day,)).fetchall())
        act = db.execute("select kind || ': ' || title from autonomy_jobs where status='running' order by updated_at desc limit 1").fetchone()
        qb = db.execute("select count(*) from autonomy_jobs where kind='build' and status='queued'").fetchone()[0]
        # 2026-12-14: a 54% week was invisible on the board; show the 7-day finish rate next to the live state
        w = dict(db.execute("select status, count(*) from autonomy_jobs where kind='build' and status in ('completed','failed','blocked') "
                            "and updated_at > strftime('%Y-%m-%dT%H:%M:%S','now','-7 days') group by status").fetchall())
        rate = f"<br/>7d: {w.get('completed', 0)}/{sum(w.values())} builds finished" if w else ''
    except Exception:
        qb, rate = 0, ''
    iss = ISSUES_SEEN or []
    n = lambda l: sum(1 for i in iss if l in (i.get('labels') or []))
    queued = len(list(Q.glob('[0-9]*-*.md')))
    aside = len(list((Q / 'refused').glob('*.aside')))
    try:
        merges, qualifier = last_merges(day)
        merged = sum(1 for r in merges if r['at'] > day + ':00Z')
    except OSError:
        merged, qualifier = 0, ' (local log only)'
    brain = (('now ' + clean(act[0])) if act else 'idle') + (f'<br/>{qb} build(s) queued' if qb else '') + rate
    flow = ["```mermaid", "flowchart LR",
            f"  P[Plan rows and objective<br/>{n('objective')} open] --> Q[Brain queue<br/>{n('brain:next') + n('brain:ready')} tasks]",
            f"  Q --> B[Brain<br/>{brain}]",
            "  B --> R[Review<br/>Claude then Codex]",
            f"  R --> M[Merge queue<br/>{queued} waiting, {aside} set aside]",
            f'  M --> A["Mainline<br/>{merged} merged in 24 h{qualifier}"]',
            f"  C[Codex lane<br/>{n('codex:offload')} tasks] --> R",
            f"  W[Cloud workers<br/>{n('brain:offload')} tasks] --> R",
            f"  H[Mac hands<br/>{n('hands')} tasks] --> R",
            f"  L[Mac Local: brain runtime<br/>{n('mac-local')} tasks] --> B",
            f"  S[Business roles<br/>{sum(1 for i in iss if any(x.startswith('role:') for x in i.get('labels') or []) and 'role:done' not in (i.get('labels') or []))} open] --> P",
            "```"]
    pie = ["```mermaid", "pie showData title Brain builds, last 24 h",
           f'  "completed" : {c.get("completed", 0)}', f'  "failed" : {c.get("failed", 0)}', f'  "blocked" : {c.get("blocked", 0)}', "```"]
    rows = ["| Source | Last activity (UTC) | Note |", "|---|---|---|"]
    try:
        rows += [f"| {a} | {b} | {clean(c)} |" for a, b, c in activity_sources(token())]
    except Exception:
        pass
    rows += ["", "| Session | Live (Claude Code record) | Doing (its own note) |", "|---|---|---|"]
    hs, doing = harness_sessions(), {}
    for f in glob.glob(str(HB_DIR / '*.json')):
        try:
            doing[_norm(Path(f).stem)] = json.loads(Path(f).read_text()).get('doing') or ''
        except (OSError, ValueError):
            pass
    doing.setdefault('second', doing.get('second', ''))
    for k, h in sorted(hs.items()):
        state = f"{h['status']}, active {h['mins']:.0f} min ago" if h['alive'] else 'STOPPED ⚠'
        rows.append(f"| {clean(h['name'])} | {state} | {clean(doing.get(k, ''))} |")
    for k, txt in sorted(doing.items()):  # sessions with no local record (Codex, cloud): their note only
        if k not in hs and k != 'dutywatch':
            rows.append(f"| {k} | no local record (note only) | {clean(txt)} |")
    try:  # cloud sessions and scheduled workers: seen through their GitLab activity in the last 2 h (2026-12-13)
        since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=2)).strftime('%Y-%m-%dT%H:%M:%SZ')
        for m in get(token(), f'/merge_requests?state=opened&updated_after={since}&per_page=50'):
            br = m.get('source_branch', '')
            if br.startswith(('claude/', 'codex/', 'lane/', 'brain/job-')):
                age = (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(m['updated_at'].replace('Z', '+00:00'))).total_seconds() / 60
                who = {'claude/': 'cloud worker', 'codex/': 'Codex', 'lane/': 'lane mail', 'brain/job-': 'brain build'}[next(k for k in ('claude/', 'codex/', 'lane/', 'brain/job-') if br.startswith(k))]
                rows.append(f"| {who} (!{m['iid']}) | {age:.0f} min ago | {clean(m['title'])} |")
    except Exception:
        pass
    return '\n'.join(flow) + '\n\n' + '\n'.join(pie) + '\n\n**Sessions (heartbeats):**\n' + '\n'.join(rows)


def publish_blockers(t, found):
    """Write blockers.json + heartbeat; update #167's live block when the set changed. Returns the new ones."""
    import datetime
    now = f'{datetime.datetime.now(datetime.timezone.utc):%Y-%m-%dT%H:%MZ}'
    HB_DIR.mkdir(parents=True, exist_ok=True)
    HEARTBEAT.write_text(json.dumps({'at': now, 'writer': 'duty_watch' if HEARTBEAT.stem == 'duty_watch' else 'second', 'doing': 'duty_watch: reviews, routing, blocker watch', 'blocked_on': [k for k, _ in found if k.startswith('hb ') is False][:5]}))
    try:
        prev = {k for k, _ in json.loads(BLOCKERS.read_text())['blockers']}
    except (OSError, ValueError, KeyError):
        prev = set()
    keys = {k for k, _ in found}
    BLOCKERS.write_text(json.dumps({'at': now, 'blockers': found}, indent=1))
    cmd = commander_summary()
    try:
        cmd += '\n\n**Operations now** (live, every 15 min; text mirror of the brain dashboard on the Mac, for sessions and devices that cannot reach it):\n' + ops_visual()
    except Exception:
        pass
    try:  # cloud sessions post "Directive: ..." notes on #167; fold new ones into the shared log once (2026-12-13)
        sp0 = importlib.util.spec_from_file_location('sync_note', HERE / 'sync_note.py'); sn0 = importlib.util.module_from_spec(sp0); sp0.loader.exec_module(sn0)
        seen_f = HERE / 'directives.seen'
        seen = int(seen_f.read_text() or 0) if seen_f.exists() else 0
        top = seen
        for n in get(t, '/issues/167/notes?sort=desc&order_by=created_at&per_page=30'):
            b = (n.get('body') or '').strip()
            if n['id'] > seen and b.lower().startswith('directive:'):
                try:
                    sn0.add(f"{n['author']['username']} via #167", b.split(':', 1)[1])
                except SystemExit:
                    pass  # private topic or empty: not mirrored
            top = max(top, n['id'])
        seen_f.write_text(str(top))
    except Exception:
        pass
    try:  # shared directive log (sync_note.py): every session's owner instructions, newest first (2026-12-13)
        sp_ = importlib.util.spec_from_file_location('sync_note', HERE / 'sync_note.py'); sn = importlib.util.module_from_spec(sp_); sp_.loader.exec_module(sn)
        cmd += '\n\n**Current directives** (any session adds one with second-tools/sync_note.py; read at start with --show):\n' + sn.render()
    except Exception:
        pass
    cmd_file = BLOCKERS.parent / 'commander-last.txt'
    try:
        cmd_prev = cmd_file.read_text()
    except OSError:
        cmd_prev = ''
    if keys != prev or cmd != cmd_prev:
        cmd_file.write_text(cmd)
        body = '\n'.join(f'- {txt}' for _, txt in found) or '- none'
        block = f"{MARK_A}\n**Commander** (the brain's own view, every 15 min; changed {now}):\n{cmd}\n\n**Live blockers:**\n{body}\n{MARK_B}"
        desc = get(t, '/issues/167')['description'] or ''
        desc = re.sub(re.escape(MARK_A) + '.*?' + re.escape(MARK_B), block, desc, flags=re.S) if MARK_A in desc else block + '\n\n' + desc
        send(t, 'PUT', '/issues/167', {'description': desc})
    new = [txt for k, txt in found if k not in prev]
    if new:
        send(t, 'POST', '/issues/167/notes', {'body': 'duty_watch, new blocker(s):\n' + '\n'.join('- ' + x for x in new)})
    live_status(t, found, now)
    return new


SECRETISH = re.compile(r'(?<![A-Za-z0-9])(glpat-|gldt-|sk-|ghp_|github_pat_|xox[bp]-)[A-Za-z0-9_\-]{8,}')


def _short(x, n=90):
    """One line, no home path, no token-shaped strings: this text is posted to GitLab."""
    x = SECRETISH.sub('[redacted]', str(x or '').replace(str(HOME), '~'))
    return ' '.join(x.split())[:n]


def brain_jobs():
    """Recent autonomy jobs as dicts, newest update first; None when the database cannot be read."""
    try:
        cols = ('kind', 'status', 'title', 'result', 'updated_at')
        return [dict(zip(cols, r)) for r in brain_db().execute(
            "select kind, status, title, result, updated_at from autonomy_jobs order by updated_at desc limit 40").fetchall()]
    except Exception:
        return None


# The brain's own page on the Mac (http://127.0.0.1:8765/, JSON at /api/brain). Owner 2026-12-11: that dashboard
# is combined into this one. Same closed vocabulary as scripts/mac/diagnose-independence.mjs: no key, text, name,
# id or path from the reply reaches GitLab; a word prints only from the fixed list, counts only as small integers.
LOCAL_BRAIN_URL = 'http://127.0.0.1:8765/api/brain'
BRAIN_COUNT_NAMES = ('running', 'queued', 'review', 'review_wait', 'waiting', 'blocked', 'failed', 'interrupted', 'completed', 'cancelled')
BLOCKED_REASONS = {'Host resources are reserved; queued work is deferred': 'host-reserved'}
STATE_WORDS = {'ready', 'idle', 'running', 'audit', 'build', 'review', 'publication', 'starting', 'stopped', 'paused', 'failed',
               'completed', 'succeeded', 'blocked', 'waiting', 'queued', 'deferred', 'observed', 'published', 'allowed', 'refused',
               'enabled', 'disabled', 'state_budget', 'hold_not_released', 'idle_no_eligible', 'source_assignment_required',
               'available', 'limited', 'unregistered', 'registered', 'none'}


def local_brain():
    """The brain page's JSON, or None (no answer) or 'unparseable'. Loopback only, no proxy, 3 s, 4 MB cap."""
    import urllib.request
    try:
        op = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        raw = op.open(LOCAL_BRAIN_URL, timeout=5).read(16_000_001)
    except Exception:
        return None
    try:
        b = json.loads(raw[:16_000_000].decode('utf-8', 'replace'))
    except ValueError:
        return 'unparseable'
    return b if isinstance(b, dict) else 'unparseable'


def _at(o, *path):
    for k in path:
        o = o.get(k) if isinstance(o, dict) else None
    return o


def local_brain_view(b):
    """(row for #190, [(key, text)] blockers) from the brain page. Pure. No answer or a bad answer is a blocker."""
    if b is None:
        return ('**Brain page (Mac, 127.0.0.1:8765):** no answer', [('brain page silent', 'the brain page on the Mac (127.0.0.1:8765) did not answer: the brain service may be down (owner Mac Local)')])
    if b == 'unparseable' or not isinstance(_at(b, 'coordinator'), dict):
        return ('**Brain page (Mac, 127.0.0.1:8765):** unreadable answer', [('brain page unreadable', 'the brain page answered with something unreadable: brain state unknown (owner Mac Local)')])
    word = lambda v: v if isinstance(v, str) and v in STATE_WORDS else ('other' if isinstance(v, str) else 'unknown')
    flag = lambda v: ('yes' if v else 'no') if isinstance(v, bool) else 'unknown'
    raw = _at(b, 'coordinator', 'counts') or {}
    counts = ' · '.join(f'{k} {raw[k]}' for k in BRAIN_COUNT_NAMES
                        if isinstance(raw, dict) and isinstance(raw.get(k), int) and not isinstance(raw.get(k), bool) and 0 <= raw[k] < 1_000_000)
    why = _at(b, 'coordinator', 'blocked_reason')
    why = why.strip() if isinstance(why, str) else ''
    token = 'none' if not why else BLOCKED_REASONS.get(why, 'other (open the brain page on the Mac for the text)')
    job = _at(b, 'coordinator', 'active_job')
    model = _at(b, 'engine', 'model_ready')
    row = (f"**Brain page (Mac, 127.0.0.1:8765):** {counts or 'counts unreadable'}\n"
           f"- blocked reason: {token} · active job: {'none' if job is None else 'yes' if isinstance(job, dict) else 'unknown'}"
           f" · build: {word(_at(b, 'operations', 'build', 'state'))} ({word(_at(b, 'operations', 'build', 'result'))})"
           f" · activity: {word(_at(b, 'operations', 'activity'))}\n"
           f"- model ready: {flag(model)} · host reserved: {flag(_at(b, 'operations', 'host_reserved'))}"
           f" · Claude eligible: {flag(_at(b, 'cloud', 'providers', 'claude', 'eligible'))}"
           f" · Codex eligible: {flag(_at(b, 'cloud', 'providers', 'codex', 'eligible'))}"
           f" · publication active: {flag(_at(b, 'background', 'publication_active'))}")
    out = []
    if why:
        out.append(('brain says blocked', f'the brain page says it is blocked: {token}'))
    if model is False:
        out.append(('brain model not ready', 'the brain page says its local model is not loaded: planning hands off to Claude/Codex where allowed (DR-072)'))
    return row, out


# Agent evals on the dashboard (owner 2026-12-11, "9 evals every agent needs", RESOURCE_INTAKE): #1 task success
# and #7 cost per task. Success = completed over completed + failed + interrupted among the recent finished jobs
# (cancelled is neither). Cost = tokens per job where the job's own result records them: the brain runs Claude and
# Codex on subscriptions, never paid credits, so tokens are the honest unit. A job without a token record is counted
# as "not recorded", never as zero.
SUCCESS_TARGET = 0.90
SUCCESS_MIN_SAMPLE = 10


def _tokens(result):
    try:
        r = json.loads(result) if isinstance(result, str) else result
    except ValueError:
        return None
    best = None
    stack = [r]
    while stack:
        x = stack.pop()
        if isinstance(x, dict):
            i, o = x.get('input_tokens'), x.get('output_tokens')
            if all(isinstance(v, int) and not isinstance(v, bool) and 0 <= v < 100_000_000 for v in (i, o)):
                best = (best or 0) + i + o
            else:
                stack.extend(x.values())
        elif isinstance(x, list):
            stack.extend(x)
    return best


def brain_evals(jobs):
    """(row for #190, [(key, text)] blockers). Pure. None (unreadable) says unknown, never a rate."""
    if jobs is None:
        return ('**Brain evals:** unknown (job table unreadable)', [])
    done = [j for j in jobs if j.get('status') in ('completed', 'failed', 'interrupted')]
    ok = sum(1 for j in done if j['status'] == 'completed')
    if not done:
        rate = 'no finished jobs in the recent window'
    else:
        rate = f'{ok}/{len(done)} recent finished jobs completed ({ok / len(done):.0%}; target {SUCCESS_TARGET:.0%})'
    toks = [t for t in (_tokens(j.get('result')) for j in done) if t is not None]
    cost = (f'{sum(toks) // len(toks):,} tokens per job over {len(toks)} job(s) that recorded them'
            if toks else 'not recorded by any recent job')
    if len(toks) < len(done):
        cost += f'; {len(done) - len(toks)} without a record'
    out = []
    if len(done) >= SUCCESS_MIN_SAMPLE and ok / len(done) < SUCCESS_TARGET:
        out.append(('brain success below target', f'brain task success {ok}/{len(done)} ({ok / len(done):.0%}), under the {SUCCESS_TARGET:.0%} target: read the failed jobs\' results'))
    return (f'**Brain evals:** task success {rate} · cost {cost}', out)


def brain_focus(issues, n=3):
    """What the brain should work on next: open brain:next issues, highest priority (P1 before P2…) first."""
    def pri(i):
        ps = [int(l[1:]) for l in (i.get('labels') or []) if re.fullmatch(r'P\d', l)]
        return (min(ps) if ps else 9, i.get('iid', 0))
    nxt = sorted((i for i in issues or [] if 'brain:next' in (i.get('labels') or [])), key=pri)
    return [f"#{i['iid']} {_short(i.get('title'), 70)}" for i in nxt[:n]]


ISSUES_SEEN = None  # set by main so the dashboard can show the brain queue


def live_status(t, found, now):
    """Rewrite the Live status issue's description in place (no notes). No secrets, no home paths."""
    import sqlite3
    rows = []
    q = sorted(p.name.split('-')[0] for p in Q.glob('*.md') if NAME.match(p.name))
    try:
        import datetime
        day = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=24)).strftime('%Y-%m-%dT%H:%M')
        merges, qualifier = last_merges(day, t)
        last = max((r['at'] for r in merges), default='?') + qualifier
    except (OSError, ValueError):
        last = '?'
    stop = (Q / 'STOPPED').read_text().splitlines()[0][:120] if (Q / 'STOPPED').exists() else 'no'
    rows.append(f"**Merge queue:** {' '.join('!' + i for i in q) or 'empty'} · last merge {last} · STOPPED: {stop}")
    try:
        jl = (HOME / 'SignalGrid-Local-AI/brain-state/gitlab-runner/jobs.log').read_text().splitlines()[-4:]
        rows.append('**CI (last jobs):**\n' + '\n'.join('- ' + re.sub(r'pid=\S+ ?', '', l) for l in jl))
    except OSError:
        pass
    try:
        slots = json.loads((HOME / '.local/share/signalgrid-runner/slots.json').read_text())
        rows.append(f"**Runner slots:** `{json.dumps(slots)[:300]}`")
    except (OSError, ValueError):
        pass
    try:
        db = brain_db()
        c = dict(db.execute("select status, count(*) from autonomy_jobs where status in ('running','queued','review') group by status").fetchall())
        act = db.execute("select kind, substr(title,1,70) from autonomy_jobs where status='running' order by created_at desc limit 1").fetchone()
        rows.append(f"**Brain:** running {c.get('running',0)} · queued {c.get('queued',0)} · review {c.get('review',0)}" + (f" · active: {act[0]} {act[1]}" if act else ''))
    except Exception:
        pass
    try:  # owner 2026-12-11: the dashboards are part of the brain's upkeep
        iss = ISSUES_SEEN or []
        lab = lambda l: ' '.join(f"#{i['iid']}" for i in iss if l in (i.get('labels') or [])) or 'none'
        lo = db.execute("select max(updated_at) from autonomy_jobs where kind='build' and status='completed'").fetchone()[0] or '?'
        rows.append(f"**Last completed brain build:** {lo[:16]}Z")
        try:  # owner 2026-12-11: OmniRoute sign-ins expired for weeks unseen; show each connection's state
            odb = sqlite3.connect(f"file:{HOME}/SignalGrid-Local-AI/brain-state/repository-reconciliation-20261022/autonomous-intake-execution-20261024T190114Z/extensions-install-recovery-1/omniroute-state/storage.sqlite?mode=ro", uri=True)
            conns = odb.execute("select provider, test_status from provider_connections where is_active=1").fetchall()
            bad = [p for p, st in conns if st != 'active']
            rows.append(f"**OmniRoute:** {len(conns) - len(bad)}/{len(conns)} connections active" + (f" · ⚠️ needs sign-in: {', '.join(bad)} (127.0.0.1:20128/dashboard → Providers → reconnect)" if bad else ''))
        except Exception as e:
            rows.append(f"**OmniRoute:** check failed ({type(e).__name__})")
        # owner 2026-12-11 ("9 evals"): #1 task success and #2 tool-call accuracy, last 7 days, zero tokens
        import datetime as _dt
        wk = (_dt.datetime.now(_dt.timezone.utc) - _dt.timedelta(days=7)).isoformat()
        st = dict(db.execute("select status, count(*) from autonomy_jobs where kind='build' and created_at>? group by status", (wk,)).fetchall())
        done_, fail_ = st.get('completed', 0), st.get('failed', 0) + st.get('blocked', 0)
        refused = db.execute("select count(*) from autonomy_events where at>? and message like 'Tool refused%'", (wk,)).fetchone()[0]
        rows.append(f"**Brain scorecard (7 d):** builds {done_} done / {fail_} failed · success "
                    f"{(100 * done_ // (done_ + fail_)) if done_ + fail_ else 0}% (target 90%) · tool refusals {refused}")
        rows.append(f"**Brain queue:** ready {lab('brain:ready')} · next {lab('brain:next')} · ideas awaiting triage "
                    f"{sum(1 for i in iss if 'idea' in (i.get('labels') or []) and 'idea:triaged' not in (i.get('labels') or []))}")
        st = db.execute("select id, updated_at, title, coalesce(error,''), coalesce(result,''), coalesce(evidence,'') from autonomy_jobs "
                        "where status in ('failed','blocked') order by updated_at desc limit 1").fetchone()
        if st:
            import brain_fallback as bf
            j = dict(zip(('id', 'at', 'title', 'error', 'result', 'evidence'), st))
            if j['title'].startswith('Classify local intake'):
                it = (json.loads(j['evidence'] or '{}').get('intake') or {}); j['title'], j['error'] = it.get('title') or j['title'], it.get('error') or j['error']
            rows.append(f"**Last brain stop:** {j['at'][:16]}Z {j['id'][:8]} · cause **{bf.diagnose(j)[0]}** · {j['title'][:70]}")
    except Exception:
        pass
    rows.append(local_brain_view(local_brain())[0])
    rows.append(brain_evals(brain_jobs())[0])  # the success BLOCKER stays the 7-day one in blockers()
    try:
        pf = json.loads((CO / 'preflight-watch/status.json').read_text())
        rows.append(f"**Mainline preflight:** {preflight_view(pf, mainline_tip(t))[0]} · {pf.get('finished','?')[:16]}Z")
    except (OSError, ValueError, KeyError):
        pass
    try:
        rows.append('**Lanes out:** ' + (', '.join(f"{k} until {v.get('until','?')}" for k, v in json.loads((HOME / 'SignalGrid-Local-AI/brain-state/lane-status.json').read_text()).items() if not v.get('available', True)) or 'none'))
    except (OSError, ValueError):
        pass
    rows.append('**Open blockers:**\n' + ('\n'.join(f'- {x}' for _, x in found) or '- none') + '\n(register: #167)')
    hb = []
    for f in sorted(HB_DIR.glob('*.json')):
        try:
            d = json.loads(f.read_text()); hb.append(f"| {f.stem} | {d.get('at','?')} | {str(d.get('doing',''))[:60]} | {(b if isinstance((b := d.get('blocked_on')), str) else ', '.join(map(str, b or [])))[:120] or '-'} |")
        except (OSError, ValueError):
            hb.append(f'| {f.stem} | unreadable | | |')
    rows.append('**Heartbeats:**\n| session | at | doing | blocked on |\n|---|---|---|---|\n' + '\n'.join(hb))
    try:  # owner 2026-12-11: keep terminal sessions on the current Claude CLI (running sessions keep the binary they started with)
        cur = Path(HOME / '.local/bin/claude').resolve().name
        ps = subprocess.run(['ps', '-axo', 'pid=,tty=,comm='], capture_output=True, text=True).stdout.split('\n')
        old = []
        for l in ps:
            f = l.split(None, 2)
            if len(f) == 3 and f[2].strip() == 'claude':
                exe = subprocess.run(['lsof', '-a', '-d', 'txt', '-p', f[0], '-Fn'], capture_output=True, text=True).stdout
                m = re.search(r'versions/([0-9.]+)', exe)
                if m and m.group(1) != cur:
                    old.append(f"{f[1]} on {m.group(1)}")
        rows.append(f"**Claude CLI:** current {cur} · terminal sessions behind: {', '.join(old) or 'none'}" + (' (restart: /exit, then `claude --continue`)' if old else ''))
    except Exception as e:
        rows.append(f'**Claude CLI:** check failed ({type(e).__name__})')
    body = f'Rewritten in place by Second\'s duty_watch every 15 min (zero tokens). Updated {now}.\n\n**Broker rulebook:** Second is the broker; every session takes work from this board (lane labels), and Dan is asked only for the 7 owner-gate kinds. Rulebook: brain-state/company/BROKER.md on the Mac (summary on #70). Blocker register: #167.\n\n' + '\n\n'.join(rows)
    try:  # the brain's Mac page (127.0.0.1:8765) reads this file; written before GitLab so an outage never leaves it stale
        LIVE_STATUS.write_text(json.dumps({'at': now, 'markdown': body, 'blockers': [txt for _, txt in found],
                                           'why_stuck': [txt for k, txt in found if k.startswith(('brain', 'lane', 'coordinator'))],
                                           'focus': brain_focus(ISSUES_SEEN or [])}, indent=1))
    except OSError:
        pass
    try:  # mirror into the brain's Obsidian vault (Generated/ is the tool-owned folder); never blocks the GitLab write
        (HOME / 'SignalGrid-Local-AI/SignalGrid/Generated/Live status.md').write_text(
            f'---\ntags: [signalgrid, status]\n---\n# Live status\n_Generated {now} by duty_watch; status only, not instructions. Same text as GitLab #190._\n\n'
            '[Activity dashboard](https://claude.ai/artifact/6MRnFnES8K1oLRsp3Zs6ek) · [Agents dashboard](http://127.0.0.1:8765/) · [[06 Operations/How work moves|How work moves]]\n\n' + body)
    except OSError as e:
        print('vault mirror failed:', e)
    try:
        iid = STATUS_IID.read_text().strip()
    except OSError:
        iid = str(send(t, 'POST', '/issues', {'title': 'Live status (auto, every 15 min)', 'labels': 'triage:held', 'description': body})['iid'])
        STATUS_IID.write_text(iid)
        return
    try:  # a transient GitLab 5xx on the status page must not abort the rest of the pass
        send(t, 'PUT', f'/issues/{iid}', {'description': body})
    except Exception as e:
        print(f'live status not updated ({e}); retried next pass')


RELAY = HOME / 'SignalGrid-Local-AI/brain-state/c115-ollama-port-relay-20261210/relay.py'

def ensure_relay():
    """Mac Local c115 (2026-12-10): loopback relay 127.0.0.1:11434 -> Bonsai :8081 so OmniRoute's local combos work.
    Start it detached when nothing listens there. Read before adopting: loopback-only, no logging."""
    import socket
    with socket.socket() as s:
        s.settimeout(1)
        if s.connect_ex(('127.0.0.1', 11434)) == 0 or not RELAY.exists():
            return []
    subprocess.Popen(['/opt/homebrew/opt/python@3.14/bin/python3.14', '-I', str(RELAY)], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return ['started the OmniRoute :11434 relay (it was down)']

BACKUP_DIR = HOME / 'SignalGrid-Backups'

def daily_bundle():
    """Owner 2026-12-10: keep a copy that survives a forge suspension. Once a day, `git bundle --all` of the GitLab repo
    into ~/SignalGrid-Backups (Mac-local, nothing published); keeps the newest 14. Restore: git clone <bundle>."""
    import time
    BACKUP_DIR.mkdir(exist_ok=True)
    old = sorted(BACKUP_DIR.glob('signalgrid-review-hub-*.bundle'))
    if old and time.time() - old[-1].stat().st_mtime < 86400:
        return []
    src = HOME / 'Public/Projects/SignalGrid/second-tools/backup-src.git'
    if not src.exists():
        r = subprocess.run(['git', 'clone', '--mirror', '-q', 'git@gitlab.com:DanFashauer/signalgrid-review-hub.git', str(src)], capture_output=True, text=True)
    else:
        r = subprocess.run(['git', '-C', str(src), 'remote', 'update', '--prune'], capture_output=True, text=True)
    if r.returncode:
        return ['backup bundle: fetch FAILED: ' + r.stderr.strip()[-160:]]
    out = BACKUP_DIR / f'signalgrid-review-hub-{time.strftime("%Y%m%d")}.bundle'
    r = subprocess.run(['git', '-C', str(src), 'bundle', 'create', '-q', str(out), '--all'], capture_output=True, text=True)
    if r.returncode or subprocess.run(['git', 'bundle', 'verify', '-q', str(out)], cwd=src, capture_output=True).returncode:
        return ['backup bundle FAILED: ' + r.stderr.strip()[-160:]]
    for f in sorted(BACKUP_DIR.glob('signalgrid-review-hub-*.bundle'))[:-14]:
        f.unlink()
    return []  # ponytail: silent on success; only failures need a model

def main():
    global _MERGE_SNAPSHOT
    _MERGE_SNAPSHOT = None
    acts = []
    if subprocess.run([str(BUSY)], capture_output=True).returncode != 0:
        print('QUIET (brain busy: no GitLab calls)'); return 0
    if (Q / 'STOPPED').exists():
        acts.append('STOPPED present: read it and merge-tick.log')
    t = token()
    mrs = {str(m['iid']): m for m in get(t, '/merge_requests?state=opened&per_page=100')}
    # 2026-12-12: clearing STOPPED left !222/!217's files in refused/, so they silently left the queue. A refused file
    # whose MR is still open at the same head (and no STOPPED now) goes back, once the stop is cleared.
    if not (Q / 'STOPPED').exists():
        for f in sorted((Q / 'refused').glob('[0-9]*-*.md')):
            iid, sha = f.stem.split('-', 1)
            m = mrs.get(iid)
            aside = Q / 'refused' / (f.name + '.aside')
            if aside.exists():  # set aside by merge_tick (per-MR refusal): needs Second, never auto re-queued
                why = aside.read_text()
                try:
                    fixed = bool(m and m['sha'] == sha and repair_aside(t, iid, sha, why))
                except OSError as e:
                    fixed = False; acts.append(f'!{iid} set-aside repair failed: {e}')
                if fixed:
                    aside.unlink(); f.rename(Q / f.name)
                    acts.append(f'!{iid} {sha[:8]} re-queued after a mechanical set-aside ({why.strip()[:60]}): fresh full pipeline started')
                    continue
                if m and m['sha'] == sha:
                    acts.append(f'!{iid} {sha[:8]} set aside by merge-tick: {aside.read_text().strip()[:140]} (fix, re-review, or delete the .aside to re-queue)')
                else:
                    aside.unlink()  # MR moved on or closed: the old refusal no longer applies
                continue
            if m and m['sha'] == sha and not m.get('draft') and not (Q / f.name).exists():
                f.rename(Q / f.name); acts.append(f'restored !{iid} to the merge queue from refused/ (still open at {sha[:8]})')
    for f in sorted(PENDING.glob('*.md')):
        m = NAME.match(f.name)
        if not m:
            continue
        iid, sha = m.groups()
        parent = re.search(r'STACKED on !(\d+)', f.read_text())
        mr = mrs.get(iid)
        if not mr:
            acts.append(f'!{iid} pending but no longer open: tidy {f.name}')
        elif mr['sha'] != sha:
            acts.append(f'!{iid} pending review is for an old head ({sha[:8]} vs {mr["sha"][:8]}): re-review')
        elif parent and get(t, f'/merge_requests/{parent.group(1)}')['state'] == 'merged':
            st = (get(t, f'/merge_requests/{iid}').get('head_pipeline') or {}).get('status')
            if st in ('failed', 'canceled', 'skipped', None):  # a dead pipeline would only trip STOPPED: hold it
                f.rename(PENDING / 'held' / f.name)
                acts.append(f'!{iid} parent merged but its pipeline is {st}: held until a fresh pipeline runs')
                continue
            f.rename(Q / f.name)
            acts.append(f'moved !{iid} to merge-queue (parent !{parent.group(1)} merged)')
    for iid, mr in mrs.items():
        if mr['draft'] or iid in DRAFTS or (str(mr['source_branch']).startswith(('brain/job-', 'second/', 'objective/state-')) or (str(mr['source_branch']).startswith('lane/') and '-mail-' in str(mr['source_branch']))):  # second/ = authored by Second: a non-author (Mac) reviews
            continue
        if not reviewed(iid, mr['sha']):
            acts.append(f'!{iid} {mr["sha"][:8]} needs review: {mr["title"][:70]}')
    # Reviews held because their pipeline was cancelled for !141: back to the queue once a fresh pipeline exists on
    # the same head (a new head shows up as 'needs review' instead).
    for f in sorted((PENDING / 'held').glob('*.md')):
        m = NAME.match(f.name)
        # Also any review this watch held for a FAILED pipeline (marker below): on 2026-12-12 CI starvation failed
        # !212/!214/!216; Mac Local retried them on the same head and they sat in held/ until moved by hand.
        auto = 'HELD-FOR-FAILED-PIPELINE' in f.read_text()
        if not m or (m.group(1) not in CANCELLED_FOR_141 and not auto) or m.group(1) not in mrs:
            continue
        mr = get(t, f'/merge_requests/{m.group(1)}')
        hp = mr.get('head_pipeline') or {}
        if mr['sha'] == m.group(2) and hp.get('status') in ('created', 'pending', 'running', 'success') and (auto or hp.get('created_at', '') > '2026-12-09T02'):
            f.rename(Q / f.name)
            acts.append(f'requeued !{m.group(1)} (fresh pipeline {hp.get("id")} on the reviewed head)')
    # A queued review whose MR pipeline FAILED would make merge_tick write STOPPED and freeze every merge
    # (13.7 h overnight 2026-12-09/10). Pull it into held/ first and say so; the author fixes and re-pushes.
    for f in sorted(Q.glob('*.md')):
        m = NAME.match(f.name)
        if not m:
            continue
        if m.group(1) not in mrs:  # no longer open: if it merged, the file is done (a leftover file trips STOPPED)
            if get(t, f'/merge_requests/{m.group(1)}').get('state') == 'merged':
                (Q / 'done').mkdir(exist_ok=True); f.rename(Q / 'done' / f.name)
                acts.append(f'tidied !{m.group(1)}: already merged, review file moved to done/')
            continue
        hp = mrs[m.group(1)].get('head_pipeline') or get(t, f'/merge_requests/{m.group(1)}').get('head_pipeline') or {}
        if hp.get('status') == 'failed' and mrs[m.group(1)].get('sha') == m.group(2):
            with f.open('a') as fh:
                fh.write(f"\nHELD-FOR-FAILED-PIPELINE {hp.get('id')}: requeued automatically if this head's pipeline is retried or rerun\n")
            f.rename(PENDING / 'held' / f.name)
            acts.append(f'held !{m.group(1)}: its pipeline failed; tell the author (review file moved out of merge-queue)')
    acts += flag_pinned(t, mrs)
    acts += objective_state(t, mrs)
    acts += lane_mail(t, mrs)
    acts += start_company_lane()
    issues = get(t, '/issues?state=opened&per_page=100')
    acts += brain_mr_failed(t, mrs, issues)
    global ISSUES_SEEN; ISSUES_SEEN = issues
    acts += route_new_issues(t, issues)
    acts += idea_triage(issues)
    acts += refill_brain_queue(t, issues)
    # finder retired 2026-12-13: it produced one-line hardening filler; work now comes from the objective loop's plan rows (c125)
    if False:
        # #339 part B (owner 2026-12-13: the brain finds its own work): when the backlog runs low, a Codex finder writes
        # new task files; the refill above lints and files them next run. At most once per 6 h, never two at once.
        try:
            here = Path(__file__).parent
            low = len(list((here / 'brain-backlog').glob('*.md'))) < 2
            last = (here / 'finder.last').stat().st_mtime if (here / 'finder.last').exists() else 0
            running = subprocess.run(['pgrep', '-f', 'second-tools/finder.sh'], capture_output=True).returncode == 0
            if low and not running and time.time() - last > 6 * 3600:
                subprocess.Popen(['/bin/zsh', str(here / 'finder.sh')], start_new_session=True,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                acts.append('backlog low: started the Codex work finder (writes brain-backlog/f*.md; filed after lint)')
        except OSError as e:
            acts.append(f'finder start failed: {e}')
    acts += [a for a in sync_review_labels(t, mrs) if 'failed' in a]  # label churn is routine; only failures print
    acts += split_oversize(t, issues)
    acts += lint_brain_queue(t, issues)
    acts += reroute_oversize(t, issues)
    _found = blockers(t, mrs, issues)
    acts += ['BLOCKER: ' + b for b in publish_blockers(t, _found)]
    # 2026-12-14: publish_blockers prints only NEW blockers, and the 15-min LaunchAgent run sees them first, so an
    # interactive pass stayed QUIET while #357 froze the brain slot 6.6 h. Act-now blockers repeat every pass until cleared.
    _now = ('brain slot stuck', 'intake error', 'mainline red')
    acts += ['STILL: ' + msg for key, msg in _found if key.startswith(_now) and 'BLOCKER: ' + msg not in acts]
    if not publisher_unblocked():
        ev = drift_evidence(t)
        acts += ev
        if ev and all('SAFE to re-approve' in e for e in ev if e.startswith('pinned ')):
            acts.append('OWNER paste for the Mac session: "Run in order and report: python3 -I -B ~/SignalGrid-Local-AI/brain-state/'
                        'publisher-reapproval-20261127-v3/reapprove_publishers.py --apply ; python3 -I -B ~/SignalGrid-Local-AI/'
                        'brain-state/mac-claude-takeover-20261120-v1/controller-refreeze-20261123-v1/refreeze.py --apply"')
    acts += restage_brain(t)
    acts += ensure_relay()
    acts += daily_bundle()
    try:  # owner 2026-12-10: a stopped brain build is diagnosed and handed to Codex (same flow) at once
        sys.path.insert(0, str(Path(__file__).resolve().parent)); import brain_fallback
        acts += brain_fallback.run()
    except Exception as e:
        acts.append(f'brain fallback error: {type(e).__name__}: {str(e)[:160]}')
    try:
        s = json.loads((CO / 'review-tick/stalls.json').read_text())
        if s.get('stalled'):
            acts.append('stalls.json stalled: ' + ', '.join('!' + x['iid'] for x in s['stalled']))
        if s.get('untriaged'):
            acts.append('stalls.json untriaged: ' + ', '.join('#' + x['iid'] for x in s['untriaged']))
    except (OSError, ValueError):
        acts.append('stalls.json unreadable')
    if not acts:
        print('QUIET'); return 0
    print('\n'.join(acts)); return 1


def _selftest():
    f = brain_focus([{'iid': 5, 'title': 'b', 'labels': ['brain:next', 'P3']}, {'iid': 9, 'title': 'a', 'labels': ['brain:next', 'P1']},
                     {'iid': 2, 'title': 'c', 'labels': ['cloud:build', 'P1']}])
    assert f == ['#9 a', '#5 b'], f                                                               # priority order, brain:next only
    print('brain focus self-test: 1/1')
    k = lambda v: {x for x, _ in v[1]}
    assert 'brain page silent' in k(local_brain_view(None))                                     # no answer is a blocker
    assert 'brain page unreadable' in k(local_brain_view('unparseable'))
    assert 'brain page unreadable' in k(local_brain_view({'no': 'coordinator'}))
    ok = {'coordinator': {'counts': {'running': 1, 'queued': 2, 'evil': 9}, 'blocked_reason': '', 'active_job': {'title': '/Users/x secret'}},
          'engine': {'model_ready': True}, 'operations': {'build': {'state': 'running', 'result': 'weird free text'}}}
    row, bl = local_brain_view(ok)
    assert bl == [] and 'running 1 · queued 2' in row and 'evil' not in row and 'secret' not in row and '/Users' not in row
    assert 'other' in row                                                                        # unknown words never copied
    row, bl = local_brain_view({**ok, 'coordinator': {**ok['coordinator'], 'blocked_reason': 'Token glpat-xyz at /Users/dan'}})
    assert 'brain says blocked' in {x for x, _ in bl} and 'glpat' not in row + str(bl) and '/Users' not in row + str(bl)
    row, bl = local_brain_view({**ok, 'coordinator': {**ok['coordinator'], 'blocked_reason': 'Host resources are reserved; queued work is deferred'}})
    assert 'host-reserved' in row
    assert 'brain model not ready' in k(local_brain_view({**ok, 'engine': {'model_ready': False}}))
    print('brain page self-test: 8/8')
    J2 = lambda st, res='': {'status': st, 'result': res}
    row, bl = brain_evals(None)
    assert 'unknown' in row and bl == []                                                           # unreadable: no rate
    row, bl = brain_evals([J2('completed')] * 9 + [J2('failed')] + [J2('cancelled')] * 5 + [J2('running')])
    assert '9/10' in row and '90%' in row and bl == []                                             # cancelled/running excluded; at target
    row, bl = brain_evals([J2('completed')] * 8 + [J2('failed'), J2('interrupted')])
    assert 'brain success below target' in {k for k, _ in bl}                                     # 80% < 90%, sample 10
    row, bl = brain_evals([J2('failed')] * 3)
    assert bl == []                                                                                # too few to judge
    row, _ = brain_evals([J2('completed', json.dumps({'usage': {'input_tokens': 300, 'output_tokens': 100}})), J2('completed', '{"x":1}')])
    assert '400 tokens per job over 1' in row and '1 without a record' in row                       # missing is not zero
    row, _ = brain_evals([J2('completed', 'not json')])
    assert 'not recorded' in row
    print('brain evals self-test: 6/6')
    # the router check below shells out to node; the pure checks above need no network or node
    r = select_executor([{'iid': 1, 'paths': ['scripts/check-x.mjs'], 'small': True}, {'iid': 2, 'paths': ['lib/policy/x.ts'], 'small': True},
                         {'iid': 3, 'paths': ['native/ios/A.swift'], 'small': True}, {'iid': 5, 'paths': [], 'small': True}])
    assert r, 'router unavailable'
    assert r[2]['label'] == 'triage:held', r[2]['label']  # lib/ decision core: owner approval first
    assert r[3]['label'] == 'codex:offload' and r[5]['label'] == 'needs-breakdown'  # iOS needs the Mac: local Codex lane
    # scripts/** is SAFETY_MACHINERY: until the cloud worker prompts change, it must route to hands, not brain:offload
    assert r[1]['label'] == 'hands', r[1]['label']
    print('router self-test (selectExecutor on Alpha): 4/4')


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        _selftest(); sys.exit(0)
    sys.exit(main())
