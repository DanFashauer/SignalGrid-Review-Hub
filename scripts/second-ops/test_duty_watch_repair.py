"""Checks for duty_watch's mechanical set-aside repair and cloud-lane offload (2026-12-14). Run: python3 -I test_duty_watch_repair.py"""
import hashlib, importlib.util, json, os, pathlib
sp = importlib.util.spec_from_file_location('dw', pathlib.Path(__file__).with_name('duty_watch.py'))
dw = importlib.util.module_from_spec(sp); sp.loader.exec_module(dw)
calls = []
dw.send = lambda t, m, p, d: calls.append((m, p, d)) or {'id': 1}
dw.get = lambda t, p: {'sha': 'new', 'description': 'x\nCloud gate evidence: head old | preflight exit 0\ny', 'head_pipeline': {'id': 3}}
import tempfile as _tf, pathlib as _pl
_rep = _pl.Path(_tf.mkdtemp()) / 'repaired.txt'
dw.REPAIRED = _rep
def _fresh():
    _rep.unlink(missing_ok=True)
_fresh(); assert dw.repair_aside('t', '9', 'new', 'cloud evidence missing or stale')
assert 'older head removed' in calls[0][2]['description'] and calls[1][1].endswith('/pipelines')
calls.clear(); dw.get = lambda t, p: {'sha': 'new', 'description': 'Cloud gate evidence: head new', 'head_pipeline': None}
_fresh(); assert not dw.repair_aside('t', '9', 'new', 'cloud evidence missing or stale') and not calls  # names this head: not stale
dw.get = lambda t, p: {'sha': 'new', 'head_pipeline': None}
_fresh(); assert dw.repair_aside('t', '9', 'new', 'SKIP merge status ci_must_pass') and calls[-1][1].endswith('/pipelines')
calls.clear(); dw.get = lambda t, p: {'sha': 'new', 'head_pipeline': {'id': 4, 'status': 'failed'}}
_fresh(); assert not dw.repair_aside('t', '9', 'new', 'SKIP merge status ci_must_pass') and not calls  # a failed pipeline is Second's
_fresh(); assert not dw.repair_aside('t', '9', 'new', 'discussions_not_resolved')
iss = [{'iid': 5, 'description': '## Declared paths\n- `artifacts/signalgrid-desktop/src/a.ts`\n'}]
calls.clear(); dw.select_executor = lambda items: {5: {'label': 'brain:offload'}}
assert dw.offload_if_routed('t', iss, '5', 'refused') and calls[0][2]['add_labels'] == 'brain:offload'
calls.clear(); dw.select_executor = lambda items: {5: {'label': 'hands'}}
assert not dw.offload_if_routed('t', iss, '5', 'refused') and not calls  # router says not cloud: stays a blocker
assert not dw.offload_if_routed('t', [{'iid': 5, 'description': 'no paths'}], '5', 'x')
_fresh(); calls.clear(); dw.repair_aside('t', '9', 'new', 'SKIP merge status ci_must_pass')
n = len(calls); assert not dw.repair_aside('t', '9', 'new', 'SKIP merge status ci_must_pass') and len(calls) == n  # once per head
# 2026-12-16: a red result for an old sha is shown as stale, never as the current mainline state
v, st = dw.preflight_view({'sha': '1d3488cc9', 'ok': False, 'failed_step': 'SBOM'}, 'f6d5e9f6a')
assert st and 'stale' in v and 'f6d5e9f6' in v
v, st = dw.preflight_view({'sha': 'f6d5e9f6a', 'ok': False, 'failed_step': 'SBOM'}, 'f6d5e9f6a')
assert not st and 'stale' not in v and 'RED at SBOM' in v
v, st = dw.preflight_view({'sha': '1d3488cc9', 'ok': False, 'failed_step': 'SBOM'}, None)
assert not st and 'RED' in v  # tip unknown: never hide a red
print('duty_watch repair/offload/preflight view: 12/12')

# review-state labels (2026-12-14): every open MR's queue state is mirrored to GitLab for cloud sessions
import tempfile
with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d); dw.Q = d / 'q'; dw.PENDING = d / 'p'
    for x in (dw.Q / 'done', dw.PENDING / 'held'):
        x.mkdir(parents=True)
    (dw.Q / '1-a.md').write_text(''); (dw.PENDING / '2-b.md').write_text(''); (dw.PENDING / 'held' / '3-c.md').write_text('')
    assert [dw.review_state(*x) for x in (('1', 'a'), ('2', 'b'), ('3', 'c'), ('4', 'd'), ('1', 'old'))] == \
        ['review:queued', 'review:stacked', 'review:held', None, None]
    calls.clear()
    acts = dw.sync_review_labels('t', {'1': {'sha': 'a', 'labels': []}, '3': {'sha': 'c', 'labels': ['review:held']},
                                       '4': {'sha': 'd', 'labels': ['review:queued', 'P2']}})
    assert calls == [('PUT', '/merge_requests/1', {'add_labels': 'review:queued'}),
                     ('PUT', '/merge_requests/4', {'remove_labels': 'review:queued'})], calls  # !3 unchanged; P2 untouched
print('review labels: 2/2')

# splitter (2026-12-14): parts must each pass lint, <=2 paths, and there must be at least 2
ok = lambda p: True
good = {'title': 'a', 'body': '## Goal\nx\n## Declared paths\n- `src/a.ts`\n- `src/a.test.ts`\n## Acceptance\nnode --test src/a.test.ts\n'}
three = {'title': 'b', 'body': good['body'].replace('- `src/a.test.ts`', '- `src/a.test.ts`\n- `src/b.ts`')}
internal = {'title': 'c', 'body': good['body'].replace('x\n', 'ask Bonsai\n')}
dw.oversize = lambda paths: []
par = ['src/a.ts', 'src/a.test.ts', 'src/b.ts']
other = {'title': 'd', 'body': good['body'].replace('src/a.test.ts', 'src/other.ts')}
assert dw.split_parts_ok([good, good], ok, par)
assert not dw.split_parts_ok([good], ok, par)            # one part is not a split
assert not dw.split_parts_ok([good, three], ok, par)     # a part over the file cap
assert not dw.split_parts_ok([good, internal], ok, par)  # internal wording fails the public-safe lint
assert not dw.split_parts_ok([good, other], ok, par)     # a part outside the parent's declared files
print('splitter checks: 5/5')

# #417: MRs unreviewed for over 2 h are blocker rows.
import datetime as _dt
_now = _dt.datetime(2026, 12, 17, 16, tzinfo=_dt.timezone.utc)
def _mr(hours=3, **over):
    return {'sha': 'a' * 40, 'draft': False, 'detailed_merge_status': 'mergeable',
            'updated_at': (_now - _dt.timedelta(hours=hours)).isoformat().replace('+00:00', 'Z'), **over}
_none = lambda i, s: None
assert dw.unreviewed_green({'900': _mr()}, _now, state=_none) == [('900', 3.0)]
assert dw.unreviewed_green({'900': _mr()}, _now, state=lambda i, s: True) == []                  # reviewed at this head
assert dw.unreviewed_green({'900': _mr(draft=True)}, _now, state=_none) == []
assert dw.unreviewed_green({next(iter(dw.DRAFTS)): _mr()}, _now, state=_none) == []
for _status in ('ci_must_pass', 'ci_still_running', 'checking'):
    assert dw.unreviewed_green({'900': _mr(detailed_merge_status=_status)}, _now, state=_none) == []
assert dw.unreviewed_green({'900': _mr(hours=1)}, _now, state=_none) == []
assert dw.unreviewed_green({'900': _mr()}, _now) == [('900', 3.0)]  # default state: no review file for this fake head
_hp = lambda status, sha='a' * 40: (lambda i: {'status': status, 'sha': sha})
assert dw.unreviewed_green({'900': _mr()}, _now, state=_none, pipeline=_hp('success')) == [('900', 3.0)]
assert dw.unreviewed_green({'900': _mr()}, _now, state=_none, pipeline=_hp('failed')) == []              # red head is not a review stall
assert dw.unreviewed_green({'900': _mr()}, _now, state=_none, pipeline=_hp('success', 'b' * 40)) == []   # pipeline on an older head
assert dw.unreviewed_green({'900': _mr()}, _now, state=_none, pipeline=lambda i: None) == []
_many = {str(900 + i): _mr() for i in range(12)}
_calls = []
assert len(dw.unreviewed_green(_many, _now, state=_none, pipeline=lambda i: _calls.append(i) or {'status': 'failed'})) == 2 and len(_calls) == 10
print('unreviewed MRs: 11/11')

# #1514: three "dirty too" skips of the timed run with no working run after them are a blocker
with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d)
    log = d / 'tick.log'
    dirty = "skipped: x; and the tick worktree is dirty too (a person's work)"
    verdict = 'objective-loop: escalate — 1/4 criteria met; next: none'
    runs_as = {'dirty': ([dirty], 0), 'ok': ([verdict], 0), 'failed': ([verdict], 1), 'open': ([verdict], None),
               'offline': (['skipped: origin unreachable (offline?)'], 0), 'planning': (['2 pending sim request(s)'], 0),
               'deferred': (['deferred: host busy; sim requests and objective evaluation not run'], 0),
               'push': ([verdict, 'failed: the mac/tick-x commit/push chain broke'], 0),
               'broken': (['objective-loop: REFUSED: x'], 0), 'child': (['  ' + verdict], 0),
               'verdict-broken': ([verdict.replace('escalate', 'broken')], 0)}
    def record(n, status, **over):
        opened = json.dumps({'token': str(n), 'shellPid': n, 'shellStart': f'2026-12-29T11:{n:02}:00.000Z',
                             'openedAt': f'2026-12-29T11:{n:02}:00.900Z'})
        (d / f'tick-{n}.opened.json').write_text(opened)
        if status != 'none':
            r = {'state': 'CLOSED', 'token': str(n), 'shellPid': n, 'openedSha256': hashlib.sha256(opened.encode()).hexdigest(),
                 'exitTrapStatus': status, 'closedAt': f'2026-12-29T11:{n:02}:00.950Z', **over}
            (d / f'tick-{n}.terminal.json').write_text(json.dumps(r))
        for f in d.glob(f'tick-{n}.*'):
            os.utime(f, (n, n))
    def tick(*runs):
        for f in d.glob('tick-*'):
            f.unlink()
        text = ''
        for n, kind in enumerate(runs):
            said, status = runs_as[kind]
            text += ''.join(f'lane-tick 20261229T11{n:02}00Z  {line}\n' for line in said)
            record(n, 'none' if status is None else status)
        log.write_text(text)
        return dw.tick_skips(log, d)
    three = ('ok', 'dirty', 'dirty', 'dirty')
    key, text = tick(*three)
    assert key == 'lane tick skipping' and '3 times' in text and '2026-12-29T11:01Z' in text and 'dirty too' in text, text
    assert '3 times' in tick('dirty', 'dirty', 'dirty')[1]
    assert tick('ok', 'dirty', 'dirty') is None
    assert tick('dirty', 'dirty', 'dirty', 'ok') is None
    for word in ('goal_met', 'replan'):
        runs_as['ok'] = ([verdict.replace('escalate', word)], 0)
        assert tick(*three, 'ok') is None, word
    runs_as['ok'] = ([verdict], 0)
    for kind in ('offline', 'planning', 'deferred', 'push', 'failed', 'open', 'broken', 'child', 'verdict-broken'):  # none of these worked
        assert '3 times' in (tick(*three, kind) or ('', ''))[1], kind
    assert tick('dirty', 'dirty', 'ok', 'dirty') is None
    assert 'cannot be read' in dw.tick_skips(d / 'missing', d)[1]
    # a failed run closed in the same second as the newest dirty skip
    tick('dirty', 'dirty', 'failed', 'dirty')
    record(2, 1, closedAt='2026-12-29T11:03:00.100Z')
    assert '3 times' in dw.tick_skips(log, d)[1]
    # a record that does not prove its own run never clears
    for over in ({'closedAt': 'soon'}, {'token': 'x'}, {'state': 'OPEN'}, {'openedSha256': '0' * 64}, {'exitTrapStatus': False},
                 {'closedAt': '2026-12-29T11:04:00.100Z'}):  # closed before it opened
        tick(*three, 'ok')
        record(4, 0, **over)
        assert 'cannot be read' in dw.tick_skips(log, d)[1], over
    # opened before its shell started
    tick(*three, 'ok')
    p = d / 'tick-4.opened.json'
    opened = p.read_text().replace('11:04:00.000Z', '11:04:01.000Z')
    p.write_text(opened)
    r = json.loads((d / 'tick-4.terminal.json').read_text())
    (d / 'tick-4.terminal.json').write_text(json.dumps({**r, 'openedSha256': hashlib.sha256(opened.encode()).hexdigest()}))
    os.utime(p, (4, 4))
    assert 'cannot be read' in dw.tick_skips(log, d)[1]
    # opened long before the runs in the log, so the search would end there
    tick(*three, 'ok')
    p.write_text(p.read_text().replace('2026-12-29T11:04:00.900Z', '2026-12-28T11:04:00.900Z'))
    os.utime(p, (4, 4))
    assert 'cannot be read' in (dw.tick_skips(log, d) or ('', ''))[1]
    tick(*three, 'ok')
    record(4, None, state='ABANDONED')
    assert '3 times' in dw.tick_skips(log, d)[1]
    tick('ok')
    (d / 'tick-0.terminal.json').write_text('{')
    assert 'cannot be read' in dw.tick_skips(log, d)[1]
    # no verdict at all: the records of the skipped runs are still read
    for over in ({'token': 'x'}, {'shellPid': 99}, {'openedSha256': '0' * 64}):
        assert tick('dirty', 'dirty') is None
        record(1, 0, **over)
        assert 'cannot be read' in (dw.tick_skips(log, d) or ('', ''))[1], over
    log.write_text('nothing a run writes\n')
    assert 'cannot be read' in dw.tick_skips(log, d)[1]
print('timed-run skip alarm: ok')

# #410: exercise the real dashboard/blocker functions with disposable state only.
import datetime, json, unittest
from types import SimpleNamespace
from unittest.mock import patch


class MergeActivityTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = pathlib.Path(self.tmp.name)
        self.q = root / 'q'; self.q.mkdir()
        (root / 'p' / 'held').mkdir(parents=True)
        (root / 'Public/Projects/SignalGrid/second-tools').mkdir(parents=True)
        (root / 'SignalGrid-Local-AI/SignalGrid/Generated').mkdir(parents=True)
        (root / 'status-issue-id').write_text('190')
        self.log('2026-12-16T20:25:53Z !8 abc merged: 8 MERGED def class=autonomous')
        self.remote = [self.mr(9, '2026-12-16T22:59:14.000Z')]
        self.reads = []
        self.sent = []
        dw._MERGE_SNAPSHOT = None
        fixed = datetime.datetime(2026, 12, 16, 23, 30, tzinfo=datetime.timezone.utc)

        class Clock(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed if tz else fixed.replace(tzinfo=None)

        mocks = [patch.object(datetime, 'datetime', Clock),
                 patch.multiple(dw, HOME=root, CO=root / 'company', Q=self.q, PENDING=root / 'p',
                                HB_DIR=root / 'heartbeats', LIVE_STATUS=root / 'live-status.json',
                                STATUS_IID=root / 'status-issue-id', ISSUES_SEEN=[]),
                 patch.object(dw, 'get', side_effect=self.get),
                 patch.object(dw, 'send', side_effect=lambda t, m, p, d: self.sent.append(d)),
                 patch.object(dw, 'token', return_value='fixture'),
                 patch.object(dw, 'brain_db', side_effect=OSError('fixture has no DB')),
                 patch.object(dw, 'harness_sessions', return_value={}),
                 patch.object(dw, 'local_brain', return_value=None),
                 patch.object(dw, 'local_brain_view', return_value=('fixture', [])),
                 patch.object(dw, 'activity_sources', return_value=[]),
                 patch.object(dw.subprocess, 'run', return_value=SimpleNamespace(returncode=0)),
                 patch('shutil.disk_usage', return_value=SimpleNamespace(free=100 * 2**30))]
        for mock in mocks:
            mock.start(); self.addCleanup(mock.stop)

    @staticmethod
    def mr(iid, at):
        return {'iid': iid, 'state': 'merged', 'target_branch': 'SignalGrid_Alpha', 'merged_at': at}

    def log(self, text):
        (self.q / 'merge-tick.log').write_text(text + '\n')

    def get(self, t, path):
        if 'state=merged' not in path:
            return []
        self.reads.append(path)
        if isinstance(self.remote, Exception):
            raise self.remote
        return self.remote

    def live_row(self):
        dw.live_status('fixture', [], 'fixture')
        self.assertEqual(dw.LIVE_STATUS.parent, pathlib.Path(self.tmp.name))
        self.assertEqual(json.loads(dw.LIVE_STATUS.read_text())['at'], 'fixture')
        return self.sent[-1]['description']

    def test_live_status_uses_gitlab_merge(self):
        self.assertIn('last merge 2026-12-16T22:59:14Z', self.live_row())

    def test_recent_gitlab_merge_prevents_false_no_merges_blocker(self):
        (self.q / ('9-' + 'a' * 40 + '.md')).write_text('fixture')
        self.assertNotIn('no merges', dict(dw.blockers('fixture', {}, [])))

    def test_unreadable_gitlab_marks_local_fallback(self):
        self.remote = OSError('fixture offline')
        self.assertIn('last merge 2026-12-16T20:25:53Z (local log only)', self.live_row())

    def test_all_four_views_share_one_read_and_deduplicate_by_iid(self):
        self.remote += [self.mr(8, '2026-12-16T20:25:50Z'), self.mr(10, '2026-12-16T22:59:14Z')]
        dw.blockers('fixture', {}, [])
        self.assertIn('**Merged, last 24 h:** 3 (1 brain/autonomous, 2 class unknown)', dw.commander_summary())
        self.assertIn('3 merged in 24 h', dw.ops_visual())
        self.assertIn('last merge 2026-12-16T22:59:14Z', self.live_row())
        self.assertEqual(len(self.reads), 1)
        self.assertIn('target_branch=SignalGrid_Alpha', self.reads[0])
        self.assertIn('updated_after=', self.reads[0])

    def test_log_newer_than_gitlab_is_preserved(self):
        self.remote = [self.mr(8, '2026-12-16T19:00:00Z')]
        self.assertIn('last merge 2026-12-16T20:25:53Z', self.live_row())

    def test_old_merges_updated_recently_are_not_counted(self):
        self.remote = [self.mr(9, '2026-12-14T22:59:14Z')]
        self.assertIn('**Merged, last 24 h:** 1 (1 brain/autonomous)', dw.commander_summary())

    def test_offsets_are_normalized_before_comparison(self):
        self.remote = [self.mr(9, '2026-12-16T18:59:14-04:00')]
        self.assertIn('last merge 2026-12-16T22:59:14Z', self.live_row())

    def test_full_page_is_incomplete_and_not_retried_by_other_views(self):
        self.remote *= 100
        self.assertIn('(local log only)', self.live_row())
        self.assertIn('**Merged, last 24 h:** 1 (1 brain/autonomous) (local log only)', dw.commander_summary())
        self.assertIn('1 merged in 24 h (local log only)', dw.ops_visual())
        self.assertEqual(len(self.reads), 1)

    def test_malformed_reply_discards_partial_remote_evidence(self):
        for reply in ({}, [self.mr(9, None)], [self.mr(9, '2026-12-16T22:59:14')],
                      [self.mr(9, '2026-12-16T22:59:14Z'), {'iid': 10}]):
            with self.subTest(reply=reply):
                dw._MERGE_SNAPSHOT = None
                self.remote = reply
                self.assertIn('last merge 2026-12-16T20:25:53Z (local log only)', self.live_row())

    def test_no_merges_blocker_discloses_fallback(self):
        self.remote = OSError('fixture offline')
        self.log('2026-12-16T19:00:00Z !8 abc merged: 8 MERGED def')
        (self.q / ('9-' + 'a' * 40 + '.md')).write_text('fixture')
        self.assertIn('(local log only)', dict(dw.blockers('fixture', {}, []))['no merges'])

    def test_gitlab_works_without_local_log(self):
        (self.q / 'merge-tick.log').unlink()
        self.assertIn('last merge 2026-12-16T22:59:14Z', self.live_row())

    def test_older_latest_merge_survives_missing_or_empty_log(self):
        self.remote = [self.mr(9, '2026-12-15T20:25:53Z')]
        for missing in (False, True):
            with self.subTest(missing=missing):
                dw._MERGE_SNAPSHOT = None
                self.log('')
                if missing:
                    (self.q / 'merge-tick.log').unlink()
                self.assertIn('last merge 2026-12-15T20:25:53Z', self.live_row())
                self.assertNotIn('updated_after=', self.reads[-1])
                self.assertIn('**Merged, last 24 h:** 0', dw.commander_summary())

    def test_older_remote_merge_without_log_keeps_inactivity_visible(self):
        (self.q / 'merge-tick.log').unlink()
        self.remote = [self.mr(9, '2026-12-15T20:25:53Z')]
        (self.q / ('9-' + 'a' * 40 + '.md')).write_text('fixture')
        self.assertIn('no merges', dict(dw.blockers('fixture', {}, [])))
        self.assertIn('last merge 2026-12-15T20:25:53Z', self.live_row())
        self.assertEqual(len(self.reads), 1)

    def test_stale_log_extends_read_window_without_inflating_daily_count(self):
        self.log('2026-12-10T20:25:53Z !8 abc merged: 8 MERGED def')
        self.remote = [self.mr(9, '2026-12-15T22:59:14Z')]
        self.assertIn('last merge 2026-12-15T22:59:14Z', self.live_row())
        self.assertIn('updated_after=2026-12-10T20%3A25%3A53Z', self.reads[0])
        self.assertIn('**Merged, last 24 h:** 0', dw.commander_summary())

    def test_stale_log_full_page_still_counts_complete_daily_window(self):
        self.log('2026-12-10T20:25:53Z !8 abc merged: 8 MERGED def')
        self.remote += [self.mr(i, '2026-12-14T22:59:14Z') for i in range(10, 109)]
        self.assertIn('last merge 2026-12-16T22:59:14Z', self.live_row())
        summary = dw.commander_summary()
        self.assertIn('**Merged, last 24 h:** 1 (0 brain/autonomous, 1 class unknown)', summary)
        self.assertNotIn('(local log only)', summary)
        self.assertEqual(len(self.reads), 1)
        self.assertIn('order_by=merged_at', self.reads[0])
        self.assertIn('sort=desc', self.reads[0])


if __name__ == '__main__':
    unittest.main()
