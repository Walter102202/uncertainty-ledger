// The only thing the manifest names (handler: entry/index.<name>). Here each function is only bound to its code.
// Screens: panel (jira:issueContext), page (jira:globalPage), admin (jira:adminPage). Each one exposes only its resolvers.
// issueStatus: the status label of the ticket block (dynamicProperties of jira:issueContext).
// No UI: queueConsumer (the ul-work queue), jiraEvents (Jira events), appLifecycle (install and upgrade), hourly.
// Rovo: proofStatusAction and openQuestionsAction, the agent's two read-only actions.
import { makeForgeQueue } from '../adapters/forge/queue';
import { isMissingTable } from '../adapters/forge/sqlErrors';
import { runGetProofStatus, runListOpenQuestions, type OpenQuestionsAnswer, type ProofStatusAnswer } from './actions';
import { consume } from './consumers';
import { makeDeps } from './deps';
import { ADMIN_RESOLVERS } from './resolvers/admin';
import { diagResolvers, diagnosticsEnabledFor } from './resolvers/diag';
import { makeResolver, type Edge, type ResolverCall } from './resolvers/kit';
import { PAGE_RESOLVERS } from './resolvers/page';
import { PANEL_RESOLVERS } from './resolvers/panel';
import { issueStatus as statusFor, type IssueStatus } from './status';
import { onJiraEvent, onLifecycle, onSchedule } from './triggers';

/** New Deps on each call; a database without tables (migrations have not run yet) answers SETTING_UP */
export const EDGE: Edge = { deps: () => makeDeps(), notReady: isMissingTable };

export const RESOLVERS_BY_FUNCTION: Record<'panel' | 'page' | 'admin', Record<string, ResolverCall>> = {
  panel: PANEL_RESOLVERS,
  page: PAGE_RESOLVERS,
  admin: { ...ADMIN_RESOLVERS, ...diagResolvers({ enabled: (site) => diagnosticsEnabledFor(site) }) },
};

export const panel = makeResolver(RESOLVERS_BY_FUNCTION.panel, EDGE);
export const page = makeResolver(RESOLVERS_BY_FUNCTION.page, EDGE);
export const admin = makeResolver(RESOLVERS_BY_FUNCTION.admin, EDGE);

/** dynamicProperties of jira:issueContext: the epic's result as a label. Never throws */
export async function issueStatus(payload: unknown, context?: unknown): Promise<IssueStatus> {
  return statusFor(EDGE, payload, context);
}

/** Queue consumer: event.body is a QueueMsg. Never throws */
export async function queueConsumer(event: unknown): Promise<void> {
  await consume(() => makeDeps(), (event as { body?: unknown } | undefined)?.body);
}

/** Comments, hours and ticket changes. Never throws */
export async function jiraEvents(event: unknown): Promise<void> {
  await onJiraEvent(() => makeDeps(), event);
}

/** avi:forge:installed:app and avi:forge:upgraded:app. Uses only the queue. Never throws */
export async function appLifecycle(_event?: unknown): Promise<void> {
  await onLifecycle(() => makeForgeQueue());
}

/** Hourly scheduledTrigger. Uses only the queue. Never throws */
export async function hourly(): Promise<void> {
  await onSchedule(() => makeForgeQueue());
}

/** get-proof-status action of the Rovo agent: Forge calls it with (payload, context). Never throws */
export async function proofStatusAction(payload: unknown, context?: unknown): Promise<ProofStatusAnswer> {
  return runGetProofStatus(EDGE, payload, context);
}

/** list-open-questions action of the Rovo agent. Never throws */
export async function openQuestionsAction(payload: unknown, context?: unknown): Promise<OpenQuestionsAnswer> {
  return runListOpenQuestions(EDGE, payload, context);
}
