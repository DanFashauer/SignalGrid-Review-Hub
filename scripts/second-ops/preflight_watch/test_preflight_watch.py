"""python3 test_preflight_watch.py — when the watch runs, which step it names, and what it reports."""
import json, os, sys, tempfile, unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
# The watch loads the Mac's private ticket tool from HOME when imported; give it an inert stand-in.
with tempfile.TemporaryDirectory() as _home:
    _stub = Path(_home) / 'Public/Projects/SignalGrid/second-tools'
    _stub.mkdir(parents=True)
    (_stub / 'tickets.py').write_text('def handles(path):\n    return False\n')
    with patch.dict(os.environ, {'HOME': _home}):
        import preflight_watch as pw

OUT = """▶ Gate census self-test … ok
▶ Lockfile matches manifests (what CI installs with) … ok
▶ Scheduled routines (every always-on lane declared, authorized, scoped, evidenced) … FAILED
Preflight FAILED at: Scheduled routines (every always-on lane declared, authorized, scoped, evidenced). Fix before pushing.
"""


class Step(unittest.TestCase):
    def test_names_the_failed_step(self):
        self.assertEqual(pw.failed_step(OUT), 'Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)')

    def test_green_or_crash_names_none(self):
        self.assertIsNone(pw.failed_step('▶ a … ok\n▶ b … ok\n'))
        self.assertIsNone(pw.failed_step(''))

    def test_not_verified_does_not_count(self):
        self.assertIsNone(pw.failed_step('▶ x … NOT VERIFIED — no input\n'))



class SelfTest(unittest.TestCase):
    def test_built_in_github_reading_checks(self):
        with patch('builtins.print'):
            pw._test()


class Decide(unittest.TestCase):
    def test_new_head_runs_after_the_gap(self):
        self.assertTrue(pw.decide(None, 'a', 0))
        self.assertFalse(pw.decide({'sha': 'b', 'epoch': 100}, 'a', 100 + pw.MIN_GAP - 1))
        self.assertTrue(pw.decide({'sha': 'b', 'epoch': 100}, 'a', 100 + pw.MIN_GAP))

    def test_same_head_is_never_rerun_on_a_timer(self):
        self.assertFalse(pw.decide({'sha': 'a', 'ok': True, 'epoch': 100}, 'a', 100 + 7 * 86400))


class HostFlake(unittest.TestCase):
    OUT = '\n▶ s … FAILED\nspawnSync git ETIMEDOUT\n'

    def flaked(self, out, rerun_exit):
        with patch.object(pw, 'step_cmd', return_value=['x']), patch.object(pw, 'log'), \
             patch.object(pw.subprocess, 'run', return_value=SimpleNamespace(returncode=rerun_exit)):
            return pw.host_flake(out, 's', Path('.'))

    def test_only_a_host_timeout_that_passes_its_rerun(self):
        self.assertTrue(self.flaked(self.OUT, 0))
        self.assertFalse(self.flaked(self.OUT, 1))
        self.assertFalse(self.flaked('\n▶ s … FAILED\nassertion\n', 0))


class Report(unittest.TestCase):
    def setUp(self):
        self.calls = []
        def api(method, path, data=None):
            self.calls.append((method, path))
            return [] if method == 'GET' else {'iid': 141}
        pw.api = api

    def cur(self, ok, step=None):
        return {'sha': 'f' * 40, 'ok': ok, 'exit': 0 if ok else 1, 'failed_step': step, 'seconds': 40, 'finished': 'now', 'tail': 'x'}

    def test_quiet_while_green_or_same_red(self):
        pw.report({'ok': True}, self.cur(True))
        pw.report({'ok': False, 'failed_step': 's'}, self.cur(False, 's'))
        self.assertEqual(self.calls, [])

    def test_red_opens_issue_and_tells_steward(self):
        pw.report({'ok': True}, self.cur(False, 's'))
        self.assertIn(('POST', '/issues'), self.calls)
        self.assertIn(('POST', '/issues/70/notes'), self.calls)

    def test_timeout_is_never_reported(self):
        pw.report({'ok': True}, dict(self.cur(False, None), ok=None, exit=124))
        pw.report(None, dict(self.cur(False, None), ok=None, exit=124))
        self.assertEqual(self.calls, [])

    def test_inconclusive_retries_after_two_hours(self):
        prev = {'sha': 'a', 'epoch': 100, 'ok': None}
        self.assertFalse(pw.decide(prev, 'a', 100 + pw.RETRY_INCONCLUSIVE - 1))
        self.assertTrue(pw.decide(prev, 'a', 100 + pw.RETRY_INCONCLUSIVE))

    def test_first_ever_run_red_reports(self):
        pw.report(None, self.cur(False, 's'))
        self.assertIn(('POST', '/issues'), self.calls)


class Continuity(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name)
        self.calls, self.down = [], False
        fake_git = lambda *a, **k: SimpleNamespace(returncode=0, stdout='fixture-head\n', stderr='')
        fake_subprocess = SimpleNamespace(run=lambda *a, **k: SimpleNamespace(returncode=0, stdout='', stderr=''))
        isolated = patch.multiple(
            pw, HOME=root, STATUS=root / 'status.json', NATIVE=root / 'native.json', TOLD=root / 'told.json',
            LOGF=root / 'watch.log', PAUSE=root / 'PAUSE', TREE=root / 'tree', BUSY=root / 'busy.json',
            git=fake_git, subprocess=fake_subprocess, api=self.api, apple=lambda prev=None: None,
            decide=lambda *a: True, brain_idle=lambda: True, brain_task_unclaimed=lambda: False, ci_waiting=lambda: False,
        )
        isolated.start()
        self.addCleanup(isolated.stop)

    def api(self, method, path, data=None):
        if self.down:
            raise OSError('unreachable')
        self.calls.append((method, path.split('?')[0], data))
        return [{'iid': 141, 'title': pw.TITLE}] if method == 'GET' else {'iid': 141}

    def github(self, *conclusions):
        """One pass of main() over these push runs, oldest first."""
        self.calls.clear()
        runs = [{'databaseId': n, 'event': 'push', 'status': 'completed', 'conclusion': c, 'headSha': 'f' * 40, 'url': 'u',
                 **{k: f'2026-12-22T1{n}:00:00Z' for k in ('createdAt', 'startedAt', 'updatedAt')}} for n, c in enumerate(conclusions)]
        def gh_json(*a):
            if a[0] == 'api':
                return {'sha': 'f' * 40}
            return runs if a[1] == 'list' else {'jobs': [{'name': 's', 'conclusion': 'failure'}]}
        with patch.object(pw, 'gh_json', gh_json):
            return pw.main()

    def test_red_survives_runs_without_a_verdict_until_green_closes_incident(self):
        self.github('success')
        self.assertEqual(self.calls, [])
        self.github('success', 'failure')
        self.assertIn('/issues/141/notes', [path for _, path, _ in self.calls])
        for runs in (('failure', 'cancelled'), ('failure', 'skipped'), ('failure', 'failure')):
            with self.subTest(runs=runs):
                self.github(*runs)
                self.assertEqual(self.calls, [])
        self.github('failure', 'success')
        self.assertIn(('PUT', '/issues/141', {'state_event': 'close'}), self.calls)

    def test_a_report_that_did_not_go_through_is_sent_again(self):
        self.github('success')
        self.down = True
        self.assertEqual(self.github('failure'), 1)
        self.down = False
        self.github('failure')
        self.assertIn('/issues/141/notes', [path for _, path, _ in self.calls])

    def test_inconclusive_native_run_keeps_the_raw_exit_and_writes_nothing(self):
        for code in (3, 124):
            with self.subTest(code=code), patch.object(pw, 'run_preflight', return_value=(code, '', 1)), patch('builtins.print'):
                pw.native()
                status = json.loads(pw.NATIVE.read_text())
                self.assertIsNone(status['ok'])
                self.assertEqual(status['exit'], code)
                self.assertEqual(self.calls, [])
                self.assertFalse(pw.STATUS.exists())


if __name__ == '__main__':
    unittest.main()
