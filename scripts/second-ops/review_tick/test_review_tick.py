"""python3 test_review_tick.py — the review tick's no-model gates and verdict parsing."""
import sqlite3, sys, unittest
from unittest import mock
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import review_tick as rt
import tempfile, pathlib
rt.LEDGER = pathlib.Path(tempfile.mkdtemp()) / 'ledger.json'  # never touch the real capability ledger

ISSUE = """## Requested change

Add a test.

## Declared paths

- `native/ios/EnterpriseShell/Services/CertificatePinning.swift` (new)
- `native/ios/Package.swift` (exists)

`BackendService.swift` is not edited.

## Acceptance criteria

- `native/ios/Other.swift` is mentioned here but not declared.
"""
AUTO = {'tier': 'autonomous', 'cats': []}


class Declared(unittest.TestCase):
    def test_only_the_section(self):
        self.assertEqual(rt.declared_paths(ISSUE), {'native/ios/EnterpriseShell/Services/CertificatePinning.swift',
                                                    'native/ios/Package.swift'})

    def test_missing_section(self):
        self.assertEqual(rt.declared_paths('## Requested change\n\n`a/b.ts`'), set())
        self.assertEqual(rt.declared_paths(None), set())


class Gate(unittest.TestCase):
    D = rt.declared_paths(ISSUE)

    def test_pass(self):
        self.assertIsNone(rt.gate({'native/ios/Package.swift'}, self.D, AUTO, 100))

    def test_refusals(self):
        self.assertIn('undeclared', rt.gate({'native/ios/Package.swift', 'native/ios/Other.swift'}, self.D, AUTO, 100))
        self.assertIn('not autonomous', rt.gate({'native/ios/Package.swift'}, self.D, {'tier': 'owner-gated', 'cats': ['DECISION_PATH']}, 1))
        self.assertIn('not autonomous', rt.gate({'native/ios/Package.swift'}, self.D, {'tier': 'autonomous', 'cats': ['X']}, 1))
        self.assertIn('not autonomous', rt.gate({'native/ios/Package.swift'}, self.D, None, 1))
        self.assertIn('Declared paths', rt.gate({'native/ios/Package.swift'}, set(), AUTO, 1))
        self.assertIn('too large', rt.gate({'native/ios/Package.swift'}, self.D, AUTO, rt.MAX_DIFF + 1))
        self.assertEqual(rt.gate(set(), self.D, AUTO, 1), 'no changed paths')


class Verdict(unittest.TestCase):
    def test_merge_only_when_exact(self):
        self.assertEqual(rt.parse_verdict('{"verdict":"merge","reasons":["ok"]}'), ('merge', ['ok']))
        self.assertEqual(rt.parse_verdict('```json\n{"verdict":"merge","reasons":[]}\n```')[0], 'merge')
        for bad in ('', 'merge', '{"verdict":"Merge"}', '{"verdict":"hold","reasons":["x"]}', '{not json}',
                    '{"verdict":["merge"]}'):
            self.assertEqual(rt.parse_verdict(bad)[0], 'hold', bad)


class ModelCall(unittest.TestCase):
    def run_with(self, stdout):
        import subprocess as sp
        real = rt.subprocess.run
        rt.subprocess.run = lambda *a, **k: sp.CompletedProcess(a, 0, stdout, '')
        try:
            return rt.ask_model({'title': 't', 'description': 'd'}, 'diff')
        finally:
            rt.subprocess.run = real

    def test_failure_is_none_so_the_tick_retries(self):
        self.assertIsNone(self.run_with(''))
        self.assertIsNone(self.run_with('not json'))
        self.assertIsNone(self.run_with('{"is_error": true, "subtype": "error_max_turns", "result": ""}'))
        self.assertIsNone(self.run_with('{"is_error": false, "subtype": "error_during_execution", "result": "x"}'))

    def test_success_returns_the_text(self):
        self.assertEqual(self.run_with('{"is_error": false, "subtype": "success", "result": "{}"}'), '{}')


class Promote(unittest.TestCase):
    def setUp(self):  # a failed build records into the capability ledger; no test may write or learn from it
        self.addCleanup(setattr, rt, 'ledger_add', rt.ledger_add)
        rt.ledger_add = lambda area, outcome: None

    def fake(self, ready, nxt):
        calls = []
        def call(method, path, data=None):
            calls.append((method, path, data))
            if 'labels=brain:ready' in path:
                return 200, ready
            if 'labels=brain:next' in path:
                return 200, nxt
            return 200, {}
        rt.log = lambda m: None
        return call, calls

    def test_promotes_oldest_only_when_queue_empty(self):
        call, calls = self.fake([], [{'iid': 7}, {'iid': 9}])
        rt.promote_next(call)
        self.assertEqual(calls[-1], ('PUT', '/issues/7', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}))

    def test_no_promotion_while_one_is_ready_or_nothing_staged(self):
        for ready, nxt in (([{'iid': 1}], [{'iid': 7}]), ([], [])):
            call, calls = self.fake(ready, nxt)
            rt.promote_next(call)
            self.assertFalse([c for c in calls if c[0] == 'PUT'])

    def test_failed_build_is_moved_off_ready_and_next_promoted(self):
        call, calls = self.fake([{'iid': 136, 'title': 'old'}], [{'iid': 7}])
        real = rt.failed_build
        rt.failed_build = lambda t: ('b14830a7ea8047e0', 'Private tool context') if t == 'old' else None
        try:
            rt.promote_next(call)
        finally:
            rt.failed_build = real
        puts = [c for c in calls if c[0] == 'PUT']
        self.assertEqual(puts[0], ('PUT', '/issues/136', {'add_labels': 'brain:failed,brain:offload', 'remove_labels': 'brain:ready'}))
        self.assertEqual(puts[-1], ('PUT', '/issues/7', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}))

    def failed(self, ready, nxt):
        call, calls = self.fake(ready, nxt)
        real = rt.failed_build
        rt.failed_build = lambda t: ('b14830a7ea8047e0', 'x') if t == 'old' else None
        try:
            rt.promote_next(call)
        finally:
            rt.failed_build = real
        return [c for c in calls if c[0] == 'PUT']

    def test_failed_apple_build_goes_to_local_codex_not_the_cloud(self):
        puts = self.failed([{'iid': 136, 'title': 'old', 'description': 'edit `native/ios/App.swift`'}], [])
        self.assertEqual(puts[0][2], {'add_labels': 'brain:failed,lane:local-codex', 'remove_labels': 'brain:ready'})

    def weak(self, description):
        real = rt.brain_weak_at
        rt.brain_weak_at = lambda area: True
        try:
            return self.failed([], [{'iid': 7, 'description': description}])
        finally:
            rt.brain_weak_at = real

    def test_weak_area_is_offloaded(self):
        self.assertEqual(self.weak('edit `lib/x.ts`'),
                         [('PUT', '/issues/7', {'add_labels': 'brain:offload', 'remove_labels': 'brain:next'})])

    def test_weak_area_apple_work_is_promoted_not_rerouted(self):
        self.assertEqual(self.weak('edit `native/macos/a.swift`'),
                         [('PUT', '/issues/7', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})])

    def test_live_ready_issue_still_blocks(self):
        call, calls = self.fake([{'iid': 141, 'title': 'new'}], [{'iid': 7}])
        real = rt.failed_build
        rt.failed_build = lambda t: None
        try:
            rt.promote_next(call)
        finally:
            rt.failed_build = real
        self.assertFalse([c for c in calls if c[0] == 'PUT'])


class Gates(unittest.TestCase):
    def test_runner_free_reads_the_marker_age(self):
        import tempfile, os, time
        real = rt.BUSY
        with tempfile.TemporaryDirectory() as d:
            rt.BUSY = Path(d) / 'busy.json'
            try:
                self.assertTrue(rt.runner_free())           # no marker
                rt.BUSY.write_text('{}')
                self.assertFalse(rt.runner_free())          # fresh marker
                old = time.time() - 1801
                os.utime(rt.BUSY, (old, old))
                self.assertTrue(rt.runner_free())           # stale marker
            finally:
                rt.BUSY = real


class ByPaths(unittest.TestCase):
    def iss(self, n, *paths):
        return {'iid': n, 'description': '## Declared paths\n\n' + '\n'.join(f'- `{x}`' for x in paths) + '\n'}

    def test_one_covering_issue_is_picked(self):
        a, b = self.iss(137, 'a/x.ts', 'b/x.ts'), self.iss(139, 'native/ios/P.swift')
        self.assertEqual(rt.pick_by_paths([a, b], {'a/x.ts', 'b/x.ts'})['iid'], 137)

    def test_no_or_ambiguous_cover_is_none(self):
        a = self.iss(137, 'a/x.ts')
        self.assertIsNone(rt.pick_by_paths([a], {'a/x.ts', 'c/y.ts'}))
        self.assertIsNone(rt.pick_by_paths([a, self.iss(1, 'a/x.ts')], {'a/x.ts'}))
        self.assertIsNone(rt.pick_by_paths([a], set()))


class Stalls(unittest.TestCase):
    def mr(self, iid, age_h, **kw):
        import datetime
        t = datetime.datetime.fromtimestamp(1_000_000 - age_h * 3600, datetime.timezone.utc).isoformat()
        return dict({'iid': iid, 'sha': 'a' * 40, 'draft': False, 'detailed_merge_status': 'mergeable',
                     'updated_at': t, 'title': 't', 'source_branch': 'cloud/dep-x'}, **kw)

    def test_old_green_unreviewed_mr_is_stalled_and_routed(self):
        out = rt.stalled([self.mr(90, 2), self.mr(99, 2, source_branch='brain/job-0123456789abcdef')], lambda i, s: False, 1_000_000)
        self.assertEqual([(o['iid'], o['owner'][:6]) for o in out], [('90', 'Second'), ('99', 'review')])

    def test_young_draft_reviewed_or_unmergeable_is_not(self):
        mrs = [self.mr(1, 0.5), self.mr(2, 5, draft=True), self.mr(3, 5, detailed_merge_status='ci_still_running'), self.mr(4, 5)]
        self.assertEqual(rt.stalled(mrs, lambda i, s: i == '4', 1_000_000), [])

    def test_unchecked_status_still_counts(self):
        out = rt.stalled([self.mr(91, 2, detailed_merge_status='unchecked')], lambda i, s: False, 1_000_000)
        self.assertEqual([o['iid'] for o in out], ['91'])


class Untriaged(unittest.TestCase):
    def iss(self, iid, created, labels=(), title='t', desc=''):
        return {'iid': iid, 'created_at': created, 'labels': list(labels), 'title': title, 'description': desc}

    def test_only_new_unstaged_unmarked_old_enough(self):
        import datetime
        now = datetime.datetime(2026, 12, 7, 16, tzinfo=datetime.timezone.utc).timestamp()
        out = rt.untriaged([self.iss(160, '2026-12-07T14:00:00Z'), self.iss(161, '2026-12-07T15:30:00Z'),
                            self.iss(162, '2026-12-07T14:00:00Z', ['brain:next']), self.iss(163, '2026-12-07T14:00:00Z', title='[session work] x'),
                            self.iss(164, '2026-12-07T14:00:00Z', desc='SESSION WORK: y'), self.iss(130, '2026-12-06T10:00:00Z'),
                            self.iss(165, '2026-12-07T14:00:00Z', ['triage:held'])], now)
        self.assertEqual([o['iid'] for o in out], ['160'])

    def test_offloaded_issue_is_already_triaged(self):
        import datetime
        now = datetime.datetime(2026, 12, 7, 16, tzinfo=datetime.timezone.utc).timestamp()
        self.assertEqual(rt.untriaged([self.iss(166, '2026-12-07T14:00:00Z', ['brain:offload'])], now), [])

    def test_lane_routed_issues_are_already_triaged(self):
        import datetime
        now = datetime.datetime(2026, 12, 7, 16, tzinfo=datetime.timezone.utc).timestamp()
        for lane in ('lane:local-codex', 'lane:local-claude', 'lane:mac', 'lane:second', 'lane:future-worker'):
            with self.subTest(lane=lane):
                issue = self.iss(166, '2026-12-07T14:00:00Z', [lane])
                self.assertEqual(rt.untriaged([issue], now), [])

    def test_unrelated_labels_do_not_hide_untriaged_issues(self):
        import datetime
        now = datetime.datetime(2026, 12, 7, 16, tzinfo=datetime.timezone.utc).timestamp()
        issues = [self.iss(167, '2026-12-07T14:00:00Z', ['dept:engineering', 'P2', 'lane-local-codex']),
                  self.iss(168, '2026-12-07T14:00:00Z', ['dept:engineering', 'lane:local-codex'])]
        self.assertEqual([o['iid'] for o in rt.untriaged(issues, now)], ['167'])


class MergedCover(unittest.TestCase):
    ISS = {'created_at': '2026-12-07T10:00:00Z', 'description': '## Declared paths\n\n- `a/b.test.ts`\n'}

    def test_landed_issue_is_covered_only_by_a_later_inside_mr(self):
        mk = lambda iid, paths, at: {'iid': iid, 'paths': paths, 'merged_at': at}
        self.assertEqual(rt.merged_cover(self.ISS, [mk(98, ['a/b.test.ts'], '2026-12-07T09:00:00Z'),
                                                     mk(97, ['a/b.test.ts', 'x'], '2026-12-07T13:00:00Z'),
                                                     mk(99, ['a/b.test.ts'], '2026-12-07T13:17:00Z')]), 99)
        self.assertIsNone(rt.merged_cover(self.ISS, []))


class BrainQueue(unittest.TestCase):
    def test_counts_ready_and_next_only(self):
        iss = [{'iid': 1, 'labels': ['brain:ready']}, {'iid': 2, 'labels': ['P1', 'brain:next']},
               {'iid': 3, 'labels': ['brain:backlog']}, {'iid': 4, 'labels': []}, {'iid': 5}]
        self.assertEqual(rt.brain_queue(iss), ['1', '2'])
        self.assertEqual(rt.brain_queue(None), [])


class Capability(unittest.TestCase):
    def test_area_and_weakness(self):
        d = "## Declared paths\n\n- `native/ios/A.swift`\n- `native/ios/B.swift`\n"
        self.assertEqual(rt.area_of(d), 'native/ios')
        self.assertEqual(rt.area_of('no paths'), 'undeclared')
        self.assertTrue(rt.brain_weak_at('native/ios', {'native/ios': {'failed': 2, 'landed': 0}}))
        self.assertFalse(rt.brain_weak_at('native/ios', {'native/ios': {'failed': 3, 'landed': 1}}))
        self.assertFalse(rt.brain_weak_at('x', {}))


class BrainDb(unittest.TestCase):
    def test_reads_the_wal_and_refuses_writes(self):
        d = tempfile.mkdtemp()
        w = sqlite3.connect(d + '/a.sqlite3')
        self.addCleanup(w.close)  # stays open: closing would checkpoint the WAL and hide the bug
        w.execute('pragma journal_mode=wal'); w.execute('pragma wal_autocheckpoint=0')
        w.execute('create table autonomy_jobs (id, kind, title, status, error, created_at)'); w.commit()
        w.execute('pragma wal_checkpoint(truncate)')
        w.execute("insert into autonomy_jobs values ('j1','build','T','failed','boom',2)"); w.commit()
        self.assertGreater(pathlib.Path(d, 'a.sqlite3-wal').stat().st_size, 0)
        with mock.patch.object(rt, 'DB', f'file:{d}/a.sqlite3?' + rt.DB.split('?', 1)[1]):
            self.assertEqual(rt.failed_build('T'), ('j1', 'boom'))
            self.assertEqual(rt.failed_since(1), ('j1', 'boom'))
            with self.assertRaises(sqlite3.OperationalError):
                rt.brain_db().execute('delete from autonomy_jobs')

    def test_missing_db_reads_none_and_is_not_created(self):
        d = tempfile.mkdtemp()
        with mock.patch.object(rt, 'DB', f'file:{d}/a.sqlite3?' + rt.DB.split('?', 1)[1]):
            self.assertIsNone(rt.failed_build('T'))
        self.assertFalse(pathlib.Path(d, 'a.sqlite3').exists())


if __name__ == '__main__':
    unittest.main()
