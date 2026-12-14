// PROVISIONAL (2026-12-08). DELETE ON MERGE with src/app/linkedEvidence.ts.
// On merge: in src/entry/resolvers/panel.ts change the import from '../provisional/linkedEvidence' to '../../app/linkedEvidence'.
// Meanwhile it meets the same contract without the graph: first the ticket, as the user (FORBIDDEN if they cannot see it, like
// getPanelView), then 'unavailable': the ticket block shows "Linked evidence is not available on this site."
import { forbidden } from '../../app/access';
import type { AppDeps } from '../../app/wiring';
import type { LinkedItem, Viewer } from '../../core/types';

export async function loadLinkedEvidence(d: AppDeps, _v: Viewer, issueKey: string): Promise<LinkedItem[] | 'unavailable'> {
  if (!(await d.jira.getIssueBrief(issueKey, 'user'))) throw forbidden();
  return 'unavailable';
}
