// Unused: nothing imports this file. It stood in for src/app/linkedEvidence.ts before the Teamwork Graph integration,
// and it is kept only so this code matches the deployed version (2.3.0).
// It met the same contract without the graph: first the ticket, as the user (FORBIDDEN if they cannot see it, like
// getPanelView), then 'unavailable': the ticket block shows "Linked evidence is not available on this site."
import { forbidden } from '../../app/access';
import type { AppDeps } from '../../app/wiring';
import type { LinkedItem, Viewer } from '../../core/types';

export async function loadLinkedEvidence(d: AppDeps, _v: Viewer, issueKey: string): Promise<LinkedItem[] | 'unavailable'> {
  if (!(await d.jira.getIssueBrief(issueKey, 'user'))) throw forbidden();
  return 'unavailable';
}
