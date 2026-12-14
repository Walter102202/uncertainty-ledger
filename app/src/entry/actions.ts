// The two actions of the Rovo agent: get-proof-status and list-open-questions. Read only: they read the
// database and Jira as the person asking; they do not call the model or the graph.
// Forge calls an action's function with (payload, context) (checked on a demo site, 2026-12-09):
// - the person asking: context.principal.accountId. Never the inputs or payload.context, which travel with the chat (the Rovo docs:
//   "Your app should never rely on values passed as inputs to perform critical checks like authorization");
// - the ticket: the one the person names (payload.issueKey) and, if they name none, the open one (payload.context.jira.issueKey).
// They never throw: they return a small object for the agent. If something fails, { message } with a fixed text the agent repeats.
import { message as errorText } from '../app/evaluateEpic';
import { PROOF_MSG, ProofStatusError, getProofStatus, listOpenQuestions, type ProofStatus } from '../app/proofStatus';
import type { AppDeps } from '../app/wiring';
import type { Verdict, Viewer } from '../core/types';
import { SETTING_UP_TEXT } from './errors';
import { sessionViewer, type Edge } from './resolvers/kit';

/** Fixed texts of the actions, in English, besides those in PROOF_MSG */
export const ACTION_MSG = {
  noTicket: 'Open a Jira ticket or name one by its key, for example ABC-123.',
  notFound: (key: string): string => `I can't find ${key}, or you don't have access to it.`,
  noQuestions: 'Uncertainty Ledger has no open questions for you.',
  internal: 'Something went wrong. Try again.',
} as const;

/** The label of each result, the same as in the app; with no result, the agent's text */
const RESULT_LABEL: Record<Verdict | 'none', string> = {
  proof_on_file: 'Proof on file', routine: 'Routine: not claimed', needs_answer: 'Needs an answer', none: 'Not evaluated yet',
};

/** A Jira key: project (a letter, then letters, digits or _) and number */
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

type Json = Record<string, unknown>;
const obj = (x: unknown): Json => (x && typeof x === 'object' ? x as Json : {});
const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() !== '' ? x.trim() : null);

export interface ActionInput { accountId: string | null; issueKey: string | null }

/** The person asking: only context.principal.accountId, which Forge sets */
const askerOf = (context: unknown): string | null => str(obj(obj(context).principal).accountId);

/** Who is asking and which ticket: the named one wins over the open one. The key goes in upper case */
export function readActionInput(payload: unknown, context: unknown): ActionInput {
  const p = obj(payload);
  const named = str(p.issueKey);
  const open = str(obj(obj(p.context).jira).issueKey);
  const key = named ?? open;
  return { accountId: askerOf(context), issueKey: key ? key.toUpperCase() : null };
}

export type ProofStatusAnswer =
  | ({ ticket: string; result: string } & ProofStatus)
  | { ticket?: string; message: string };
export type OpenQuestionsAnswer =
  | { questions: { ticket: string; question: string; askedAt: string }[]; message?: string }
  | { message: string };

/** What both actions share: deps, the session Viewer and the error turned into a fixed text */
async function withSession<T>(edge: Edge, context: unknown, accessText: string, run: (d: AppDeps, v: Viewer) => Promise<T>): Promise<T | { message: string }> {
  let d: AppDeps;
  let v: Viewer;
  try {
    d = edge.deps();
  } catch (e) {
    console.error(`rovo action error: ${errorText(e)}`);
    return { message: ACTION_MSG.internal };
  }
  try {
    // With no account in the context, or if Jira does not answer as that person, access cannot be checked
    v = await sessionViewer(d, askerOf(context));
  } catch {
    return { message: accessText };
  }
  try {
    return await run(d, v);
  } catch (e) {
    if (e instanceof ProofStatusError) return { message: e.message };
    let setup = false;
    try { setup = edge.notReady(e); } catch { /* carries on as an internal error */ }
    if (setup) return { message: SETTING_UP_TEXT };
    console.error(`rovo action error: ${errorText(e)}`);
    return { message: ACTION_MSG.internal };
  }
}

/** get-proof-status: the proof status of the epic of the named or open ticket, if the person asking can see that ticket */
export async function runGetProofStatus(edge: Edge, payload: unknown, context: unknown): Promise<ProofStatusAnswer> {
  const { issueKey } = readActionInput(payload, context);
  if (!issueKey || !ISSUE_KEY.test(issueKey)) return { message: ACTION_MSG.noTicket };
  return withSession<ProofStatusAnswer>(edge, context, PROOF_MSG.accessUnknown, async (d, v) => {
    try {
      const s = await getProofStatus(d, v, issueKey);
      if ('notFound' in s) return { ticket: issueKey, message: ACTION_MSG.notFound(issueKey) };
      return { ticket: issueKey, result: RESULT_LABEL[s.verdict ?? 'none'], ...s };
    } catch (e) {
      // Ticket outside an epic, or inactive project: say which ticket this is about. Without checked access, nothing
      if (e instanceof ProofStatusError && e.code !== 'ACCESS_UNKNOWN') return { ticket: issueKey, message: e.message };
      throw e;
    }
  });
}

/** list-open-questions: the open questions asked of the person asking, on tickets they can still see */
export async function runListOpenQuestions(edge: Edge, _payload: unknown, context: unknown): Promise<OpenQuestionsAnswer> {
  return withSession<OpenQuestionsAnswer>(edge, context, PROOF_MSG.accessUnknownList, async (d, v) => {
    const questions = (await listOpenQuestions(d, v)).map((q) => ({ ticket: q.issue, question: q.question, askedAt: q.askedAt }));
    return questions.length > 0 ? { questions } : { questions, message: ACTION_MSG.noQuestions };
  });
}
