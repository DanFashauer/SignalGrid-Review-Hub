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
print('unreviewed MRs: 6/6')
