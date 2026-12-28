#!/usr/bin/env python3
"""preflight-watch: keep the state of the mainline where everyone can see it. Since 2026-12-22 (#770) it READS GitHub's own run of the full
gates, which happens on hosted machines after every push to the mainline (about 17 min). The local run held the Mac for 40 to 120 min and had
not finished green since 2026-12-20. `--native` still does that local run by hand, for a fault that only macOS shows.

The rest of this text describes --native: run the quick preflight on fresh origin/SignalGrid_Alpha and keep its result where
everyone can see it. GitLab CI never runs preflight, so a mainline break (#140: the suspended GitHub repo)
went unnoticed. Mac's mac-vm MR job covers MRs; this covers mainline drift with no diff behind it.

One run per new Alpha head at most every 3 h (never again on the same head; inconclusive runs retry), only when the brain is idle and no CI job holds the Mac.
Writes preflight-watch/status.json (what the brain and sessions read) and, on a change of state only,
opens/updates/closes one GitLab issue and posts one line on #70 (what the Mac steward reads).
"""
import importlib.util, json, os, re, signal, subprocess, sys, threading, time, urllib.parse, urllib.request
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
_tk = importlib.util.spec_from_file_location('tickets', Path.home() / 'Public/Projects/SignalGrid/second-tools/tickets.py'); tickets = importlib.util.module_from_spec(_tk); _tk.loader.exec_module(tickets)
TITLE = 'Preflight fails on SignalGrid_Alpha'
STEWARD_ISSUE = 70
RERUN_AFTER = 24 * 3600
MIN_GAP = 3 * 3600   # 8 h let a red mainline (!191, 2026-12-11) sit unseen; one run per new head every 3 h, still skips while the brain or CI holds the Mac
TIMEOUT = 120 * 60   # 42 min alone; a CI job sharing the Mac pushed one past 75 min (2026-12-07)
RETRY_INCONCLUSIVE = 2 * 3600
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
    if tickets.handles(path) and tickets.selected():
        return tickets.request(method, path, data)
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
    """The step preflight stopped on: the last '▶ name … FAILED' line, else None."""
    hit = None
    for line in out.splitlines():
        m = re.match(r'^▶ (.+?) … FAILED', line)  # NOT VERIFIED / INCONCLUSIVE do not fail preflight
        if m:
            hit = m.group(1)
    return hit


HOST_TIMEOUT = re.compile(r'spawnSync \S+ ETIMEDOUT|signal=SIGTERM error=spawnSync')


def step_cmd(name, tree):
    """The argv of preflight step `name`, read from the tree's preflight.mjs; None unless it is one plain literal list."""
    try:
        src = (tree / 'scripts/preflight.mjs').read_text()
    except OSError:
        return None
    m = re.search(r'name: ' + re.escape(json.dumps(name)) + r', cmd: (\[[^\]]*\])', src)
    try:
        argv = json.loads(m.group(1)) if m else None
    except ValueError:
        return None
    return argv if isinstance(argv, list) and argv and all(isinstance(a, str) for a in argv) else None


def host_flake(out, step, tree):
    """2026-12-21 (Mac sweep): a step killed by a host spawn timeout (git init SIGTERM, ETIMEDOUT on a swap-starved
    Mac) was reported RED at 9cf6f491 and passed on a rerun. Rerun that one step once: a pass makes the run
    INCONCLUSIVE (host), never green; anything else keeps it RED."""
    if not step:
        return False
    i = out.rfind('\n▶ ' + step + ' … FAILED')  # only the failed step's own block (its line up to the next step line)
    j = out.find('\n▶ ', i + 1) if i >= 0 else -1
    if i < 0 or not HOST_TIMEOUT.search(out[i:j if j > 0 else len(out)]):
        return False
    argv = step_cmd(step, tree)
    if not argv:
        return False
    env = {k: v for k, v in os.environ.items() if not k.startswith(('CI_', 'GITLAB_', 'GITHUB_'))}
    try:
        r = subprocess.run(argv, cwd=tree, env=env, capture_output=True, text=True, timeout=900)
    except (OSError, subprocess.TimeoutExpired):
        return False
    log(f'host-timeout rerun of {step!r}: exit {r.returncode}')
    return r.returncode == 0


def ci_waiting():
    """A runner job sitting in prepare.sh's idle wait means a merge request is queued for the Mac. MR checks outrank the
    mainline watch: on 2026-12-12 a 66-min quick preflight took the Mac at 04:41 while five MR pipelines waited, and
    every waiting job timed out (prepare's 50-min limit)."""
    return subprocess.run(['/usr/bin/pgrep', '-f', 'gitlab-runner/executor/prepare.sh'], capture_output=True).returncode == 0


def decide(prev, sha, t):
    """Run on a new head once MIN_GAP has passed since the last run, or on any head after RERUN_AFTER."""
    if not prev:
        return True
    age = t - prev.get('epoch', 0)
    if 'ok' in prev and prev['ok'] is None:  # inconclusive (timed out): try again sooner, it says nothing about mainline
        return age >= RETRY_INCONCLUSIVE
    # 2026-12-13 safety audit: a run holds the Mac up to ~2 h (7158 s), so never re-run an unchanged head on a timer.
    return prev.get('sha') != sha and age >= MIN_GAP



def brain_task_unclaimed():
    """True while review-tick's latest brain:ready promotion (over 2 min old) has no build job since: the brain is about
    to claim it, so a 85-min preflight must not take the Mac first (2026-12-16: #368 waited 22:44Z-01:56Z).
    Any read error = False, so the watcher is never blocked by a broken check."""
    try:
        lines = [l for l in (BS / 'company/review-tick/review-tick.log').read_text(errors='ignore').splitlines()
                 if ' promoted #' in l and '-> brain:ready' in l]
        if not lines:
            return False
        ts = lines[-1].split()[0]
        age = time.time() - datetime.strptime(ts, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc).timestamp()
        if age < 120 or age > 4 * 3600:              # past 4 h the brain is not coming for it; don't hold forever
            return False
        r = subprocess.run(['sqlite3', '-cmd', '.timeout 3000', '-cmd', 'PRAGMA query_only=1', str(BS / 'autonomy.sqlite3'),
                            f"select count(*) from autonomy_jobs where kind='build' and datetime(created_at) >= datetime('{ts[:-1]}')"],
                           capture_output=True, text=True, timeout=10)
        return r.returncode == 0 and r.stdout.strip() == '0'
    except Exception:
        return False

def build_queued():
    """A brain build job queued or waiting for review: the brain needs the Mac. Read error = False."""
    try:
        r = subprocess.run(['sqlite3', '-cmd', '.timeout 3000', '-cmd', 'PRAGMA query_only=1', str(BS / 'autonomy.sqlite3'),
                            "select count(*) from autonomy_jobs where kind='build' and status in ('queued','review_wait')"],
                           capture_output=True, text=True, timeout=10)
        return r.returncode == 0 and r.stdout.strip() not in ('', '0')
    except Exception:
        return False


def yield_reason():
    """Why a RUNNING watch must give the Mac back (2026-12-16: a 2 h run kept the brain host-reserved with its model
    unloaded; the start-time checks alone could not see work that arrived mid-run)."""
    if ci_waiting():
        return 'CI jobs are waiting for the Mac'
    if build_queued():
        return 'a brain build is queued'
    if brain_task_unclaimed():
        return 'a brain:ready task is waiting for the brain'
    return None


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
    outf = HOME / 'last-run.out'
    try:
        with open(outf, 'w') as fh:
            p = subprocess.Popen(['node', 'scripts/preflight.mjs', '--quick'], cwd=TREE, env=env, stdout=fh,
                                 stderr=subprocess.STDOUT, text=True, start_new_session=True)
            why, next_check = None, t0 + 60
            while p.poll() is None:
                if time.time() - t0 > TIMEOUT:
                    why = 'timed out'
                elif time.time() >= next_check:
                    next_check = time.time() + 60
                    try:
                        why = yield_reason()
                    except Exception:
                        why = None
                if why:
                    for sig, grace in ((signal.SIGTERM, 30), (signal.SIGKILL, 10)):
                        try:
                            os.killpg(p.pid, sig)
                        except ProcessLookupError:
                            break
                        try:
                            p.wait(grace); break
                        except subprocess.TimeoutExpired:
                            pass
                    break
                time.sleep(5)
        out = outf.read_text(errors='ignore')
        if why == 'timed out':
            code, out = 124, out + '\n[preflight-watch] timed out'
        elif why:
            code, out = 3, out + f'\n[preflight-watch] yielded the Mac: {why}'
            log(f'yielded mid-run after {int(time.time() - t0)}s: {why}')
        else:
            code = p.returncode
    finally:
        try:
            if p.poll() is None:
                os.killpg(p.pid, signal.SIGKILL)
        except (NameError, ProcessLookupError, OSError):
            pass
        stop.set()
        try:
            if ME in BUSY.read_text(errors='ignore'):
                BUSY.unlink()
        except FileNotFoundError:
            pass
    return code, out, int(time.time() - t0)


def report(prev, cur):
    """GitLab only on a change of state (green->red, red->green, or a different failing step)."""
    if cur['ok'] is None:  # a timeout is not a verdict; never report it
        return
    was_red, red = bool(prev) and prev.get('ok') is False, cur['ok'] is False
    if not red and not was_red:
        return
    if red and was_red and prev.get('failed_step') == cur['failed_step']:
        return
    open_ = [i for i in api('GET', '/issues?state=opened&search=' + urllib.parse.quote(TITLE) + '&in=title')
             if i['title'].startswith(TITLE)]
    tail = '\n'.join(cur['tail'].splitlines()[-30:])
    if red:
        body = (f"The gates on {'GitHub' if cur.get('source') == 'github' else 'local'} mainline `{cur['sha']}` stopped at **{cur['failed_step'] or 'exit ' + str(cur['exit'])}** "
                f"(exit {cur['exit']}, {cur['seconds']} s, {cur['finished']}).\n\n```\n{tail}\n```\n\n"
                "Posted by preflight-watch (Second). Close it by merging a fix;"
                " the watch closes it itself on the next green run.")
        if open_:
            api('POST', f"/issues/{open_[0]['iid']}/notes", {'body': body})
            iid = open_[0]['iid']
        else:
            iid = api('POST', '/issues', {'title': f"{TITLE}: {cur['failed_step'] or 'exit ' + str(cur['exit'])}",
                                          'description': body})['iid']
        api('POST', f'/issues/{STEWARD_ISSUE}/notes',
            {'body': f"preflight-watch: mainline is RED at `{cur['sha'][:8]}` ({cur['failed_step']}), see #{iid}."})
    else:
        for i in open_:
            api('POST', f"/issues/{i['iid']}/notes", {'body': f"Green again at `{cur['sha']}` ({cur['seconds']} s). Closing."})
            api('PUT', f"/issues/{i['iid']}", {'state_event': 'close'})
        api('POST', f'/issues/{STEWARD_ISSUE}/notes',
            {'body': f"preflight-watch: mainline is green again at `{cur['sha'][:8]}`."})


TOLD, NATIVE = HOME / 'reported.json', HOME / 'native-status.json'
GH, GH_REPO, WORKFLOW = '/opt/homebrew/bin/gh', 'DanFashauer/SignalGrid-Review-Hub', 'SignalGrid CI'


def gh_json(*a):
    r = subprocess.run([GH, *a], capture_output=True, text=True, timeout=120)
    if r.returncode:
        raise RuntimeError(f'gh exit {r.returncode}')
    return json.loads(r.stdout)


def newest_verdict(runs):
    """Pure: the newest finished push run that says something, or None. Cancelled and skipped runs say nothing about the code."""
    done = [x for x in runs or [] if x.get('event') == 'push' and x.get('status') == 'completed' and x.get('conclusion') in ('success', 'failure', 'timed_out', 'startup_failure')]
    return max(done, key=lambda x: x['createdAt'], default=None)


def only_heartbeats(files):
    """Pure: a push that changes nothing but heartbeats starts no gate run (the workflow ignores that folder), so the commit before it
    still speaks for the tip. An empty or unreadable list is not that."""
    return bool(files) and all(str(f).startswith('artifacts/agent-heartbeats/') for f in files)


def apple_view(run, jobs):
    """Pure: the Apple workflow, apart from the gates. A job that ended without one step never ran: GitHub had no free macOS machine
    (2026-12-21 and 12-22). That is "not run", never a failed test."""
    lost = [j['name'] for j in jobs if j.get('conclusion') in ('cancelled', 'failure', 'startup_failure', 'timed_out') and not j.get('steps')]
    bad = [j['name'] for j in jobs if j.get('conclusion') in ('failure', 'timed_out') and j.get('steps')]
    return {'sha': run['headSha'], 'ok': False if bad else None if lost or run['conclusion'] != 'success' else True, 'failed': bad, 'not_run': lost, 'finished': run['updatedAt'], 'id': run['databaseId'], 'attempt': run.get('attempt') or 1}


def apple(prev=None):
    """The newest Apple run on the mainline; jobs that never got a machine are asked for again, at most twice, each attempt once."""
    runs = [x for x in gh_json('run', 'list', '-R', GH_REPO, '--branch', 'SignalGrid_Alpha', '--workflow', 'ios-ci.yml', '--event', 'push', '--limit', '10', '--json',
                               'databaseId,status,conclusion,headSha,createdAt,updatedAt,attempt') if x['conclusion'] != 'skipped']
    if not runs:
        return None
    run = max(runs, key=lambda x: x['createdAt'])   # of any state: an older run is superseded and is never asked for again
    if run['status'] != 'completed':
        return prev
    a = apple_view(run, gh_json('run', 'view', str(run['databaseId']), '-R', GH_REPO, '--json', 'jobs')['jobs'])
    key, a['asked'] = f"{a['id']}/{a['attempt']}", (prev or {}).get('asked')
    if a['not_run'] and not a['failed'] and a['attempt'] < 3 and a['asked'] != key:
        a['asked'] = key   # also when refused, so a refusal is not repeated every pass
        r = subprocess.run([GH, 'run', 'rerun', str(a['id']), '-R', GH_REPO, '--failed'], capture_output=True, text=True, timeout=120)
        log(f"Apple run {a['id']}: {len(a['not_run'])} job(s) never got a machine; re-run {'requested' if r.returncode == 0 else 'refused'}")
    return a


def status_of(run, jobs, tip):
    """Pure: the same record the local run writes, so every reader keeps working, plus where it came from and GitHub's tip."""
    end, start = (datetime.strptime(run[k], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=timezone.utc) for k in ('updatedAt', 'startedAt'))
    ok = run['conclusion'] == 'success'
    bad = [j['name'] for j in jobs if j.get('conclusion') in ('failure', 'timed_out', 'startup_failure')]
    return {'sha': run['headSha'], 'ok': ok, 'exit': 0 if ok else 1, 'failed_step': None if ok else (bad or [run['conclusion']])[0], 'seconds': int((end - start).total_seconds()),
            'finished': run['updatedAt'], 'epoch': int(end.timestamp()), 'tail': f"GitHub run {run['url']}\n" + '\n'.join(f'failed: {b}' for b in bad), 'skipped_by_env': [], 'source': 'github', 'tip': tip}


def main():
    HOME.mkdir(parents=True, exist_ok=True)
    prev = json.loads(STATUS.read_text()) if STATUS.exists() else None
    try:
        run = newest_verdict(gh_json('run', 'list', '-R', GH_REPO, '--branch', 'SignalGrid_Alpha', '--workflow', WORKFLOW, '--event', 'push', '--limit', '30', '--json',
                                     'databaseId,event,status,conclusion,headSha,createdAt,startedAt,updatedAt,url'))
        tip = gh_json('api', f'repos/{GH_REPO}/commits/SignalGrid_Alpha')['sha']
        if not run:
            log('GitHub: no finished mainline run found'); return 1
        jobs = [] if run['conclusion'] == 'success' else gh_json('run', 'view', str(run['databaseId']), '-R', GH_REPO, '--json', 'jobs')['jobs']
        head = tip
        if tip != run['headSha']:
            d = gh_json('api', f"repos/{GH_REPO}/compare/{run['headSha']}...{tip}")
            if d.get('status') == 'ahead' and len(d.get('files') or []) < 300 and only_heartbeats([n for f in d.get('files') or [] for n in (f['filename'], f.get('previous_filename')) if n]):
                head = run['headSha']   # nothing the gates read has changed since
        cur = status_of(run, jobs, head)
    except Exception as e:
        log(f'GitHub unreadable: {type(e).__name__}; the last result stays'); return 1   # sentinel reports a job that keeps failing
    try:
        cur['apple'] = apple((prev or {}).get('apple'))
    except Exception as e:
        cur['apple'] = (prev or {}).get('apple'); log(f'Apple runs unreadable: {type(e).__name__}')
    tmp = STATUS.with_suffix('.tmp'); tmp.write_text(json.dumps(cur, indent=1) + '\n'); os.replace(tmp, STATUS)
    log(f"{cur['sha'][:8]} {'GREEN' if cur['ok'] else 'RED'} (GitHub) step={cur['failed_step']} {cur['seconds']}s tip={tip[:8]}")
    told = json.loads(TOLD.read_text()) if TOLD.exists() else prev   # what GitLab was last told; moves only after a report went through
    try:
        report(told, cur)
        TOLD.write_text(json.dumps({k: cur[k] for k in ('sha', 'ok', 'failed_step')}))
    except Exception as e:
        log(f'gitlab report failed, retried next pass: {type(e).__name__}'); return 1


def native():
    HOME.mkdir(parents=True, exist_ok=True)
    prev = json.loads(NATIVE.read_text()) if NATIVE.exists() else None
    if git('fetch', '-q', 'origin', 'SignalGrid_Alpha').returncode:
        return log('fetch failed')
    sha = git('rev-parse', 'origin/SignalGrid_Alpha').stdout.strip()
    if not decide(prev, sha, time.time()):
        return
    if PAUSE.exists():
        return log(f'skip {sha[:8]}: PAUSE present')
    if not brain_idle() or busy_fresh():
        return log(f'skip {sha[:8]}: brain busy or a CI job holds the Mac')
    if brain_task_unclaimed():
        return log(f'skip {sha[:8]}: a brain:ready task is waiting for the brain to claim it')
    if ci_waiting():
        return log(f'skip {sha[:8]}: CI jobs are waiting for the Mac (merge-request checks go first)')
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
    log(f'start {sha[:8]}')  # a run is silent for up to TIMEOUT; duty_watch reads this log's age (false 'silent' alarm 2026-12-20)
    code, out, secs = run_preflight()
    ok = None if code in (124, 3) else code == 0  # 3 = preflight INCONCLUSIVE (host-starved): says nothing about mainline
    if ok is False and host_flake(out, failed_step(out), TREE):
        ok, out = None, out + '\n[preflight-watch] INCONCLUSIVE (host): the failed step hit a host spawn timeout and passed on one rerun'
    cur = {'sha': sha, 'ok': ok, 'exit': code, 'failed_step': None if code == 0 else failed_step(out),
           'seconds': secs, 'finished': now(), 'epoch': int(time.time()), 'tail': '\n'.join(out.splitlines()[-40:]),
           # Gates that self-skipped for a missing env var (CI-liveness, DATABASE_URL proofs): named, never counted as green.
           'skipped_by_env': sorted({m.group(1).strip() for m in re.finditer(r'^\s*[–-] (.+?) \(SELF-SKIPPED', out, re.M)})}
    NATIVE.write_text(json.dumps(cur, indent=1) + '\n')   # its own record: hosted Linux says nothing about a macOS fault, so neither clears the other
    log(f"{sha[:8]} {({True: 'GREEN', False: 'RED', None: 'INCONCLUSIVE'})[ok]} exit={code} step={cur['failed_step']} {secs}s")
    print(f"native {sha[:8]}: {'green' if ok else 'red at ' + str(cur['failed_step']) if ok is False else 'inconclusive'}")


def _test():
    R = lambda c, at, **k: {'event': 'push', 'status': 'completed', 'conclusion': c, 'createdAt': at, 'startedAt': at, 'updatedAt': at[:11] + '23:00:00Z', 'headSha': at[-9:-1], 'url': 'u', **k}
    a, b = R('success', '2026-12-22T17:35:50Z'), R('failure', '2026-12-22T18:19:14Z')
    assert newest_verdict([a, b]) is b and newest_verdict([a, {**b, 'status': 'in_progress'}]) is a and newest_verdict([a, {**b, 'conclusion': 'cancelled'}]) is a
    assert newest_verdict([a, {**b, 'event': 'schedule'}]) is a and newest_verdict([]) is None and newest_verdict(None) is None
    g, f = status_of(a, [], 't'), status_of(b, [{'name': 'x', 'conclusion': 'success'}, {'name': 'Docs', 'conclusion': 'failure'}], 't')
    assert (g['ok'], g['failed_step'], g['exit']) == (True, None, 0) and (f['ok'], f['failed_step']) == (False, 'Docs') and status_of(b, [], 't')['failed_step'] == 'failure'
    assert {'sha', 'ok', 'exit', 'failed_step', 'seconds', 'finished', 'epoch', 'tail', 'skipped_by_env'} <= set(g)
    H = 'artifacts/agent-heartbeats/x.json'; assert only_heartbeats([H]) and not only_heartbeats([H, 'a.ts']) and not only_heartbeats([]) and not only_heartbeats(None)
    r = {'headSha': 's', 'conclusion': 'failure', 'updatedAt': 'u', 'databaseId': 1}; J = lambda n, c, k: {'name': n, 'conclusion': c, 'steps': [1] * k}
    v = apple_view(r, [J('a', 'success', 3), J('b', 'cancelled', 0)]); assert (v['ok'], v['not_run'], v['failed']) == (None, ['b'], [])
    v = apple_view(r, [J('a', 'failure', 3), J('b', 'cancelled', 0)]); assert (v['ok'], v['failed']) == (False, ['a']) and apple_view({**r, 'conclusion': 'success'}, [J('a', 'success', 3)])['ok'] is True
    assert apple_view({**r, 'conclusion': 'cancelled'}, [J('a', 'cancelled', 4)])['ok'] is None; print('ok')


if __name__ == '__main__':
    sys.exit(_test() if '--test' in sys.argv else native() if '--native' in sys.argv else main())
