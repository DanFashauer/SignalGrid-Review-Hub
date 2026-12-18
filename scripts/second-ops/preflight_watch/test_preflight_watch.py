"""python3 test_preflight_watch.py — when the watch runs, and which step it names."""
import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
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


    def test_failed_at_line_names_the_step_when_no_step_line_does(self):
        self.assertEqual(pw.failed_step('\nPreflight FAILED at: the 4-slice aggregate (2 problem(s)). No slice set short of every step run exactly once is a pass.\n'), 'the 4-slice aggregate (2 problem(s))')
        self.assertEqual(pw.failed_step('\nPreflight FAILED at: Gate X. Fix before pushing.\n'), 'Gate X')
        self.assertEqual(pw.failed_step('\nPreflight slice 2/4 FAILED at: Gate Y.\n'), 'Gate Y')


class Verdict(unittest.TestCase):
    def test_exit_three_is_inconclusive_not_red(self):
        self.assertEqual(pw.verdict(3, 'Preflight NOT PASSED — 1 step(s) INCONCLUSIVE'), (None, None))
        self.assertEqual(pw.verdict(124, ''), (None, None))

    def test_green_only_on_zero(self):
        self.assertEqual(pw.verdict(0, ''), (True, None))

    def test_red_always_names_something(self):
        self.assertEqual(pw.verdict(1, OUT)[0], False)
        self.assertEqual(pw.verdict(1, OUT)[1], 'Scheduled routines (every always-on lane declared, authorized, scoped, evidenced)')
        ok, step = pw.verdict(137, 'Killed')
        self.assertIs(ok, False)
        self.assertEqual(step, 'exit 137, no step named (see the tail)')


class Decide(unittest.TestCase):
    def test_new_head_runs_after_the_gap(self):
        self.assertTrue(pw.decide(None, 'a', 0))
        self.assertFalse(pw.decide({'sha': 'b', 'epoch': 100}, 'a', 100 + pw.MIN_GAP - 1))
        self.assertTrue(pw.decide({'sha': 'b', 'epoch': 100}, 'a', 100 + pw.MIN_GAP))

    def test_red_on_an_old_head_reruns_within_an_hour(self):
        self.assertFalse(pw.decide({'sha': 'b', 'ok': False, 'epoch': 100}, 'a', 100 + pw.RED_GAP - 1))
        self.assertTrue(pw.decide({'sha': 'b', 'ok': False, 'epoch': 100}, 'a', 100 + pw.RED_GAP))
        self.assertFalse(pw.decide({'sha': 'b', 'ok': True, 'epoch': 100}, 'a', 100 + pw.RED_GAP))  # green keeps MIN_GAP
        self.assertFalse(pw.decide({'sha': 'a', 'ok': False, 'epoch': 100}, 'a', 100 + pw.RED_GAP))  # same head: a day

    def test_same_head_waits_a_day(self):
        self.assertFalse(pw.decide({'sha': 'a', 'epoch': 100}, 'a', 100 + pw.RERUN_AFTER - 1))
        self.assertTrue(pw.decide({'sha': 'a', 'epoch': 100}, 'a', 100 + pw.RERUN_AFTER))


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

    def test_red_survives_inconclusive_runs(self):
        inc = dict(self.cur(False), ok=None, exit=3)
        inc['last'] = pw.conclusive({'ok': None, 'last': {'ok': False, 'failed_step': 's'}})
        pw.report(inc, self.cur(False, 's'))  # same red again: quiet
        self.assertEqual(self.calls, [])
        pw.report(inc, self.cur(True))  # verified green: the steward hears it
        self.assertIn(('POST', '/issues/70/notes'), self.calls)

    def test_green_with_no_remembered_verdict_closes_an_open_incident(self):
        def api(method, path, data=None):
            self.calls.append((method, path))
            return [{'iid': 141, 'title': pw.TITLE + ': s'}] if method == 'GET' else {}
        pw.api = api
        pw.report(dict(self.cur(False), ok=None, exit=3), self.cur(True))
        self.assertIn(('PUT', '/issues/141'), self.calls)

    def test_green_with_no_remembered_verdict_and_no_incident_posts_nothing(self):
        pw.report(None, self.cur(True))
        self.assertEqual([m for m, _ in self.calls], ['GET'])

    def test_inconclusive_retries_after_two_hours(self):
        prev = {'sha': 'a', 'epoch': 100, 'ok': None}
        self.assertFalse(pw.decide(prev, 'a', 100 + pw.RETRY_INCONCLUSIVE - 1))
        self.assertTrue(pw.decide(prev, 'a', 100 + pw.RETRY_INCONCLUSIVE))

    def test_first_ever_run_red_reports(self):
        pw.report(None, self.cur(False, 's'))
        self.assertIn(('POST', '/issues'), self.calls)


if __name__ == '__main__':
    unittest.main()
