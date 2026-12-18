// #205 (slice 1 of #51): plan the refresh of the GitLab raised-hands issue. Pure: injected data only.
const IDS = /<!--\s*hand-ids:\s*([^>]*?)\s*-->/;
const idsOf = (text) => {
  const m = IDS.exec(text ?? '');
  return m ? m[1].split(',').map((s) => s.trim()).filter(Boolean) : [];
};

export function planRaisedHandsRefresh({markdown, issues}) {
  const open = issues.filter((i) => (i.state === 'opened' || i.state === 'open') && (i.labels ?? []).includes('raised-hands'));
  if (open.length > 1) throw new Error(`more than one open raised-hands issue: ${open.map((i) => `#${i.iid}`).join(', ')}`);
  const before = new Set(idsOf(open[0]?.description));
  const commentOn = idsOf(markdown).filter((id) => !before.has(id));
  return open.length ? {action: 'update', iid: open[0].iid, body: markdown, commentOn} : {action: 'create', body: markdown, commentOn};
}
