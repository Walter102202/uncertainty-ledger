// Shape of record_evaluation: exclusion_reason is asked for only with excluded. If it is missing there, it becomes NO_REASON;
// outside excluded it is ignored. A detail like this must not throw away the whole evaluation.
const NO_REASON = 'No reason given';
// Neither source nor dropped is taken from the model.
// Quotes keep the text received; if several sources match, the
// summary wins, then the description, then the comment order. The title has no author or date (they stay null);
// the description carries those of its current version (IssueSnap.descriptionSource), and that date goes in the id.
// The list classifies the children; the epic appears only if it was classified explicitly.
import type { EpicSnapshot, Evaluation, IssueSnap, QuestionDraft, Quote, Source, TestKey, TestStatus, Verdict } from '../types';
import { fallbackQuestion } from '../questions/templates';

const TESTS = ['permitted_purpose', 'technological', 'uncertainty', 'experimentation'] as const;
const VERDICTS = ['proof_on_file', 'routine', 'needs_answer'] as const;
const STATUSES = ['shown', 'missing', 'not_applicable'] as const;
const ROLES = ['research', 'support', 'excluded'] as const;

type RawQuote = Pick<Quote, 'issue' | 'text'>;
type RawTest = { status: TestStatus; quote?: RawQuote | null };
type IssueAssessment = Evaluation['issues'][number];
type RawAssessment = Omit<IssueAssessment, 'exclusionReason'> & { exclusion_reason?: string | null };

export class EvaluationFormatError extends Error {
  /** fields: which fields failed and with which type they arrived (never their content), for the regression diagnostics */
  constructor(fields: string[] = []) {
    super(fields.length > 0 ? `Invalid evaluation arguments (${fields.join(', ')})` : 'Invalid evaluation arguments');
    this.name = 'EvaluationFormatError';
  }
}

/** Type of a value for the error message: names the shape, does not copy the content */
const kindOf = (x: unknown): string => (x === null ? 'null' : Array.isArray(x) ? 'array' : typeof x);

/**
 * A nested field that arrives as JSON text is read as the object or list it contains (regression in Forge on
 * 2026-12-09: Sonnet got the verdict right but 6 of 30 answers were rejected for their shape). If the text is not JSON,
 * it stays as is and validation rejects it.
 */
function unwrapJsonText(x: unknown): unknown {
  if (typeof x !== 'string') return x;
  const t = x.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return x;
  try { return JSON.parse(t) as unknown; } catch { return x; }
}

const SPILL_KEY = '__spilled_value__';
/**
 * Regression in Forge on 2026-12-09 (Sonnet, 3 runs): 6 of 30 answers put the rest of the arguments inside the
 * text of one field ("evidence": "[…], \"tests\": {…}, …"). If a text field that starts with '[' or '{' does not parse
 * on its own, it is read as the start of the object: its value and the fields that came after it. Those fields only fill
 * the missing ones; they never replace one that arrived as a field. If it cannot be read, the arguments stay as they are.
 */
function rebuildSpilled(args: Record<string, unknown>): Record<string, unknown> {
  let out = args;
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== 'string') continue;
    const t = value.trim();
    if (!(t.startsWith('[') || t.startsWith('{'))) continue;
    try { JSON.parse(t); continue; } catch { /* does not parse on its own: it may carry more fields after it */ }
    let parsed: unknown = null;
    for (const body of [t, t.replace(/\}\s*$/, '')]) {
      try { parsed = JSON.parse(`{"${SPILL_KEY}":${body}}`); break; } catch { parsed = null; }
    }
    if (!isObject(parsed)) continue;
    const { [SPILL_KEY]: own, ...more } = parsed;
    out = { ...out, [key]: own };
    for (const [k, v] of Object.entries(more)) if (out[k] === undefined) out = { ...out, [k]: v };
  }
  return out;
}

const isObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);
const isOneOf = <T extends string>(x: unknown, options: readonly T[]): x is T =>
  options.some(option => option === x);
const isList = <T>(x: unknown, valid: (item: unknown) => item is T): x is T[] =>
  Array.isArray(x) && Array.from(x).every(valid);
const isQuote = (x: unknown): x is RawQuote =>
  isObject(x) && typeof x.issue === 'string' && typeof x.text === 'string';
const isTest = (x: unknown): x is RawTest =>
  isObject(x) && isOneOf(x.status, STATUSES) && (x.quote === undefined || x.quote === null || isQuote(x.quote));
const isTests = (x: unknown): x is Record<TestKey, RawTest> =>
  isObject(x) && TESTS.every(key => isTest(x[key]));
const isAssessment = (x: unknown): x is RawAssessment =>
  isObject(x) && typeof x.key === 'string' && isOneOf(x.role, ROLES)
    && !('exclusionReason' in x)
    && (x.exclusion_reason === undefined || x.exclusion_reason === null || typeof x.exclusion_reason === 'string');
const isQuestion = (x: unknown): x is QuestionDraft =>
  isObject(x) && typeof x.issue === 'string' && isOneOf(x.test, TESTS) && typeof x.text === 'string';

function normalize(text: string): string {
  return text.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/\s+/g, ' ').trim();
}

// A question from the model is posted to Jira as is only if it is a short question (ends in '?', up to 300
// characters) and passes three checks (2026-12-09, decided after a review with sources):
// 1. each span inside double quotes appears, as is (with the quote normalization), in the title, the description
//    or a comment not written by the app, on the same ticket as the question;
// 2. each sentence that asks (ends in '?') starts with what, which, how or why, after the context about that
//    ticket ("In KEY:", "In KEY," or "In KEY you wrote "…""): no yes/no and no "…, correct?". A context sentence before
//    the question may stay, such as "In KEY two pull requests were closed without merge." (prompt, linked_evidence);
// 3. outside the quotes there are no words of legal conclusion or confirmation: qualif*, eligib*, credit*, confirm*, correct*.
// If one fails, the fixed question for that test is used, quoting a verified sentence from that ticket if there is one: the first
// verified one in the model's question or, if none, the verified quote for that test on that ticket.
// The app never writes the engineer's answer and never says whether something qualifies.
const MAX_QUESTION_CHARS = 300;
const LEGAL_WORDS = /\b(?:qualif|eligib|credit)/i;
const LEGAL_OR_CONFIRM_WORDS = /\b(?:qualif|eligib|credit|confirm|correct)/i;
const ASKS = /^(?:what|which|how|why)\b/i;
const QUOTED = '<q>';
const escapeRegExp = (x: string): string => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Normalizes and splits what is inside double quotes: the quoted spans and the rest, with <q> in their place. null if a quote mark is not closed */
function splitQuotes(text: string): { spans: string[]; rest: string } | null {
  const parts = normalize(text).split('"');
  if (parts.length % 2 === 0) return null;
  return { spans: parts.filter((_, k) => k % 2 === 1), rest: parts.map((p, k) => (k % 2 === 1 ? QUOTED : p)).join('') };
}

/** Check 2 on the text without the quotes: there is at least one sentence that asks, and all of them are open questions */
function asksOpenly(rest: string, issue: string): boolean {
  const context = new RegExp(`^In ${escapeRegExp(issue)}(?:\\s*[:,]|(?:\\s+[A-Za-z]+){1,3}\\s+${QUOTED}\\s*[.,:;]?)\\s*`);
  const asking = rest.split(/(?<=[.?!])\s+/).map(x => x.replace(context, '')).filter(x => x.endsWith('?'));
  return asking.length > 0 && asking.every(x => ASKS.test(x));
}

function asAppQuestion({ issue, test, text }: QuestionDraft, i: IssueSnap, testQuote: Quote | null): QuestionDraft {
  const t = text.trim();
  const parts = splitQuotes(t);
  const verified = parts ? parts.spans.filter(span => locateSource(i, span) !== null) : [];
  const passes = parts !== null && t.endsWith('?') && t.length <= MAX_QUESTION_CHARS
    && verified.length === parts.spans.length && asksOpenly(parts.rest, issue) && !LEGAL_OR_CONFIRM_WORDS.test(parts.rest);
  if (passes) return { issue, test, text: t.includes(issue) ? t : `In ${issue}: ${t}` };
  const testText = testQuote !== null && testQuote.issue === issue ? normalize(testQuote.text) : null;
  return fallbackQuestion(issue, test, verified[0] ?? (testText !== null && !testText.includes('"') ? testText : null));
}

/**
 * The model's reason (shown, and kept in the result row) goes only through check 3, without confirm or correct: a
 * legitimate reason may say "confirmatory testing". Words inside a quote found in a ticket of the epic
 * are the engineer's and do not count; inside a quote that is not found, they do
 */
function hasLegalWords(reason: string, issues: IssueSnap[]): boolean {
  const parts = normalize(reason).split('"');
  if (parts.length % 2 === 0) return LEGAL_WORDS.test(reason);
  return LEGAL_WORDS.test(parts.filter((p, k) => k % 2 === 0 || !issues.some(i => locateSource(i, p) !== null)).join(' '));
}

/** The reason the app builds from the result and the tickets of the verified quotes, when the model's reason does not pass */
function builtReason(verdict: Verdict, keys: string[], missing: TestKey[]): string {
  const where = keys.length > 0 ? ` in ${keys.join(', ')}` : '';
  if (verdict === 'proof_on_file') return `Each of the four tests has a verified quote${where}.`;
  if (verdict === 'routine') return `The record${where} shows routine work.`;
  return missing.length > 0 ? `Proof is not complete: ${missing.join(', ')} need a verified quote.` : `The record${where} needs an answer from the engineer.`;
}

function locateSource(i: IssueSnap, text: string, test?: TestKey): Source | null {
  const needle = normalize(text);
  if ([...needle].length < 12 || needle.split(' ').filter(word => /[\p{L}\p{N}]/u.test(word)).length < 3) {
    return null;
  }
  const matches = (body: string) => normalize(body).includes(needle);
  if (test !== 'uncertainty' && test !== 'experimentation' && matches(i.summary)) {
    return { kind: 'summary', id: 'issue:' + i.id + ':summary', author: null, date: null };
  }
  if (matches(i.description)) {
    const { author, date } = i.descriptionSource;
    return { kind: 'description', id: 'issue:' + i.id + ':description' + (date ? '@' + date : ''), author, date };
  }
  const comment = i.comments.find(c => !c.byApp && matches(c.body));
  if (!comment) return null;
  const edited = comment.updated !== null && comment.updated !== comment.created;
  const date = edited ? comment.updated : comment.created;
  return { kind: 'comment', id: 'comment:' + comment.id + '@' + date, author: edited ? comment.updateAuthor : comment.author, date };
}

export function verifyEvaluation(args: unknown, s: EpicSnapshot): Evaluation {
  if (!isObject(args)) throw new EvaluationFormatError([`arguments: ${kindOf(args)}`]);
  if ('infoSought' in args) throw new EvaluationFormatError(['infoSought: not allowed']);
  const a = rebuildSpilled(args);
  if ('infoSought' in a) throw new EvaluationFormatError(['infoSought: not allowed']);
  const { verdict, reason } = a;
  // A list the model did not send (the key is missing) adds no proof: it counts as empty. Regression in Forge on
  // 2026-12-10, adv-01: Haiku gave the right result without the evidence key. issues and tests are still required
  const listOrEmpty = (v: unknown): unknown => (v === undefined ? [] : unwrapJsonText(v));
  const evidence = listOrEmpty(a.evidence);
  const tests = unwrapJsonText(a.tests);
  const issues = unwrapJsonText(a.issues);
  const questions = listOrEmpty(a.questions);
  const infoSought = listOrEmpty(a.info_sought);
  const bad: string[] = [];
  if (!isOneOf(verdict, VERDICTS)) bad.push(`verdict: ${kindOf(verdict)}`);
  if (typeof reason !== 'string') bad.push(`reason: ${kindOf(reason)}`);
  if (!isList(evidence, isQuote)) bad.push(`evidence: ${kindOf(evidence)}`);
  if (!isTests(tests)) bad.push(`tests: ${kindOf(tests)}`);
  if (!isList(issues, isAssessment)) bad.push(`issues: ${kindOf(issues)}`);
  if (!isList(questions, isQuestion)) bad.push(`questions: ${kindOf(questions)}`);
  if (!isList(infoSought, isQuote)) bad.push(`info_sought: ${kindOf(infoSought)}`);
  if (bad.length > 0 || !isOneOf(verdict, VERDICTS) || typeof reason !== 'string' || !isList(evidence, isQuote)
    || !isTests(tests) || !isList(issues, isAssessment) || !isList(questions, isQuestion) || !isList(infoSought, isQuote)) {
    throw new EvaluationFormatError(bad);
  }

  const epic = s.epic.key;
  const issuesByKey = new Map([s.epic, ...s.issues].map(issue => [issue.key, issue]));
  const roles = new Map<string, IssueAssessment | null>();
  for (const { key, role, exclusion_reason } of issues) {
    if (!issuesByKey.has(key)) continue;
    const previous = roles.get(key);
    if (previous === undefined) roles.set(key, { key, role, exclusionReason: role === 'excluded' ? (exclusion_reason?.trim() || NO_REASON) : null });
    else if (previous?.role !== role) roles.set(key, null);
  }
  const assessments: IssueAssessment[] = [];
  for (const key of issuesByKey.keys()) {
    if (key === epic && !roles.has(key)) continue;
    assessments.push(roles.get(key) ?? { key, role: 'excluded', exclusionReason: 'Not classified' });
  }
  const excluded = new Set(assessments.filter(i => i.role === 'excluded').map(i => i.key));

  const dropped: RawQuote[] = [];
  function checkQuote({ issue, text }: RawQuote, test?: TestKey): Quote | null {
    const i = issuesByKey.get(issue);
    const source = i && !(test === 'experimentation' && issue === epic) ? locateSource(i, text, test) : null;
    if (source) return { issue, text, source };
    dropped.push({ issue, text });
    return null;
  }
  function checkList(quotes: RawQuote[]): Quote[] {
    return quotes.map(q => checkQuote(q)).filter(q => q !== null);
  }
  const checkTest = (test: TestKey): Evaluation['tests'][TestKey] => {
    const raw = tests[test];
    const quote = raw.quote ? checkQuote(raw.quote, test) : null;
    return { status: raw.status === 'shown' && quote === null ? 'missing' : raw.status, quote };
  };

  const verifiedEvidence = checkList(evidence).slice(0, 4);
  const verifiedTests = {
    permitted_purpose: checkTest('permitted_purpose'),
    technological: checkTest('technological'),
    uncertainty: checkTest('uncertainty'),
    experimentation: checkTest('experimentation'),
  };
  const missing = TESTS.filter(test => {
    const { status, quote } = verifiedTests[test];
    if (status !== 'shown' || quote === null) return true;
    if (test === 'uncertainty' && quote.issue === epic) return false;
    return (test === 'uncertainty' || test === 'experimentation') && excluded.has(quote.issue);
  });
  const downgraded = verdict === 'proof_on_file' && missing.length > 0;
  const verifiedVerdict = downgraded ? 'needs_answer' : verdict;
  const verifiedQuestions: QuestionDraft[] = [];
  if (verifiedVerdict === 'needs_answer') {
    const children = s.issues.map(i => i.key).filter(key => key !== epic && !excluded.has(key));
    const defaultIssue = children.find(key => roles.get(key)?.role === 'research') ?? children[0] ?? epic;
    const fallback = (test: TestKey) => {
      const rejectedIssue = verifiedTests[test].quote === null ? tests[test].quote?.issue : undefined;
      const issue = rejectedIssue !== undefined && children.includes(rejectedIssue) ? rejectedIssue : defaultIssue;
      return fallbackQuestion(issue, test);
    };
    // A model question about a test already shown with a verified quote is not asked: that test is not missing
    const candidates = downgraded
      ? missing.map(fallback)
      : questions.filter(q => issuesByKey.has(q.issue) && missing.includes(q.test))
        .map(q => asAppQuestion(q, issuesByKey.get(q.issue)!, verifiedTests[q.test].quote));
    if (candidates.length === 0) candidates.push(fallback(missing[0] ?? 'uncertainty'));
    for (const q of candidates) {
      if (verifiedQuestions.some(prev => prev.issue === q.issue && prev.text === q.text)) continue;
      verifiedQuestions.push(q);
      if (verifiedQuestions.length === 3) break;
    }
  }
  // info_sought: up to 3 quotes, and none with routine (there is nothing to claim).
  const verifiedInfo = verifiedVerdict === 'routine' ? [] : checkList(infoSought).slice(0, 3);
  // A proof_on_file without evidence carries the quotes that support it: uncertainty and experimentation.
  const finalEvidence = verifiedVerdict === 'proof_on_file' && verifiedEvidence.length === 0
    ? [verifiedTests.uncertainty.quote, verifiedTests.experimentation.quote].filter((q): q is Quote => q !== null)
    : verifiedEvidence;
  const quotedKeys = [...new Set([...TESTS.map(test => verifiedTests[test].quote), ...finalEvidence]
    .filter((q): q is Quote => q !== null).map(q => q.issue))];
  const modelReason = hasLegalWords(reason, [s.epic, ...s.issues]) ? builtReason(verifiedVerdict, quotedKeys, missing) : reason;
  return {
    verdict: verifiedVerdict,
    reason: downgraded ? `Proof is not complete: ${missing.join(', ')} need a verified quote.` : modelReason,
    evidence: finalEvidence, tests: verifiedTests,
    issues: assessments, questions: verifiedQuestions, infoSought: verifiedInfo, dropped,
  };
}
