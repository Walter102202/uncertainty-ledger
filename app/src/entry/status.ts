// The status label of jira:issueContext (dynamicProperties): shown with the block collapsed, next to its name.
// Jira asks for it when the ticket opens and each time the block is collapsed. It shows the same as the block header
// (headerLozenge) for the viewer, with their session. When in any doubt it shows nothing: Jira uses the manifest.
import { getPanelView } from '../app/views';
import { headerLozenge } from '../frontend/shared/panelLogic';
import type { Edge } from './resolvers/kit';
import { sessionViewer } from './resolvers/kit';

export type IssueStatus = { status?: { type: 'lozenge'; value: { label: string; type: string } } };

export async function issueStatus(edge: Edge, payload: unknown, context: unknown): Promise<IssueStatus> {
  try {
    const issueKey = (payload as { extension?: { issue?: { key?: unknown } } } | undefined)?.extension?.issue?.key;
    if (typeof issueKey !== 'string' || issueKey === '') return {};
    const c = context as { principal?: { accountId?: unknown }; accountId?: unknown } | undefined;
    const d = edge.deps();
    const v = await sessionViewer(d, c?.principal?.accountId ?? c?.accountId);
    const s = headerLozenge(await getPanelView(d, v, { issueKey, lozengeOnly: true }));
    return s ? { status: { type: 'lozenge', value: { label: s.text, type: s.appearance } } } : {};
  } catch {
    return {};
  }
}
