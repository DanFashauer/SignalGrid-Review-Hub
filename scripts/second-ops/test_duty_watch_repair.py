"""Checks for duty_watch's mechanical set-aside repair and cloud-lane offload (2026-12-14). Run: python3 -I test_duty_watch_repair.py"""
import importlib.util, pathlib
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

# #417: overdue unreviewed requests need CI evidence on the exact current head.
import datetime as _dt
import io
import json
import urllib.error
from unittest.mock import Mock, patch

_now = _dt.datetime(2026, 12, 17, 16, tzinfo=_dt.timezone.utc)
_stamp = '2026-12-17T16:00:00Z'
_sha = 'a' * 40
_base_mr = {'draft': False, 'sha': _sha, 'detailed_merge_status': 'mergeable',
            'updated_at': (_now - _dt.timedelta(hours=3)).isoformat()}
_unreviewed = lambda iid, sha: None
_green = {'status': 'SUCCESS', 'sha': _sha}


def _row(pipeline=_green, **changes):
    return {'diffHeadSha': _sha, 'state': 'opened', 'draft': False,
            'headPipeline': pipeline, **changes}


def _summary(rows):
    return list(rows)


# List MRs omit head_pipeline: mergeable alone must never establish green CI.
assert dw.unreviewed_green({'900': _base_mr}, _now, state=_unreviewed) == {}
_cases = [
    ('overdue, CI passed on this head', {}, _row(), _unreviewed, ['900']),
    ('draft', {'draft': True}, _row(), _unreviewed, []),
    ('CI required', {'detailed_merge_status': 'ci_must_pass'}, _row(), _unreviewed, []),
    ('CI running', {'detailed_merge_status': 'ci_still_running'}, _row(), _unreviewed, []),
    ('CI checking', {'detailed_merge_status': 'checking'}, _row(), _unreviewed, []),
    ('one hour', {'updated_at': (_now - _dt.timedelta(hours=1)).isoformat()}, _row(), _unreviewed, []),
    ('exactly two hours', {'updated_at': (_now - _dt.timedelta(hours=2)).isoformat()}, _row(), _unreviewed, []),
    ('future update', {'updated_at': (_now + _dt.timedelta(hours=1)).isoformat()}, _row(), _unreviewed, []),
    ('invalid update', {'updated_at': 'unknown'}, _row(), _unreviewed, []),
    ('missing update', {'updated_at': None}, _row(), _unreviewed, []),
    ('unknown merge status', {'detailed_merge_status': None}, _row(), _unreviewed, []),
    ('failed pipeline', {}, _row({'status': 'FAILED', 'sha': _sha}), _unreviewed, []),
    ('running pipeline', {}, _row({'status': 'RUNNING', 'sha': _sha}), _unreviewed, []),
    ('skipped pipeline', {}, _row({'status': 'SKIPPED', 'sha': _sha}), _unreviewed, []),
    ('pipeline for another head', {}, _row({'status': 'SUCCESS', 'sha': 'b' * 40}), _unreviewed, []),
    ('pipeline with no head', {}, _row({'status': 'SUCCESS'}), _unreviewed, []),
    ('no pipeline', {}, _row(None), _unreviewed, []),
    ('missing head', {'sha': None}, _row(), _unreviewed, []),
    ('closed MR', {'state': 'closed'}, _row(), _unreviewed, []),
    ('head changed after list', {}, _row(diffHeadSha='b' * 40), _unreviewed, []),
    ('MR merged after list', {}, _row(state='merged'), _unreviewed, []),
    ('MR made a draft after list', {}, _row(draft=True), _unreviewed, []),
]
for _review in ('review:queued', 'review:held', 'review:stacked'):
    _cases.append((_review, {}, _row(), lambda iid, sha, review=_review: review, []))
for _name, _changes, _detail, _state, _expected in _cases:
    _got = dw.unreviewed_green({'900': {**_base_mr, **_changes}}, _now, state=_state,
                               read_pipelines=lambda iids: {'900': _detail})
    assert _summary(_got) == _expected, (_name, _got)
assert dw.unreviewed_green({next(iter(dw.DRAFTS)): _base_mr}, _now, state=_unreviewed) == {}
assert dw.unreviewed_green({}, _now, state=_unreviewed) == {}

with tempfile.TemporaryDirectory() as d:
    d = pathlib.Path(d)
    with patch.object(dw, 'Q', d / 'q'), patch.object(dw, 'PENDING', d / 'p'):
        (dw.Q / 'done').mkdir(parents=True)
        (dw.Q / ('900-' + 'b' * 40 + '.md')).write_text('old review')
        args = {'read_pipelines': lambda iids: {'900': _row()}}
        assert dw.unreviewed_green({'900': _base_mr}, _now, **args) == {'900': (_sha, 3.0, _stamp)}
        archive = dw.PENDING / 'superseded-by-901'
        archive.mkdir(parents=True)
        nested = archive / ('900-' + _sha + '.md')
        nested.write_text('current head archive')
        assert dw.unreviewed_green({'900': _base_mr}, _now, **args) == {}
        nested.unlink()
        (dw.Q / 'done' / ('900-' + _sha + '.md')).write_text('current review')
        assert dw.unreviewed_green({'900': _base_mr}, _now, **args) == {}

# Only overdue, unreviewed candidates spend the budget of one ten-MR request.
_batches = []
def _pipelines(iids):
    _batches.append(iids)
    return {i: _row() for i in iids}
_mrs = {'1': {**_base_mr, 'draft': True},
        next(iter(dw.DRAFTS)): _base_mr,
        '2': {**_base_mr, 'updated_at': _now.isoformat()},
        '3': _base_mr}
_mrs.update({str(i): _base_mr for i in range(900, 912)})
_state = lambda iid, sha: 'review:queued' if iid == '3' else None
_hits = dw.unreviewed_green(_mrs, _now, state=_state, read_pipelines=_pipelines)
_first_batch = tuple(str(i) for i in range(900, 910))
assert tuple(_hits) == _first_batch and _batches == [_first_batch], (_hits, _batches)
_saved = {iid: (sha, at) for iid, (sha, _, at) in _hits.items()}
_next = _now + _dt.timedelta(minutes=15)
_later = dw.unreviewed_green(_mrs, _next, state=_state, read_pipelines=_pipelines, previous=_saved)
assert _batches == [_first_batch, ('910', '911')], _batches
assert _later['900'] == (_sha, 3.25, _stamp), _later
assert _later['911'] == (_sha, 3.25, '2026-12-17T16:15:00Z'), _later

# A failed batch preserves recent exact-head history and creates no new alerts.
_unavailable = Mock(side_effect=OSError('fixture: unavailable'))
assert dw.unreviewed_green(_mrs, _now, state=_state, read_pipelines=_unavailable) == {}
_unavailable.assert_called_once_with(_first_batch)
assert '900' in dw.unreviewed_green(_mrs, _next, state=_state, read_pipelines=lambda ids: None, previous=_saved)
assert '900' not in dw.unreviewed_green(_mrs, _now + _dt.timedelta(hours=3), state=_state,
                                       read_pipelines=lambda ids: None, previous=_saved)
_moved = {**_mrs, '900': {**_base_mr, 'sha': 'b' * 40}}
assert '900' not in dw.unreviewed_green(_moved, _next, state=_state, read_pipelines=_pipelines, previous=_saved)
_current_review = lambda iid, sha: 'review:queued' if iid == '900' else _state(iid, sha)
assert '900' not in dw.unreviewed_green(_mrs, _next, state=_current_review, read_pipelines=_pipelines, previous=_saved)
assert '900' not in dw.unreviewed_green(_mrs, _now, state=_state, read_pipelines=lambda ids: {}, previous=_saved)

# Exercise the actual adapter without contacting GitLab, including the busy and 429 paths.
_result = {'data': {'project': {'mergeRequests': {'nodes': [{'iid': '900', **_row()}]}}}}
def _encoded(d):
    return io.BytesIO(json.dumps(d).encode())
with patch.object(dw.subprocess, 'run', return_value=Mock(returncode=0)), \
        patch.object(dw.urllib.request, 'urlopen', return_value=_encoded(_result)) as request:
    found = dw.review_pipelines('fixture', ('900', '901'))
    assert found == {'900': {'iid': '900', **_row()}}
    request.assert_called_once()
    sent = request.call_args.args[0]
    assert sent.full_url == 'https://gitlab.com/api/graphql'
    assert json.loads(sent.data)['variables'] == {'iids': ['900', '901']}
    assert 'mutation' not in json.loads(sent.data)['query']
with patch.object(dw.subprocess, 'run', return_value=Mock(returncode=1)), \
        patch.object(dw.urllib.request, 'urlopen') as request:
    assert dw.review_pipelines('fixture', ('900',)) is None
    request.assert_not_called()
with patch.object(dw.subprocess, 'run', return_value=Mock(returncode=0)), \
        patch.object(dw.urllib.request, 'urlopen', side_effect=urllib.error.HTTPError('fixture', 429, 'limit', {}, None)) as request:
    assert dw.unreviewed_green(_mrs, _now, state=_state, read_pipelines=lambda ids: dw.review_pipelines('fixture', ids)) == {}
    request.assert_called_once()
with patch.object(dw.subprocess, 'run', return_value=Mock(returncode=0)), \
        patch.object(dw.urllib.request, 'urlopen', return_value=_encoded({'errors': [{}], **_result})) as request:
    assert dw.review_pipelines('fixture', ('900',)) is None
    request.assert_called_once()
# A delayed caller cannot replace a newer snapshot. A caller holding the lock
# excludes other writers, including callbacks in the current scan slot.
from contextlib import ExitStack, redirect_stdout
import fcntl
import http.client

class _FixedClock(_dt.datetime):
    @classmethod
    def now(cls, tz=None):
        return _now


with tempfile.TemporaryDirectory() as d:
    root = pathlib.Path(d)
    path = root / 'blockers.json'
    (root / 'review-tick').mkdir()
    (root / 'review-tick/stalls.json').write_text('{}')
    mr = {**_base_mr, 'iid': 900, 'source_branch': 'codex/fixture', 'title': 'Fixture'}
    calls = Mock()
    def fixture_get(t, path):
        if path.startswith('/merge_requests?'):
            return [mr]
        if path.startswith('/issues?') or path.startswith('/issues/167/notes?'):
            return []
        assert path == '/issues/167', path
        return {'description': 'Owner material'}

    def fixture_blockers(t, mrs, issues, pending):
        return [('brain slot stuck fixture', 'Urgent fixture')] + [
            ('mr unreviewed ' + iid + ' ' + _sha, 'Review !' + iid) for iid in pending]

    with ExitStack() as stack:
        for name, value in {'BLOCKERS': path, 'Q': root / 'q', 'PENDING': root / 'pending', 'CO': root,
                            'HERE': root, 'HB_DIR': root, 'HEARTBEAT': root / 'heartbeat.json'}.items():
            stack.enter_context(patch.object(dw, name, value))
        for name in ('flag_pinned', 'objective_state', 'lane_mail', 'start_company_lane', 'brain_mr_failed',
                     'route_new_issues', 'idea_triage', 'refill_brain_queue', 'sync_review_labels', 'split_oversize',
                     'lint_brain_queue', 'reroute_oversize', 'restage_brain', 'ensure_relay', 'daily_bundle'):
            stack.enter_context(patch.object(dw, name, return_value=[]))
        for name, patch_args in {'token': {'return_value': 'fixture'}, 'get': {'side_effect': fixture_get},
                                 'send': {'side_effect': calls}, 'blockers': {'side_effect': fixture_blockers},
                                 'publisher_unblocked': {'return_value': True}, 'commander_summary': {'return_value': ''},
                                 'ops_visual': {'return_value': ''}, 'live_status': {'return_value': None}}.items():
            stack.enter_context(patch.object(dw, name, **patch_args))
        stack.enter_context(patch.object(dw.subprocess, 'run', return_value=Mock(returncode=0)))
        stack.enter_context(patch.object(dw.time, 'time_ns', return_value=20))
        stack.enter_context(patch.object(_dt, 'datetime', _FixedClock))
        stack.enter_context(patch.object(dw.sys, 'path', list(dw.sys.path)))
        stack.enter_context(patch.dict(dw.sys.modules, {'brain_fallback': Mock(run=Mock(return_value=[]))}))
        fetch = stack.enter_context(patch.object(dw, 'review_pipelines', return_value={'900': _row()}))
        buf = io.StringIO()
        with redirect_stdout(buf):
            assert dw.main() == 1
        assert 'BLOCKER: Urgent fixture' in buf.getvalue() and 'STILL: Urgent fixture' not in buf.getvalue()
        dw.restage_brain.assert_called_once_with('fixture')
        first = path.read_bytes()
        assert json.loads(first)['unreviewed_ci'] == {'900': [_sha, _stamp]}
        assert not list(root.glob('.blockers-*'))
        fetch.assert_called_once_with('fixture', ('900',))
        older = {**mr, 'sha': 'b' * 40}
        assert dw.publish_live_blockers('fixture', {'900': older}, [], 19) == ['STILL: Urgent fixture']
        assert path.read_bytes() == first
        with path.with_name('duty-watch-blockers.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            assert dw.publish_live_blockers('fixture', {'900': mr}, [], 21) == ['STILL: Urgent fixture']
        assert path.read_bytes() == first
        assert dw.publish_live_blockers('fixture', {'900': mr}, [], 21) == ['STILL: Urgent fixture']
        assert json.loads(path.read_text())['unreviewed_ci'] == {'900': [_sha, _stamp]}
        assert [args[1:3] for args, _ in calls.call_args_list].count(('POST', '/issues/167/notes')) == 1
        fetch.assert_called_once()
        # Transient merge checks and board comments must not re-announce the same head.
        transient = {**mr, 'detailed_merge_status': 'checking'}
        dw.publish_live_blockers('fixture', {'900': transient}, [], 22)
        assert json.loads(path.read_text())['unreviewed_ci'] == {'900': [_sha, _stamp]}
        dw.publish_live_blockers('fixture', {'900': mr}, [], 23)
        commented = {**mr, 'updated_at': _now.isoformat()}
        dw.publish_live_blockers('fixture', {'900': commented}, [], 24)
        assert any('Review !900' in text for text in dw.publish_live_blockers('fixture', {'900': mr}, [], 25)) is False
        assert [args[1:3] for args, _ in calls.call_args_list].count(('POST', '/issues/167/notes')) == 1
        assert json.loads(path.read_text())['unreviewed_ci'] == {'900': [_sha, _stamp]}
        # Publication failure keeps the pending announcement, but not another CI read.
        path.unlink()
        fetch.reset_mock()
        for operation in ('PUT', 'POST'):
            calls.reset_mock()
            def rejected(t, method, endpoint, body):
                if method == operation:
                    raise OSError('fixture: board unavailable')
            with patch.object(dw, 'send', side_effect=rejected):
                try:
                    dw.publish_live_blockers('fixture', {'900': mr}, [], 30)
                except OSError:
                    pass
                else:
                    raise AssertionError('publication failure was hidden')
            result = dw.publish_live_blockers('fixture', {'900': mr}, [], 31)
            assert 'BLOCKER: Review !900' in result, result
            assert [args[1:3] for args, _ in calls.call_args_list].count(('POST', '/issues/167/notes')) == 1
            path.unlink()
        # Interrupted HTTP bodies are unavailable evidence, never a crashed watch.
        with patch.object(dw.urllib.request, 'urlopen', side_effect=http.client.IncompleteRead(b'fixture', 1)):
            assert dw.unreviewed_green(_mrs, _now, state=_state,
                read_pipelines=lambda ids: dw.review_pipelines('fixture', ids)) == {}
print('unreviewed green MRs: same-head, batch limit, retention, transport and tick concurrency passed')
