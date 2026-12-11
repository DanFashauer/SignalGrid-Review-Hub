#!/usr/bin/env python3
"""Second's duty watch: the zero-token half of the hourly pass (owner 2026-12-08: cheapest tool per task,
scripts over model polling). Prints QUIET (exit 0) when nothing needs a model, else one line per action
(exit 1). Mechanical step done here: a stacked review waiting in pending-queue/ whose parent MR merged moves
to merge-queue/ when the stacked MR's head is still the reviewed sha. Never prints the token."""
import hashlib, json, re, subprocess, sys, urllib.parse, urllib.request
from pathlib import Path

HOME = Path.home()
CO = HOME / 'SignalGrid-Local-AI/brain-state/company'
Q, PENDING = CO / 'merge-queue', HOME / 'Public/Projects/SignalGrid/second-tools/pending-queue'
BUSY = HOME / 'Public/Projects/SignalGrid/second-tools/brain_busy.sh'
API = 'https://gitlab.com/api/v4/projects/89699548'
NAME = re.compile(r'(\d+)-([0-9a-f]{40})\.md$')
DRAFTS = {'10', '11', '66', '67'}  # standing holds, untouched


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
               'codex:offload', 'needs-breakdown'}
ROUTER_SINCE = '2026-12-08T22:30:00'
CODEX_ENABLED = False      # flip on when Codex is back (owner: 10 Dec); then routine cloud builds alternate to Codex
BRAIN_DIRS = re.compile(r'^artifacts/signalgrid-(app|desktop|mobile-pwa)/src/')
MAC_HINT = re.compile(r'\b(xcode|simulator|iphone|ipad|swift build|swift test|live mac|signalgrid-mcp|keychain|'
                      r'launchagent|bonsai|signalgrid-local-ai|brain runtime|posture read)\b', re.I)


def declared(desc):
    m = re.search(r'##\s*Declared paths(.*?)(\n##\s|\Z)', desc or '', re.S | re.I)
    return re.findall(r'`([\w./*{},-]+/[\w./*{},-]+)`', m.group(1)) if m else []


def lane_for(issue, brain_queue_len, weak_areas=()):
    """(lane label, model, why). Pure: tested in __main__."""
    desc, title = issue.get('description') or '', issue.get('title') or ''
    paths, labels = declared(desc), set(issue.get('labels') or [])
    if any(p.startswith('native/') for p in paths) or MAC_HINT.search(title + ' ' + desc[:1500]):
        return ('hands', 'sonnet', 'needs the Mac itself (Xcode, the simulator, a live Mac reading or the private brain workspace)')
    if 'needs-breakdown' in labels or not paths:
        return ('needs-breakdown', 'sonnet', 'no declared paths yet, so it is not buildable: break it into slices first')
    area = '/'.join(sorted(paths)[0].split('/')[:2])
    small = len(paths) <= 3 and re.search(r'##\s*Acceptance', desc, re.I)
    if small and all(BRAIN_DIRS.match(p) for p in paths) and area not in weak_areas and brain_queue_len < 4:
        return ('brain:next', 'bonsai', 'small, diff-checkable task in folders the brain may edit; local, no cloud cost')
    cloud = 'codex:offload' if CODEX_ENABLED else 'brain:offload'
    if any(p.startswith(('lib/', 'artifacts/api-server/')) for p in paths):
        return (cloud, 'opus', 'decision path: needs judgment and a DR-061 executed counterexample at review')
    if any(p.startswith(('scripts/', '.gitlab-ci')) for p in paths):
        return (cloud, 'sonnet', 'gates, scripts or CI: a build-and-test task')
    if all(p.startswith('docs/') or p.endswith('.md') for p in paths):
        return (cloud, 'haiku', 'docs only: mechanical')
    return (cloud, 'sonnet', 'ordinary build outside the brain folders')


SKILLS = {  # interim, until the Mac's task-routing.json carries skills[]/agents[] per kind
    ('brain:offload', 'opus'): 'adversarial-tester, security-review',
    ('brain:offload', 'sonnet'): 'temper, adversarial-tester',
    ('brain:offload', 'haiku'): 'none',
    ('hands', 'sonnet'): 'run (simulator/Xcode)',
    ('brain:next', 'bonsai'): 'none',
}


def route_new_issues(t, issues):
    """Label each open issue that has no lane yet, with a note naming the lane, model and reason. It only adds
    labels; it never relabels an issue a person or session already routed."""
    try:
        weak = {a for a, r in json.loads((HOME / 'Public/Projects/SignalGrid/second-tools/capability-ledger.json').read_text()).items()
                if r.get('failed', 0) >= 2 and r.get('landed', 0) == 0}
    except (OSError, ValueError):
        weak = set()
    queue = sum(1 for i in issues if {'brain:next', 'brain:ready'} & set(i.get('labels') or []))
    out = []
    for i in issues:
        labels = set(i.get('labels') or [])
        if labels & LANE_LABELS or i.get('iid') in (116, 167, 130, 26, 70) or 'session work' in (i.get('title') or '').lower():
            continue
        # Long-standing plans and epics with no declared paths are already tracked by hand; route only issues that
        # declare paths, or anything filed after the router went live.
        if not declared(i.get('description')) and (i.get('created_at') or '') < ROUTER_SINCE:
            continue
        lane, model, why = lane_for(i, queue, weak)
        send(t, 'PUT', f"/issues/{i['iid']}", {'add_labels': lane})
        skills = SKILLS.get((lane, model), 'none')
        send(t, 'POST', f"/issues/{i['iid']}/notes", {'body': f"Second (lane router): **{lane}**, model **{model}**, skills/agents **{skills}**. Why: {why}. Same checks, review and merge queue on every lane."})
        if lane == 'brain:next':
            queue += 1
        out.append(f"routed #{i['iid']} -> {lane} ({model})")
    return out


HELD_FOR_PUBLISHER = '166'      # staged task held while publishing was blocked (2026-12-08)
REFILE_AFTER_PUBLISHER = '144'  # built once by stalled job 6073bd67; consumed, so re-filed under a new number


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
# This zero-token script is NOT a session: it writes its own file, marked writer=duty_watch, so its tick never
# overwrites or stands in for Second's session heartbeat (second.json). DR-072: on 2026-12-11 every session was
# stale while this tick kept the dashboard looking alive. scripts/mac/local-brain/coordinator-watchdog.mjs reads it.
HEARTBEAT = HB_DIR / 'duty_watch.json'
COORDINATOR_HB = HB_DIR / 'second.json'
COORDINATOR_STALE_MIN = 45
LIVE_STATUS = HOME / 'Public/Projects/SignalGrid/second-tools/live-status.json'   # read by the brain's Mac page
STATUS_IID = HOME / 'Public/Projects/SignalGrid/second-tools/live-status-iid.txt'
MARK_A, MARK_B = '<!-- live-blockers:start -->', '<!-- live-blockers:end -->'


def age_min(p):
    import time
    try:
        return (time.time() - p.stat().st_mtime) / 60
    except OSError:
        return None


def blockers(t, mrs, issues):
    """[(key, text)] for each live blocker. Pure over its inputs except file ages (thresholds are the ceilings)."""
    out, queued = [], [p for p in Q.glob('*.md') if NAME.match(p.name)]
    checks = [  # (file, minutes, who owns it, what it means)
        (Q / 'merge-tick.log', 20, 'Mac Local', 'merge-tick silent'),
        (CO / 'review-tick/state.json', 45, 'Second', 'review-tick silent'),
        (CO / 'preflight-watch/status.json', 240, 'Mac Local', 'mainline preflight watch silent'),
    ]
    for f, lim, who, what in checks:
        a = age_min(f)
        if a is None or a > lim:
            out.append((what, f"{what} ({'missing' if a is None else f'{a:.0f} min'}; owner {who})"))
    runner = age_min(HOME / 'SignalGrid-Local-AI/brain-state/gitlab-runner/jobs.log')
    if queued and runner is not None and runner > 100:
        out.append(('runner idle', f'CI runner has finished no job for {runner:.0f} min with {len(queued)} MRs queued (owner Mac Local)'))
    try:
        last = max(l[:20] for l in (Q / 'merge-tick.log').read_text().splitlines() if ' merged: ' in l)
        import datetime
        h = (datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(last.replace('Z', '+00:00'))).total_seconds() / 3600
        if queued and h > 3:
            out.append(('no merges', f'nothing merged for {h:.1f} h with {len(queued)} MRs queued: CI throughput (#186, !137, !141)'))
    except (OSError, ValueError):
        pass
    lab = lambda i: set(i.get('labels') or [])
    if not any('brain:next' in lab(i) for i in issues):
        out.append(('brain queue empty', 'no brain:next task staged: Second restocks 2-4'))
    offload = [i for i in issues if 'brain:offload' in lab(i)]
    cloud_mrs = [m for m in mrs.values() if str(m['source_branch']).startswith('claude/offload')]
    if offload and not cloud_mrs:
        newest = max((m['created_at'] for m in mrs.values()), default='')
        out.append(('cloud lane silent', f'{len(offload)} brain:offload tasks and no open cloud-worker MR (claude/offload-*): check the :07/:37 workers'))
    import datetime, time
    for hb in sorted(HB_DIR.glob('*.json')):
        a = age_min(hb)
        if hb.stem != 'duty_watch' and a is not None and a > 120:
            out.append((f'hb {hb.stem}', f'session {hb.stem} heartbeat {a/60:.1f} h old: check that session'))
    out += brain_health(brain_jobs(), lanes_out())
    out += local_brain_view(local_brain())[1]
    out += brain_evals(brain_jobs())[1]
    c = coordinator_state()
    if c[0] != 'live':
        out.append(('coordinator', f'coordinator (Second) {c[0]}: {c[1]}; nothing routes while it is dark (cloud lane may take over: coordinator-watchdog.mjs)'))
    if (Q / 'STOPPED').exists():
        out.append(('STOPPED', 'merge queue STOPPED: Second reads merge-tick.log, fixes, clears'))
    return out


BRAIN_STUCK_MIN = 60   # a running job with no update for this long is stuck, not building
SECRETISH = re.compile(r'(glpat-|gldt-|sk-|ghp_|github_pat_|xox[bp]-)[A-Za-z0-9_\-]+')


def brain_jobs():
    """Recent autonomy jobs as dicts, newest update first; None when the database cannot be read (unknown, never healthy)."""
    import sqlite3
    try:
        db = sqlite3.connect(f"file:{HOME}/SignalGrid-Local-AI/brain-state/autonomy.sqlite3?mode=ro&immutable=1", uri=True)
        cols = ('kind', 'status', 'title', 'result', 'updated_at')
        return [dict(zip(cols, r)) for r in db.execute(
            "select kind, status, title, result, updated_at from autonomy_jobs order by updated_at desc limit 40").fetchall()]
    except Exception:
        return None


def lanes_out():
    """{lane: until} for each provider lane marked unavailable (usage limit); None when unreadable."""
    try:
        d = json.loads((HOME / 'SignalGrid-Local-AI/brain-state/lane-status.json').read_text())
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        return None
    return {k: v.get('until', '?') for k, v in d.items() if isinstance(v, dict) and not v.get('available', True)}


def _short(x, n=90):
    """One line, no home path, no token-shaped strings: this text is posted to GitLab."""
    x = SECRETISH.sub('[redacted]', str(x or '').replace(str(HOME), '~'))
    return ' '.join(x.split())[:n]


def brain_health(jobs, out_lanes, now=None):
    """[(key, text)]: WHY the brain is stuck or blocked, from its own job table. Pure given now (UTC datetime).
    Unreadable state is a blocker of its own: unknown is never reported as healthy."""
    import datetime
    now = now or datetime.datetime.now(datetime.timezone.utc)
    out = []
    if jobs is None:
        out.append(('brain unreadable', 'brain job table unreadable: brain state unknown (owner Mac Local)'))
        jobs = []
    if out_lanes is None:
        out.append(('lanes unreadable', 'lane-status.json unreadable: usage-limit state unknown'))
    for lane, until in sorted((out_lanes or {}).items()):
        out.append((f'lane out {lane}', f'{lane} lane out until {until} (usage limit): its work hands off to the other provider, same flow (DR-072)'))

    def age(j):
        try:
            t = datetime.datetime.fromisoformat(str(j['updated_at']).replace('Z', '+00:00'))
            t = t if t.tzinfo else t.replace(tzinfo=datetime.timezone.utc)
            return (now - t).total_seconds() / 60
        except (TypeError, ValueError):
            return None
    for j in jobs:
        if j['status'] == 'running':
            a = age(j)
            if a is None or a > BRAIN_STUCK_MIN:
                out.append(('brain stuck', f"brain {j['kind']} job running with no progress for {'unknown' if a is None else f'{a:.0f} min'}: "
                            f"{_short(j['title'], 60)} (Second reads its log; DR-072 hands it off)"))
                break
    done = [j for j in jobs if j['status'] not in ('running', 'queued', 'review')][:3]
    if len(done) == 3 and all(j['status'] == 'failed' for j in done):
        out.append(('brain failing', f"last 3 brain jobs failed; latest: {_short(done[0]['title'], 50)}: {_short(done[0]['result'])}"))
    if any(j['status'] == 'queued' for j in jobs) and not any(j['status'] == 'running' for j in jobs):
        a = min((x for x in map(age, jobs) if x is not None), default=None)
        if a is None or a > BRAIN_STUCK_MIN:
            out.append(('brain idle with queue', f"brain has queued jobs and none running; last activity {'unknown' if a is None else f'{a:.0f} min ago'}"))
    return out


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
        raw = op.open(LOCAL_BRAIN_URL, timeout=3).read(4_000_001)
    except Exception:
        return None
    try:
        b = json.loads(raw[:4_000_000].decode('utf-8', 'replace'))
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


def coordinator_state():
    """('live'|'coordinator_stale'|'unknown', why) from Second's own session heartbeat. This script's tick never counts."""
    try:
        d = json.loads(COORDINATOR_HB.read_text())
    except FileNotFoundError:
        return ('coordinator_stale', 'no session heartbeat (only the status script ticks)')
    except (OSError, ValueError):
        return ('unknown', 'session heartbeat unreadable')
    if not isinstance(d, dict) or d.get('writer') == 'duty_watch' or str(d.get('doing', '')).startswith('duty_watch'):
        return ('coordinator_stale', 'no session heartbeat (only the status script ticks)')
    a = age_min(COORDINATOR_HB)
    if a is None:
        return ('unknown', 'session heartbeat age unreadable')
    if a > COORDINATOR_STALE_MIN:
        return ('coordinator_stale', f'session heartbeat {a:.0f} min old (bound {COORDINATOR_STALE_MIN})')
    return ('live', f'session heartbeat {a:.0f} min old')


def publish_blockers(t, found, issues=None):
    """Write blockers.json + heartbeat; update #167's live block when the set changed. Returns the new ones."""
    import datetime
    now = f'{datetime.datetime.now(datetime.timezone.utc):%Y-%m-%dT%H:%MZ}'
    HB_DIR.mkdir(parents=True, exist_ok=True)
    HEARTBEAT.write_text(json.dumps({'at': now, 'writer': 'duty_watch', 'doing': 'duty_watch: reviews, routing, blocker watch', 'blocked_on': [k for k, _ in found if k.startswith('hb ') is False][:5]}))
    try:
        prev = {k for k, _ in json.loads(BLOCKERS.read_text())['blockers']}
    except (OSError, ValueError, KeyError):
        prev = set()
    keys = {k for k, _ in found}
    BLOCKERS.write_text(json.dumps({'at': now, 'blockers': found}, indent=1))
    if keys != prev:
        body = '\n'.join(f'- {txt}' for _, txt in found) or '- none'
        block = f"{MARK_A}\n**Live blockers** (duty_watch, every 15 min; changed {now}):\n{body}\n{MARK_B}"
        desc = get(t, '/issues/167')['description'] or ''
        desc = re.sub(re.escape(MARK_A) + '.*?' + re.escape(MARK_B), block, desc, flags=re.S) if MARK_A in desc else block + '\n\n' + desc
        send(t, 'PUT', '/issues/167', {'description': desc})
    new = [txt for k, txt in found if k not in prev]
    if new:
        send(t, 'POST', '/issues/167/notes', {'body': 'duty_watch, new blocker(s):\n' + '\n'.join('- ' + x for x in new)})
    live_status(t, found, now, issues)
    return new


def live_status(t, found, now, issues=None):
    """Rewrite the Live status issue's description in place (no notes). No secrets, no home paths."""
    import sqlite3
    rows = []
    q = sorted(p.name.split('-')[0] for p in Q.glob('*.md') if NAME.match(p.name))
    try:
        last = max(l[:20] for l in (Q / 'merge-tick.log').read_text().splitlines() if ' merged: ' in l)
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
        db = sqlite3.connect(f"file:{HOME}/SignalGrid-Local-AI/brain-state/autonomy.sqlite3?mode=ro&immutable=1", uri=True)
        c = dict(db.execute("select status, count(*) from autonomy_jobs where status in ('running','queued','review') group by status").fetchall())
        act = db.execute("select kind, substr(title,1,70) from autonomy_jobs where status='running' order by created_at desc limit 1").fetchone()
        rows.append(f"**Brain:** running {c.get('running',0)} · queued {c.get('queued',0)} · review {c.get('review',0)}" + (f" · active: {act[0]} {act[1]}" if act else ''))
    except Exception:
        pass
    try:
        rows.append('**Lanes out:** ' + (', '.join(f"{k} until {v.get('until','?')}" for k, v in json.loads((HOME / 'SignalGrid-Local-AI/brain-state/lane-status.json').read_text()).items() if not v.get('available', True)) or 'none'))
    except (OSError, ValueError):
        pass
    c = coordinator_state()
    rows.append(f"**Coordinator (Second):** {c[0]} ({c[1]})")
    rows.append(local_brain_view(local_brain())[0])
    rows.append(brain_evals(brain_jobs())[0])
    if issues is not None:
        f = brain_focus(issues)
        rows.append('**Brain focus (next brain:next, by priority):**\n' + ('\n'.join('- ' + x for x in f) or '- none staged'))
    why = [txt for k, txt in found if k.startswith(('brain', 'lane', 'coordinator'))]
    rows.append('**Why the brain is stuck or blocked:**\n' + ('\n'.join('- ' + x for x in why) or '- nothing: it is working'))
    rows.append('**Open blockers:**\n' + ('\n'.join(f'- {x}' for _, x in found) or '- none') + '\n(register: #167)')
    hb = []
    for f in sorted(HB_DIR.glob('*.json')):
        try:
            d = json.loads(f.read_text()); hb.append(f"| {f.stem} | {d.get('at','?')} | {str(d.get('doing',''))[:60]} | {(b if isinstance((b := d.get('blocked_on')), str) else ', '.join(map(str, b or [])))[:120] or '-'} |")
        except (OSError, ValueError):
            hb.append(f'| {f.stem} | unreadable | | |')
    rows.append('**Heartbeats:**\n| session | at | doing | blocked on |\n|---|---|---|---|\n' + '\n'.join(hb))
    body = f'Rewritten in place by Second\'s duty_watch every 15 min (zero tokens). Updated {now}.\n\n' + '\n\n'.join(rows)
    # Owner 2026-12-11: the brain's Mac page (127.0.0.1:8765) shows the shared blockers too. It reads this file and
    # blockers.json locally; no GitLab call from the brain. Written before the GitLab update so a GitLab outage
    # never leaves the Mac page stale.
    try:
        LIVE_STATUS.write_text(json.dumps({'at': now, 'markdown': body, 'blockers': [txt for _, txt in found],
                                           'why_stuck': [txt for k, txt in found if k.startswith(('brain', 'lane', 'coordinator'))],
                                           'focus': brain_focus(issues) if issues is not None else []}, indent=1))
    except OSError:
        pass
    try:
        iid = STATUS_IID.read_text().strip()
    except OSError:
        iid = str(send(t, 'POST', '/issues', {'title': 'Live status (auto, every 15 min)', 'labels': 'triage:held', 'description': body})['iid'])
        STATUS_IID.write_text(iid)
        return
    send(t, 'PUT', f'/issues/{iid}', {'description': body})


def main():
    acts = []
    if subprocess.run([str(BUSY)], capture_output=True).returncode != 0:
        # Status-only pass: reviews and routing wait for the brain, but the dashboard does not. A job stuck in
        # 'running' keeps the brain "busy" forever, and that is exactly when #190 and #167 must still update.
        t = token()
        mrs = {str(m['iid']): m for m in get(t, '/merge_requests?state=opened&per_page=100')}
        issues = get(t, '/issues?state=opened&per_page=100')
        new = publish_blockers(t, blockers(t, mrs, issues), issues)
        print('\n'.join(['brain busy: status-only pass'] + ['BLOCKER: ' + b for b in new])); return 1 if new else 0
    if (Q / 'STOPPED').exists():
        acts.append('STOPPED present: read it and merge-tick.log')
    t = token()
    mrs = {str(m['iid']): m for m in get(t, '/merge_requests?state=opened&per_page=100')}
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
            f.rename(Q / f.name)
            acts.append(f'moved !{iid} to merge-queue (parent !{parent.group(1)} merged)')
    for iid, mr in mrs.items():
        if mr['draft'] or iid in DRAFTS or str(mr['source_branch']).startswith('brain/job-'):
            continue
        if not reviewed(iid, mr['sha']):
            acts.append(f'!{iid} {mr["sha"][:8]} needs review: {mr["title"][:70]}')
    acts += flag_pinned(t, mrs)
    issues = get(t, '/issues?state=opened&per_page=100')
    acts += route_new_issues(t, issues)
    acts += ['BLOCKER: ' + b for b in publish_blockers(t, blockers(t, mrs, issues), issues)]
    if not publisher_unblocked():
        ev = drift_evidence(t)
        acts += ev
        if ev and all('SAFE to re-approve' in e for e in ev if e.startswith('pinned ')):
            acts.append('OWNER paste for the Mac session: "Run in order and report: python3 -I -B ~/SignalGrid-Local-AI/brain-state/'
                        'publisher-reapproval-20261127-v3/reapprove_publishers.py --apply ; python3 -I -B ~/SignalGrid-Local-AI/'
                        'brain-state/mac-claude-takeover-20261120-v1/controller-refreeze-20261123-v1/refreeze.py --apply"')
    acts += restage_brain(t)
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
    D = lambda *p: '## Declared paths\n' + ''.join(f'- `{x}`\n' for x in p) + '\n## Acceptance criteria\n- x\n'
    assert lane_for({'description': D('artifacts/signalgrid-app/src/lib/a.test.ts')}, 1)[0] == 'brain:next'
    assert lane_for({'description': D('artifacts/signalgrid-app/src/lib/a.test.ts')}, 4)[0] == 'brain:offload'  # queue full
    assert lane_for({'description': D('artifacts/signalgrid-app/src/lib/a.test.ts')}, 1, {'artifacts/signalgrid-app'})[0] == 'brain:offload'
    assert lane_for({'description': D('native/ios/A.swift')}, 1)[0] == 'hands'
    assert lane_for({'description': D('lib/policy/x.ts')}, 1)[:2] == ('brain:offload', 'opus')
    assert lane_for({'description': D('scripts/check-x.mjs')}, 1)[:2] == ('brain:offload', 'sonnet')
    assert lane_for({'description': D('docs/a.md')}, 1)[:2] == ('brain:offload', 'haiku')
    assert lane_for({'description': 'no paths'}, 1)[0] == 'needs-breakdown'
    assert lane_for({'title': 'run on the simulator', 'description': D('docs/a.md')}, 1)[0] == 'hands'
    print('lane router self-test: 9/9')
    # DR-072: the coordinator is live only on its own session heartbeat; this script's tick never counts.
    import tempfile, os, time
    global COORDINATOR_HB
    keep = COORDINATOR_HB
    with tempfile.TemporaryDirectory() as d:
        COORDINATOR_HB = Path(d) / 'second.json'
        assert coordinator_state()[0] == 'coordinator_stale'                      # missing
        COORDINATOR_HB.write_text(json.dumps({'at': 'x', 'writer': 'duty_watch', 'doing': 'duty_watch: status'}))
        assert coordinator_state()[0] == 'coordinator_stale'                      # only the status script
        COORDINATOR_HB.write_text(json.dumps({'at': 'x', 'doing': 'routing'}))
        assert coordinator_state()[0] == 'live'                                   # a fresh session
        old = time.time() - 3 * 3600
        os.utime(COORDINATOR_HB, (old, old))
        assert coordinator_state()[0] == 'coordinator_stale'                      # an old session
        COORDINATOR_HB.write_text('{not json')
        assert coordinator_state()[0] == 'unknown'                                # unreadable is never live
    COORDINATOR_HB = keep
    print('coordinator state self-test: 5/5')
    import datetime
    now = datetime.datetime(2026, 12, 11, 12, 0, tzinfo=datetime.timezone.utc)
    J = lambda st, mins, title='t', result='': {'kind': 'build', 'status': st, 'title': title, 'result': result,
                                                'updated_at': (now - datetime.timedelta(minutes=mins)).isoformat()}
    keys = lambda r: {k for k, _ in r}
    assert brain_health([J('running', 5)], {}, now) == []                                         # healthy
    assert 'brain stuck' in keys(brain_health([J('running', 90)], {}, now))                       # stuck run
    assert 'brain stuck' in keys(brain_health([{**J('running', 1), 'updated_at': 'bad'}], {}, now))  # unknown age is not healthy
    r = brain_health([J('failed', 1, 'a', 'boom glpat-abcdef123'), J('failed', 2), J('failed', 3)], {}, now)
    assert 'brain failing' in keys(r) and 'glpat-' not in str(r)                                   # failing, token scrubbed
    assert 'brain failing' not in keys(brain_health([J('failed', 1), J('done', 2), J('failed', 3)], {}, now))
    assert 'brain unreadable' in keys(brain_health(None, {}, now))                                # unreadable is a blocker
    assert 'lane out claude' in keys(brain_health([], {'claude': '10:00Z'}, now))                 # usage limit shown
    assert 'brain idle with queue' in keys(brain_health([J('queued', 120)], {}, now))
    f = brain_focus([{'iid': 5, 'title': 'b', 'labels': ['brain:next', 'P3']}, {'iid': 9, 'title': 'a', 'labels': ['brain:next', 'P1']},
                     {'iid': 2, 'title': 'c', 'labels': ['cloud:build', 'P1']}])
    assert f == ['#9 a', '#5 b'], f                                                               # priority order, brain:next only
    print('brain health + focus self-test: 9/9')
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


if __name__ == '__main__':
    if '--self-test' in sys.argv:
        _selftest(); sys.exit(0)
    sys.exit(main())
