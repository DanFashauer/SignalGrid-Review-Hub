#!/usr/bin/env python3
"""preflight-watch: run the quick preflight on fresh origin/SignalGrid_Alpha and keep its result where
everyone can see it. GitLab CI never runs preflight, so a mainline break (#140: the suspended GitHub repo)
went unnoticed. Mac's mac-vm MR job covers MRs; this covers mainline drift with no diff behind it.

One run per new Alpha head at most every 8 h (or every 24 h on the same head), only when the brain is idle and no CI job holds the Mac.
Writes preflight-watch/status.json (what the brain and sessions read) and, on a change of state only,
opens/updates/closes one GitLab issue and posts one line on #70 (what the Mac steward reads).
"""
import json, os, re, subprocess, sys, threading, time, urllib.parse, urllib.request
from datetime import datetime, timezone
from pathlib import Path

BS = Path.home() / 'SignalGrid-Local-AI/brain-state'
HOME = BS / 'company/preflight-watch'
STATUS, LOGF, PAUSE = HOME / 'status.json', HOME / 'preflight-watch.log', HOME / 'PAUSE'  # any session may create PAUSE (e.g. during a brain install)
TREE = HOME / 'mainline'
REPO = Path.home() / 'Public/Projects/SignalGrid/SignalGrid-Review-Hub'
BUSY = BS / 'gitlab-runner/busy.json'
BRAIN_BUSY = Path.home() / 'Public/Projects/SignalGrid/second-tools/brain_busy.sh'
API = 'https://gitlab.com/api/v4/projects/89699548'
TITLE = 'Preflight fails on SignalGrid_Alpha'
STEWARD_ISSUE = 70
RERUN_AFTER = 24 * 3600
MIN_GAP = 8 * 3600   # a quick preflight takes ~42 min here and holds the Mac; at most 3 runs a day
TIMEOUT = 120 * 60   # 42 min alone; a CI job sharing the Mac pushed one past 75 min (2026-12-07)
RETRY_INCONCLUSIVE = 2 * 3600
RED_GAP = 1 * 3600   # a RED for an old head must not stand on the board for MIN_GAP after mainline moved (2026-12-16: 7 h)
ME = 'preflight-watch'


def now():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def log(m):
    HOME.mkdir(parents=True, exist_ok=True)
    with LOGF.open('a') as f:
        f.write(f'{now()} {m}\n')


def git(*a, cwd=REPO):
    return subprocess.run(['git', *a], cwd=cwd, capture_output=True, text=True, timeout=600)


def token():
    r = subprocess.run(['git', 'credential', 'fill'], capture_output=True, text=True, timeout=60,
                       input='protocol=https\nhost=gitlab.com\npath=DanFashauer/signalgrid-review-hub.git\n\n',
                       env={**os.environ, 'GIT_TERMINAL_PROMPT': '0'})
    m = re.search(r'^password=(.+)$', r.stdout, re.M)
    if not m:
        raise RuntimeError('no GitLab credential')
    return m.group(1)


def api(method, path, data=None):
    body = urllib.parse.urlencode(data).encode() if data else None
    req = urllib.request.Request(API + path, data=body, method=method, headers={'PRIVATE-TOKEN': token()})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def busy_fresh():
    try:
        return time.time() - BUSY.stat().st_mtime < 30 * 60
    except FileNotFoundError:
        return False


def brain_idle():
    r = subprocess.run([str(BRAIN_BUSY)], capture_output=True, text=True, timeout=60)
    return r.returncode == 0 and r.stdout.strip().endswith('IDLE')


def failed_step(out):
    """The step preflight stopped on: the last '▶ name … FAILED' line, else its 'Preflight FAILED at: name.' line, else None."""
    hit = None
    for line in out.splitlines():
        m = re.match(r'^▶ (.+?) … FAILED', line)  # NOT VERIFIED / INCONCLUSIVE do not fail preflight
        if m:
            hit = m.group(1)
    if hit is None:
        for line in out.splitlines():
            m = re.match(r'^Preflight (?:slice \S+ )?FAILED at: (.+?)\.(?:\s|$)', line.strip())
            if m:
                hit = m.group(1)
    return hit


INCONCLUSIVE_EXITS = (3, 124)  # 3: preflight's own "NOT PASSED, nothing failed" (a starved host); 124: our timeout


def verdict(code, out):
    """(ok, failed_step). ok is True only on exit 0, None when the run proved nothing either way, False otherwise.
    A red always names something: the step, or the bare exit code (2026-12-17: the board read "RED at None"
    for an exit-3 inconclusive run on a starved Mac, a false red that no step could explain)."""
    if code == 0:
        return True, None
    if code in INCONCLUSIVE_EXITS:
        return None, None
    return False, failed_step(out) or f'exit {code}, no step named (see the tail)'


def decide(prev, sha, t):
    """Run on a new head once MIN_GAP has passed since the last run, or on any head after RERUN_AFTER."""
    if not prev:
        return True
    age = t - prev.get('epoch', 0)
    if 'ok' in prev and prev['ok'] is None:  # inconclusive (timed out): try again sooner, it says nothing about mainline
        return age >= RETRY_INCONCLUSIVE
    if prev.get('ok') is False and prev.get('sha') != sha:  # mainline moved past a red result: check the new tip soon
        return age >= RED_GAP
    return age >= RERUN_AFTER or (prev.get('sha') != sha and age >= MIN_GAP)


def run_preflight():
    """Hold the Mac the way a CI job does (the brain defers claims while busy.json is fresh)."""
    BUSY.write_text(json.dumps({'job': ME, 'pid': os.getpid(), 'started': now()}) + '\n')
    stop = threading.Event()
    def refresh():
        # Stop once the marker is not ours: a CI job's prepare overwrites it and its cleanup deletes it.
        while not stop.wait(300):
            try:
                if ME not in BUSY.read_text(errors='ignore'):
                    return
                BUSY.touch()
            except OSError:
                return
    threading.Thread(target=refresh, daemon=True).start()
    env = {k: v for k, v in os.environ.items() if not k.startswith(('CI_', 'GITLAB_', 'GITHUB_'))}
    t0 = time.time()
    try:
        r = subprocess.run(['node', 'scripts/preflight.mjs', '--quick'], cwd=TREE, env=env,
                           capture_output=True, text=True, timeout=TIMEOUT)
        code, out = r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired as e:
        code, out = 124, ((e.stdout or b'').decode(errors='ignore') if isinstance(e.stdout, bytes) else (e.stdout or '')) + '\n[preflight-watch] timed out'
    finally:
        stop.set()
        try:
            if ME in BUSY.read_text(errors='ignore'):
                BUSY.unlink()
        except FileNotFoundError:
            pass
    return code, out, int(time.time() - t0)


def conclusive(prev):
    """The last real verdict: an inconclusive record carries the one before it, so it never erases a RED."""
    if not prev or prev.get('ok') is not None:
        return prev
    return prev.get('last')


def report(prev, cur):
    """GitLab only on a change of state (green->red, red->green, or a different failing step)."""
    if cur['ok'] is None:  # a timeout or an inconclusive run is not a verdict; never report it
        return
    prev = conclusive(prev)
    was_red, red = bool(prev) and prev.get('ok') is False, cur['ok'] is False
    if not red and prev and not was_red:  # no remembered verdict: an incident may still be open, so look
        return
    if red and was_red and prev.get('failed_step') == cur['failed_step']:
        return
    open_ = [i for i in api('GET', '/issues?state=opened&search=' + urllib.parse.quote(TITLE) + '&in=title')
             if i['title'].startswith(TITLE)]
    if not red and not was_red and not open_:
        return
    tail = '\n'.join(cur['tail'].splitlines()[-30:])
    if red:
        body = (f"Quick preflight on SignalGrid_Alpha `{cur['sha']}` stopped at **{cur['failed_step'] or 'exit ' + str(cur['exit'])}** "
                f"(exit {cur['exit']}, {cur['seconds']} s, {cur['finished']}).\n\n```\n{tail}\n```\n\n"
                "Posted by preflight-watch (Second). GitLab CI does not run preflight, so this is the only place a mainline "
                "break shows. Close it by merging a fix; the watch closes it itself on the next green run.")
        if open_:
            api('POST', f"/issues/{open_[0]['iid']}/notes", {'body': body})
            iid = open_[0]['iid']
        else:
            iid = api('POST', '/issues', {'title': f"{TITLE}: {cur['failed_step'] or 'exit ' + str(cur['exit'])}",
                                          'description': body})['iid']
        api('POST', f'/issues/{STEWARD_ISSUE}/notes',
            {'body': f"preflight-watch: mainline quick preflight is RED at `{cur['sha'][:8]}` ({cur['failed_step']}), see #{iid}."})
    else:
        for i in open_:
            api('POST', f"/issues/{i['iid']}/notes", {'body': f"Green again at `{cur['sha']}` ({cur['seconds']} s). Closing."})
            api('PUT', f"/issues/{i['iid']}", {'state_event': 'close'})
        api('POST', f'/issues/{STEWARD_ISSUE}/notes',
            {'body': f"preflight-watch: mainline quick preflight is green again at `{cur['sha'][:8]}`."})


def main():
    HOME.mkdir(parents=True, exist_ok=True)
    prev = json.loads(STATUS.read_text()) if STATUS.exists() else None
    if git('fetch', '-q', 'origin', 'SignalGrid_Alpha').returncode:
        return log('fetch failed')
    sha = git('rev-parse', 'origin/SignalGrid_Alpha').stdout.strip()
    if not decide(prev, sha, time.time()):
        return
    if PAUSE.exists():
        return log(f'skip {sha[:8]}: PAUSE present')
    if not brain_idle() or busy_fresh():
        return log(f'skip {sha[:8]}: brain busy or a CI job holds the Mac')
    if TREE.exists():
        r = git('checkout', '-q', '--detach', '--force', sha, cwd=TREE)
    else:
        r = git('worktree', 'add', '-q', '--detach', str(TREE), sha)
    if r.returncode:
        return log(f'worktree failed: {r.stderr.strip()[:200]}')
    git('clean', '-qfdx', '-e', 'node_modules', cwd=TREE)
    # A pnpm workspace: every package has its own node_modules, so install for real (store hardlinks, offline first).
    inst = subprocess.run(['pnpm', 'install', '--frozen-lockfile', '--prefer-offline'], cwd=TREE,
                          capture_output=True, text=True, timeout=1200)
    if inst.returncode:
        return log(f'pnpm install failed: {(inst.stderr or inst.stdout).strip()[-300:]}')
    code, out, secs = run_preflight()
    ok, step = verdict(code, out)
    cur = {'sha': sha, 'ok': ok, 'exit': code, 'failed_step': step,
           'seconds': secs, 'finished': now(), 'epoch': int(time.time()), 'tail': '\n'.join(out.splitlines()[-40:])}
    last = conclusive(prev)
    if ok is None and last:
        cur['last'] = {k: last.get(k) for k in ('sha', 'ok', 'failed_step')}
    STATUS.write_text(json.dumps(cur, indent=1) + '\n')
    log(f"{sha[:8]} {({True: 'GREEN', False: 'RED', None: 'INCONCLUSIVE'})[ok]} exit={code} step={cur['failed_step']} {secs}s")
    try:
        report(prev, cur)
    except Exception as e:  # the status file is the record; GitLab is best effort and retried on the next change
        log(f'gitlab report failed: {e}')


if __name__ == '__main__':
    sys.exit(main())
