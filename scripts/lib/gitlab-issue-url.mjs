/**
 * Exact project/IID web URL aliases returned for a native GitLab issue.
 * https://docs.gitlab.com/user/work_items/ documents the move to work_items.
 * REST issue reads remain /api/v4/projects/:id/issues/:iid; URL shape never
 * substitutes for the caller's numeric project, issue kind or privacy checks.
 */
export function gitLabIssueSource(projectUrl, iid, webUrl) {
  if (typeof projectUrl !== "string" || !/^https:\/\/gitlab\.com(?:\/[\w][\w.-]*){2,}$/.test(projectUrl)
    || projectUrl.includes("..") || /\s/.test(projectUrl) || !Number.isSafeInteger(iid) || iid < 1) return null;
  const issueUrl = `${projectUrl}/-/issues/${iid}`;
  const workItemUrl = `${projectUrl}/-/work_items/${iid}`;
  if (webUrl === workItemUrl) return workItemUrl;
  return webUrl === issueUrl || webUrl === `${projectUrl}/issues/${iid}` ? issueUrl : null;
}
