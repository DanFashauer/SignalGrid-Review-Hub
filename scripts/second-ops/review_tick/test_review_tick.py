"""python3 test_review_tick.py — the review tick's no-model gates and verdict parsing."""
import sqlite3, sys, unittest
from unittest import mock
from pathlib import Path
from subprocess import CompletedProcess, TimeoutExpired
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import review_tick as rt
import tempfile, pathlib
FIXTURE_STATE = Path(tempfile.mkdtemp())
rt.LEDGER = FIXTURE_STATE / 'ledger.json'
rt.DB = (FIXTURE_STATE / 'absent-autonomy.sqlite3').as_uri() + '?' + rt.DB.split('?', 1)[1]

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
NO_PLANNED_TEST = "## Declared paths\n- `artifacts/signalgrid-app/src/pages/GridConfig.tsx`\n\nRun the app typecheck."
WITH_PLANNED_TEST = NO_PLANNED_TEST + "\n- node-test:artifacts/signalgrid-app/src/lib/integrationCatalog.test.ts"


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
    def setUp(self):
        probe = patch.object(rt, 'read_ready_scopes', side_effect=lambda bodies: [True] * len(bodies))
        self.check_scopes = probe.start()
        self.addCleanup(probe.stop)
        idle = patch.object(rt, 'brain_idle', return_value=True)
        self.idle = idle.start()
        self.addCleanup(idle.stop)

    def fake(self, ready, nxt):
        calls = []

        def opened(issue, label):
            return {'state': 'opened', 'labels': [label], **issue}

        def call(method, path, data=None):
            calls.append((method, path, data))
            if 'labels=brain:ready' in path:
                return 200, [opened(issue, 'brain:ready') for issue in ready]
            if 'labels=brain:next' in path:
                return 200, [opened(issue, 'brain:next') for issue in nxt]
            if method == 'GET' and path.startswith('/issues/'):
                for issue in nxt:
                    if path == f"/issues/{issue['iid']}":
                        return 200, opened(issue, 'brain:next')
            if method == 'PUT' and data.get('remove_labels') == 'brain:ready':
                ready[:] = [issue for issue in ready if path != f"/issues/{issue['iid']}"]
            return 200, {}

        rt.log = lambda m: None
        return call, calls

    def test_promotes_oldest_only_when_queue_empty(self):
        call, calls = self.fake([], [{'iid': 7}, {'iid': 9}])
        rt.promote_next(call)
        self.assertEqual(calls[-1], ('PUT', '/issues/7', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}))

    @patch.object(rt, 'read_ready_scopes', return_value=[False, True], create=True)
    def test_scope_refusal_keeps_the_slot_free_for_the_next_issue(self, check):
        call, calls = self.fake([], [{'iid': 287, 'description': NO_PLANNED_TEST},
                                    {'iid': 288, 'description': WITH_PLANNED_TEST}])
        rt.promote_next(call)
        self.assertEqual(
            [c for c in calls if c[0] == 'PUT'],
            [('PUT', '/issues/288', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})],
        )
        check.assert_called_once_with([NO_PLANNED_TEST, WITH_PLANNED_TEST])

    def test_unavailable_parser_or_all_invalid_tasks_never_claim_the_slot(self):
        for result in (None, [False, False]):
            self.check_scopes.side_effect = None
            self.check_scopes.return_value = result
            call, calls = self.fake([], [{'iid': 286}, {'iid': 287}])
            rt.promote_next(call)
            self.assertFalse(any(method == 'PUT' for method, _, _ in calls))

    def test_brain_becoming_busy_during_the_check_defers_promotion(self):
        self.idle.return_value = False
        call, calls = self.fake([], [{'iid': 288, 'description': WITH_PLANNED_TEST}])
        rt.promote_next(call)
        self.assertFalse(any(method == 'PUT' for method, _, _ in calls))
        self.check_scopes.assert_called_once_with([WITH_PLANNED_TEST])

    def test_ready_slot_filled_during_scope_check_is_preserved(self):
        ready = []
        call, calls = self.fake(ready, [{'iid': 288, 'description': WITH_PLANNED_TEST}])

        def check_scopes(_bodies):
            ready.append({'iid': 289})
            return [True]

        self.check_scopes.side_effect = check_scopes
        rt.promote_next(call)
        self.assertFalse(any(method == 'PUT' for method, _, _ in calls))

    def test_candidate_changed_during_scope_check_stays_staged(self):
        for change in ({'description': NO_PLANNED_TEST},
                       {'state': 'closed'}, {'labels': ['brain:next', 'triage:held']}):
            with self.subTest(change=change):
                selected = {'iid': 288, 'description': WITH_PLANNED_TEST}
                call, calls = self.fake([], [selected])

                def check_scopes(_bodies):
                    selected.update(change)
                    return [True]

                self.check_scopes.side_effect = check_scopes
                rt.promote_next(call)
                self.assertFalse(any(method == 'PUT' for method, _, _ in calls))

    def test_candidate_must_still_belong_to_the_local_staging_lane(self):
        for labels in (None, ['brain:next', 'triage:held'], ['brain:next', 'brain:offload']):
            with self.subTest(labels=labels):
                call, calls = self.fake([], [{'iid': 288, 'description': WITH_PLANNED_TEST,
                                             'labels': labels}])
                rt.promote_next(call)
                self.assertFalse(any(method == 'PUT' for method, _, _ in calls))

    def test_already_queued_review_does_not_take_the_ready_slot(self):
        call, calls = self.fake([{'iid': 287}], [{'iid': 288, 'description': WITH_PLANNED_TEST}])
        rt.promote_next(call, queued=['287'])
        self.assertIn(('PUT', '/issues/288', {'add_labels': 'brain:ready',
                                             'remove_labels': 'brain:next'}), calls)

    @patch.object(rt, 'brain_weak_at', side_effect=[True, False])
    def test_existing_cloud_route_does_not_claim_the_local_slot(self, _):
        self.check_scopes.side_effect = None
        self.check_scopes.return_value = [False, True]
        call, calls = self.fake([], [{'iid': 287, 'description': NO_PLANNED_TEST},
                                    {'iid': 288, 'description': WITH_PLANNED_TEST}])
        rt.promote_next(call)
        self.assertEqual([c for c in calls if c[0] == 'PUT'], [
            ('PUT', '/issues/287', {'add_labels': 'cloud:build', 'remove_labels': 'brain:next'}),
            ('PUT', '/issues/288', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}),
        ])

    @patch.object(rt, 'brain_weak_at', side_effect=[False, True])
    def test_scope_check_defers_later_cloud_route_if_brain_becomes_busy(self, _):
        def check_scopes(bodies):
            self.idle.return_value = False
            return [False, True]

        self.check_scopes.side_effect = check_scopes
        call, calls = self.fake([], [{'iid': 287, 'description': NO_PLANNED_TEST},
                                    {'iid': 288, 'description': WITH_PLANNED_TEST}])
        rt.promote_next(call)
        self.check_scopes.assert_called_once_with([NO_PLANNED_TEST, WITH_PLANNED_TEST])
        self.assertTrue(all(method == 'GET' for method, _, _ in calls))

    @patch.object(rt, 'brain_weak_at', return_value=True)
    def test_only_cloud_routes_do_not_refresh_mainline_or_check_local_scope(self, _):
        call, calls = self.fake([], [{'iid': 287, 'description': NO_PLANNED_TEST}])
        rt.promote_next(call)
        self.assertIn(('PUT', '/issues/287', {'add_labels': 'cloud:build', 'remove_labels': 'brain:next'}), calls)
        self.check_scopes.assert_not_called()
        self.idle.assert_not_called()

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
        self.assertEqual(puts[0], ('PUT', '/issues/136', {'add_labels': 'brain:failed,cloud:build', 'remove_labels': 'brain:ready'}))
        self.assertEqual(puts[-1], ('PUT', '/issues/7', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}))

    def test_live_ready_issue_still_blocks(self):
        call, calls = self.fake([{'iid': 141, 'title': 'new'}], [{'iid': 7}])
        real = rt.failed_build
        rt.failed_build = lambda t: None
        try:
            rt.promote_next(call)
        finally:
            rt.failed_build = real
        self.assertFalse([c for c in calls if c[0] == 'PUT'])
        self.check_scopes.assert_not_called()


class ReadyScopes(unittest.TestCase):
    def test_uses_the_admission_parser_in_the_review_checkout(self):
        repo = Path(__file__).resolve().parents[3]
        with patch.object(rt, 'MAINLINE', repo), patch.object(rt, 'fresh_mainline', return_value=True):
            self.assertEqual(rt.read_ready_scopes([NO_PLANNED_TEST, WITH_PLANNED_TEST, None]),
                             [False, True, False])

    def test_rejects_a_failed_unreadable_or_incomplete_parser_reply(self):
        with patch.object(rt, 'fresh_mainline', return_value=False):
            self.assertIsNone(rt.read_ready_scopes([WITH_PLANNED_TEST]))
        replies = [
            CompletedProcess([], 1, '[true]', ''),
            CompletedProcess([], 0, 'not JSON', ''),
            CompletedProcess([], 0, '[]', ''),
            CompletedProcess([], 0, '[1]', ''),
        ]
        with patch.object(rt, 'fresh_mainline', return_value=True):
            for reply in replies:
                with patch.object(rt.subprocess, 'run', return_value=reply):
                    self.assertIsNone(rt.read_ready_scopes([WITH_PLANNED_TEST]))
            with patch.object(rt.subprocess, 'run', side_effect=TimeoutExpired('node', 20)):
                self.assertIsNone(rt.read_ready_scopes([WITH_PLANNED_TEST]))


class TickIdle(unittest.TestCase):
    def test_busy_after_the_duty_pass_leaves_review_for_a_later_tick(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.multiple(rt, Q=root, STATE=root / 'state.json'), \
                 patch.object(rt, 'brain_idle', side_effect=[True, False]), \
                 patch.object(rt, 'token', return_value='fixture'), \
                 patch.object(rt, 'make_call') as make_call, \
                 patch.object(rt, 'promote_next'), \
                 patch.object(rt.subprocess, 'run', return_value=CompletedProcess([], 0, '', '')) as duty:
                self.assertEqual(rt.main(), 0)
                make_call.return_value.assert_not_called()
                duty.assert_called_once()
                self.assertTrue((root / 'state.json').is_file())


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
