// Resolvers of the ticket block (jira:issueContext): getPanelView, saveAnswer, evaluateNow, loadLinkedEvidence.
// Who can: see the block and use Evaluate now, whoever sees the ticket in Jira; answer, whoever can comment on it.
// The use cases check it with getIssueBrief(…, 'user'), which asks Jira with the viewer's session.
// The ticket is the one in the invocation's context (the one Forge opened); the payload's issueKey is used only if there is no context.
import { forbidden } from '../../app/access';
import { PanelError, answerQuestion, evaluateNow } from '../../app/answerQuestion';
import { getPanelView } from '../../app/views';
import { loadLinkedEvidence } from '../../app/linkedEvidence';
import { text, type Payload, type ResolverCall, type Session } from './kit';

const MAX_KEY = 255;
const MAX_OP_ID = 200;

/** The open ticket according to Forge. A payload that names another ticket is FORBIDDEN; with no context, the payload's one */
function issueKey(p: Payload, s: Session): string {
  if (s.issueKey === undefined || s.issueKey === null) return text(p, 'issueKey', MAX_KEY);
  if (p.issueKey !== undefined && p.issueKey !== s.issueKey) throw forbidden();
  return s.issueKey;
}

export const PANEL_RESOLVERS: Record<string, ResolverCall> = {
  getPanelView: (d, v, p, s) => getPanelView(d, v, { issueKey: issueKey(p, s) }),
  saveAnswer: (d, v, p, s) => {
    const key = issueKey(p, s);
    const opId = text(p, 'opId', MAX_OP_ID);
    // The use case checks the length; here only that it is text, with the same code the UI shows
    if (typeof p.text !== 'string') throw new PanelError('BAD_TEXT');
    return answerQuestion(d, v, { issueKey: key, text: p.text, opId });
  },
  evaluateNow: (d, v, p, s) => evaluateNow(d, v, { issueKey: issueKey(p, s) }),
  loadLinkedEvidence: (d, v, p, s) => loadLinkedEvidence(d, v, issueKey(p, s)),
};
