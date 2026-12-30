"""python3 test_review_tick.py — the review tick's no-model gates and verdict parsing."""
import sqlite3, sys, unittest
from unittest import mock
from unittest.mock import patch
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
        import subprocess
        for name, value in [('log', lambda m: None), ('ledger_add', lambda area, outcome: None),
                            ('fresh_mainline', lambda: True), ('failed_build', lambda title: None),
                            ('failed_since', lambda at: None),
                            ('brain_weak_at', lambda area: False)]:
            p = patch.object(rt, name, value)
            p.start()
            self.addCleanup(p.stop)
        p = patch.object(rt.subprocess, 'run', return_value=subprocess.CompletedProcess(
            [], 0, 'abc1234 2026-12-14T01:41:00Z unrelated (#35)\n', ''))
        self.git_log = p.start()
        self.addCleanup(p.stop)

    def fake(self, ready, nxt):
        calls = []
        def call(method, path, data=None):
            calls.append((method, path, data))
            if 'labels=brain:ready' in path:
                return 200, ready
            if 'labels=brain:next' in path:
                return 200, nxt
            if method == 'GET' and path == '/issues/351':
                return 200, {'iid': 351, 'created_at': '2026-12-01T00:00:00Z'}
            return (200, []) if method == 'GET' else (200, {})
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

    def test_landed_slice_is_relabelled_once_and_next_candidate_promoted(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        call, calls = self.fake([], [{'iid': 378, 'title': 'formatCount (part 1/3 of #351)',
                                     'created_at': '2026-12-16T00:00:00Z'}, {'iid': 9}])
        with patch.object(rt, 'fresh_mainline', return_value=True) as refresh:
            rt.promote_next(call)
        refresh.assert_called_once_with()
        self.git_log.assert_called_once_with(['git', 'log', '--format=%h %cI %s', '-n', '500'], cwd=rt.MAINLINE,
                                             capture_output=True, text=True, check=True, timeout=60)
        self.assertEqual([c for c in calls if c[0] == 'PUT'], [
            ('PUT', '/issues/378', {'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'}),
            ('PUT', '/issues/9', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})])
        notes = [c for c in calls if c[0] == 'POST']
        self.assertEqual(len(notes), 1)
        self.assertEqual(notes[0][1], '/issues/378/notes')
        self.assertIn("#351's change is already on mainline in 24c05b0", notes[0][2]['body'])
        self.assertLess(calls.index(notes[0]), next(j for j, c in enumerate(calls) if c[0] == 'PUT'))

    def test_skipped_slice_is_not_reported_as_untriaged(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        call, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        rt.promote_next(call)
        labels = next(c[2]['add_labels'] for c in calls if c[0] == 'PUT').split(',')
        issue = {'iid': 351, 'title': 'missing count', 'created_at': '2026-12-10T00:00:00Z', 'labels': labels}
        now = rt.aware_time('2026-12-16T00:00:00Z').timestamp()
        self.assertEqual(rt.untriaged([issue], now), [])
        self.assertEqual([i['iid'] for i in rt.untriaged([{**issue, 'labels': []}], now)], ['351'])

    def test_landed_candidate_is_not_routed_as_a_brain_failure(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        call, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        with patch.object(rt, 'brain_weak_at', return_value=True) as weak:
            rt.promote_next(call)
        weak.assert_not_called()
        self.assertEqual([c for c in calls if c[0] == 'PUT'], [
            ('PUT', '/issues/351', {'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'})])

    def test_split_issue_own_commit_does_not_claim_the_parent_landed(self):
        self.git_log.return_value.stdout = 'abc1234 2026-12-14T01:41:00Z count formatting (#378)\n'
        call, calls = self.fake([], [{'iid': 378, 'title': 'formatCount (part 1/3 of #351)',
                                    'created_at': '2026-12-10T00:00:00Z'}])
        rt.promote_next(call)
        body = next(c[2]['body'] for c in calls if c[0] == 'POST')
        self.assertIn("#378's change is already on mainline in abc1234", body)
        self.assertNotIn("#351's change", body)

    def test_failed_relabel_keeps_explanation_and_does_not_promote_landed_candidate(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        def call(method, path, data=None):
            result = fake(method, path, data)
            return (500, None) if method == 'PUT' else result
        rt.promote_next(call)
        self.assertEqual([c[2] for c in calls if c[0] == 'PUT'], [
            {'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'}])
        self.assertEqual(len([c for c in calls if c[0] == 'POST']), 1)

    def test_failed_relabel_retry_does_not_repost_the_note_for_the_same_sha(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        posted = []
        def call(method, path, data=None):
            if method == 'POST':
                posted.append({'body': data['body'], 'created_at': '2026-12-15T10:00:00Z'})
            if method == 'GET' and '/notes' in path:
                calls.append((method, path, data))
                return 200, list(posted)
            result = fake(method, path, data)
            return (500, None) if method == 'PUT' else result
        rt.promote_next(call)
        rt.promote_next(call)
        self.assertEqual(len(posted), 1)
        self.assertEqual(len([c for c in calls if c[0] == 'PUT']), 2)

    def test_failed_note_does_not_relabel_and_later_candidate_still_promotes(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, {'iid': 9}])
        def call(method, path, data=None):
            result = fake(method, path, data)
            return (500, None) if method == 'POST' else result
        rt.promote_next(call)
        self.assertEqual([c for c in calls if c[0] == 'PUT'], [
            ('PUT', '/issues/9', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})])

    def test_restatement_requires_a_completed_label_cycle_after_the_note(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        note = {'body': 'review-tick: not promoted; old explanation', 'created_at': '2026-12-15T10:00:00Z'}
        removed = {'id': 2, 'label': {'name': 'brain:next'}, 'action': 'remove',
                   'created_at': '2026-12-15T10:01:00Z'}
        added = {'id': 3, 'label': {'name': 'brain:next'}, 'action': 'add',
                 'created_at': '2026-12-16T10:00:00Z'}
        for events, restated in [([], False), ([added], False), ([removed], False), ([added, removed], True)]:
            with self.subTest(events=events):
                fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
                def call(method, path, data=None):
                    result = fake(method, path, data)
                    if method == 'GET' and path.startswith('/issues/351/notes?'):
                        return 200, [note]
                    if 'resource_label_events?' in path:
                        return 200, events
                    return result
                rt.promote_next(call)
                expected = {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'} if restated else {
                    'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'}
                self.assertEqual([c[2] for c in calls if c[0] == 'PUT'], [expected])
                self.assertEqual(len([c for c in calls if c[0] == 'POST']), 0 if restated else 1)

    def test_parent_marker_older_than_the_parent_issue_does_not_skip_the_slice(self):
        self.git_log.return_value.stdout = '08ed589 2026-09-01T00:00:00Z old tracker item (#351)\n'
        call, calls = self.fake([], [{'iid': 378, 'title': 'formatCount (part 1/3 of #351)',
                                     'created_at': '2026-12-16T00:00:00Z'}])
        rt.promote_next(call)
        self.assertEqual([c[2] for c in calls if c[0] == 'PUT'], [
            {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'}])

    def test_unreadable_parent_defers_only_that_candidate(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        for parent in ((500, None), (200, []), (200, {}), (200, {'created_at': 'invalid'})):
            with self.subTest(parent=parent):
                fake, calls = self.fake([], [{'iid': 378, 'title': 'formatCount (part 1/3 of #351)',
                                              'created_at': '2026-12-16T00:00:00Z'}, {'iid': 9}])
                def call(method, path, data=None):
                    result = fake(method, path, data)
                    return parent if path == '/issues/351' else result
                rt.promote_next(call)
                self.assertEqual([c for c in calls if c[0] == 'PUT'], [
                    ('PUT', '/issues/9', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})])
                self.assertFalse([c for c in calls if c[0] == 'POST'])

    def test_landing_after_a_restatement_is_skipped_again(self):
        self.git_log.return_value.stdout = 'fed1234 2026-12-17T00:00:00Z App: the rest (#351)\n'
        fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        def call(method, path, data=None):
            result = fake(method, path, data)
            if method == 'GET' and path.startswith('/issues/351/notes?'):
                return 200, [{'body': 'review-tick: not promoted; #351 mainline in 24c05b0.',
                              'created_at': '2026-12-15T10:00:00Z'}]
            if 'resource_label_events?' in path:
                return 200, [{'id': eid, 'label': {'name': 'brain:next'}, 'action': action, 'created_at': stamp}
                             for eid, action, stamp in [(3, 'add', '2026-12-16T10:00:00Z'),
                                                        (2, 'remove', '2026-12-15T10:01:00Z')]]
            return result
        rt.promote_next(call)
        self.assertEqual([c[2] for c in calls if c[0] == 'PUT'], [
            {'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'}])
        self.assertEqual(len([c for c in calls if c[0] == 'POST']), 1)

    def test_unreadable_skip_history_defers_only_that_candidate(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        note = {'body': 'review-tick: not promoted; old explanation', 'created_at': '2026-12-15T10:00:00Z'}
        for notes, events in [((500, None), (200, [])), ((200, {}), (200, [])),
                              ((200, [note]), (500, None)),
                              ((200, [note]), (200, [{'label': ['brain:next']}])),
                              ((200, [note]), (200, [{'label': 'brain:next'}]))]:
            with self.subTest(notes=notes, events=events):
                fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, {'iid': 9}])
                def call(method, path, data=None):
                    result = fake(method, path, data)
                    if method == 'GET' and path.startswith('/issues/351/notes?'):
                        return notes
                    if 'resource_label_events?' in path:
                        return events
                    return result
                rt.promote_next(call)
                self.assertEqual([c for c in calls if c[0] == 'PUT'], [
                    ('PUT', '/issues/9', {'add_labels': 'brain:ready', 'remove_labels': 'brain:next'})])
                self.assertFalse([c for c in calls if c[0] == 'POST'])

    def test_newer_failed_skip_cannot_reuse_an_earlier_label_cycle(self):
        self.git_log.return_value.stdout = '24c05b0 2026-12-14T01:41:00Z App: missing count (#351)\n'
        fake, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}])
        def call(method, path, data=None):
            result = fake(method, path, data)
            if method == 'GET' and path.startswith('/issues/351/notes?'):
                return 200, [{'body': 'review-tick: not promoted; ' + reason, 'created_at': stamp}
                             for reason, stamp in [('latest failed label PUT', '2026-12-15T11:00:00Z'),
                                                   ('earlier skip', '2026-12-15T10:00:00Z')]]
            if 'resource_label_events?' in path:
                return 200, [{'id': eid, 'label': {'name': 'brain:next'}, 'action': action, 'created_at': stamp}
                             for eid, action, stamp in [(3, 'add', '2026-12-15T10:02:00Z'),
                                                        (2, 'remove', '2026-12-15T10:01:00Z')]]
            return result
        rt.promote_next(call)
        self.assertEqual([c[2] for c in calls if c[0] == 'PUT'], [
            {'add_labels': 'needs-breakdown', 'remove_labels': 'brain:next'}])
        self.assertEqual(len([c for c in calls if c[0] == 'POST']), 1)

    def test_malformed_mainline_history_never_promotes(self):
        for line in ('', 'garbled history', 'abc1234 invalid already done (#351)',
                     'abc1234 2026-12-14T01:41:00 already done (#351)',
                     'not-a-sha 2026-12-14T01:41:00Z already done (#351)'):
            with self.subTest(line=line):
                self.git_log.return_value.stdout = line + '\n' if line else ''
                call, calls = self.fake([], [{'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, {'iid': 9}])
                rt.promote_next(call)
                self.assertFalse([c for c in calls if c[0] in ('PUT', 'POST')])

    def test_label_removal_tied_with_latest_skip_does_not_prove_restatement(self):
        def call(method, path, data=None):
            if '/notes?' in path:
                return 200, [{'body': 'review-tick: not promoted; previous skip',
                              'created_at': '2026-12-15T10:00:00Z'}]
            return 200, [
                {'id': 2, 'label': {'name': 'brain:next'}, 'action': 'add',
                 'created_at': '2026-12-15T10:01:00Z'},
                {'id': 1, 'label': {'name': 'brain:next'}, 'action': 'remove',
                 'created_at': '2026-12-15T10:00:00Z'}]
        self.assertFalse(rt.restated_after_skip(call, 351))

    def test_unreadable_mainline_never_promotes(self):
        import subprocess
        for name, failure in [('fresh_mainline', {'return_value': False}),
                              ('fresh_mainline', {'side_effect': subprocess.TimeoutExpired(['git', 'fetch'], 300)}),
                              ('fresh_mainline', {'side_effect': OSError('git unavailable')}),
                              ('subprocess.run', {'side_effect': subprocess.CalledProcessError(1, ['git', 'log'])}),
                              ('subprocess.run', {'side_effect': subprocess.TimeoutExpired(['git', 'log'], 60)})]:
            call, calls = self.fake([], [{'iid': 7}])
            target = rt if name == 'fresh_mainline' else rt.subprocess
            with patch.object(target, name.split('.')[-1], **failure):
                rt.promote_next(call)
            self.assertFalse([c for c in calls if c[0] in ('PUT', 'POST')])

    def test_restatement_is_found_beyond_the_first_page_of_label_events(self):
        other = [{'id': n, 'label': {'name': 'P3'}, 'action': 'add', 'created_at': '2026-12-01T00:00:00Z'}
                 for n in range(100)]
        cycle = [{'id': eid, 'label': {'name': 'brain:next'}, 'action': action, 'created_at': stamp}
                 for eid, action, stamp in [(200, 'remove', '2026-12-15T10:01:00Z'),
                                            (201, 'add', '2026-12-16T10:00:00Z')]]
        def call(method, path, data=None):
            if '/notes?' in path:
                return 200, [{'body': 'review-tick: not promoted; x', 'created_at': '2026-12-15T10:00:00Z'}]
            return 200, cycle if path.endswith('&page=2') else other
        self.assertEqual(rt.restated_after_skip(call, 351), rt.aware_time('2026-12-16T10:00:00Z'))


PARENT = '2026-12-01T00:00:00Z'


class LandedOnMainline(unittest.TestCase):
    SUBJECTS = ['24c05b0 2026-12-14T01:41:00Z App: missing count (#351)',
                'abc1234 2026-12-13T01:41:00Z unrelated (#35)']

    def test_parent_and_own_issue_match(self):
        self.assertEqual(rt.landed_on_mainline({'iid': 378, 'title': 'formatCount (part 1/3 of #351)',
                                              'created_at': '2026-12-16T00:00:00Z'}, self.SUBJECTS, PARENT), '24c05b0')
        self.assertEqual(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, self.SUBJECTS), '24c05b0')

    def test_exact_number_boundaries(self):
        issue = {'iid': 99, 'title': 'formatCount (part 1/2 of #35)', 'created_at': '2026-12-16T00:00:00Z'}
        self.assertEqual(rt.landed_on_mainline(issue, self.SUBJECTS, PARENT), 'abc1234')
        self.assertIsNone(rt.landed_on_mainline(issue, self.SUBJECTS[:1], PARENT))
        self.assertIsNone(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, self.SUBJECTS[1:]))

    def test_own_marker_needs_a_commit_dated_after_the_issue(self):
        old = ['08ed589 2026-09-01T00:00:00Z old tracker item (#351)']
        for created in ('2026-12-10T00:00:00Z', None):
            self.assertIsNone(rt.landed_on_mainline({'iid': 351, 'created_at': created}, old))

    def test_empty_or_unrelated_subjects_do_not_match(self):
        self.assertIsNone(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, []))
        self.assertIsNone(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, ['abc1234 mentions #351 without the marker']))

    def test_first_matching_commit_wins(self):
        self.assertEqual(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, ['def1234 2026-12-15T00:00:00Z latest (#351)', *self.SUBJECTS]), 'def1234')

    def test_parent_landing_after_slice_creation_does_not_cover_unfinished_sibling(self):
        for created in ('2026-12-13T00:00:00Z', '2026-12-14T01:41:00Z', None, 'invalid'):
            issue = {'iid': 378, 'title': 'formatCount (part 1/3 of #351)', 'created_at': created}
            self.assertIsNone(rt.landed_on_mainline(issue, self.SUBJECTS, PARENT))

    def test_newer_revert_invalidates_older_match_but_newer_relanding_wins(self):
        revert = 'def1234 2026-12-15T00:00:00Z Revert "App: missing count (#351)"'
        self.assertIsNone(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, [revert, *self.SUBJECTS]))
        self.assertEqual(rt.landed_on_mainline({'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}, [
            'fed1234 2026-12-16T00:00:00Z Restore missing count (#351)', revert, *self.SUBJECTS]), 'fed1234')

    def test_conventional_commit_revert_also_invalidates(self):
        issue = {'iid': 351, 'created_at': '2026-12-10T00:00:00Z'}
        for subject in ('revert: missing count (#351)', 'revert(app): missing count (#351)'):
            self.assertIsNone(rt.landed_on_mainline(issue, ['def1234 2026-12-15T00:00:00Z ' + subject, *self.SUBJECTS]))

    def test_parent_dates_compare_instants_and_malformed_history_never_matches(self):
        issue = {'iid': 378, 'title': 'formatCount (part 1/3 of #351)', 'created_at': '2026-12-14T02:00:00Z'}
        self.assertIsNone(rt.landed_on_mainline(issue, ['abc1234 2026-12-13T23:00:00-05:00 parent (#351)'], PARENT))
        for line in ('abc1234 invalid parent (#351)', 'abc1234 parent (#351)',
                     'abc1234 2026-12-13T00:00:00 parent (#351)'):
            self.assertIsNone(rt.landed_on_mainline(issue, [line], PARENT))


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
