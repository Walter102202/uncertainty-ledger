// The function the model must call in each evaluation, in the shape @forge/llm asks for (Tool).
// Its arguments, in snake_case: verdict, reason, evidence, tests, issues
// (with exclusion_reason), questions and info_sought. Each quote is { issue, text } and the verifier (verify.ts)
// adds its source and passes them to Evaluation. Shape fixed on 2026-12-08, after a cross review.
// The order of the properties is on purpose: first each ticket and each test with its quote, then the
// result. With the function forced, the model writes in that order, so it decides after looking.
// This file does not import @forge/*: the core does not know Forge. The test checks the type.

const quote = {
  type: 'object',
  properties: {
    issue: { type: 'string', description: 'Key of the epic or ticket where the words appear.' },
    text: {
      type: 'string',
      description: "Words copied exactly from that issue's summary, description or one of its comments, in their original language: a whole sentence or a contiguous part of one, at least three words and 12 characters. No paraphrase, no translation, no \"...\".",
    },
  },
  required: ['issue', 'text'],
  additionalProperties: false,
};

const test = (what: string) => ({
  type: 'object',
  description: what,
  properties: {
    status: {
      type: 'string',
      enum: ['shown', 'missing', 'not_applicable'],
      description: 'shown: a quote shows it. missing: the trail does not show it. not_applicable: only with routine, when an exclusion already decides the epic.',
    },
    quote: { anyOf: [quote, { type: 'null' }], description: 'The quote that shows the test when status is shown; otherwise null.' },
  },
  required: ['status', 'quote'],
  additionalProperties: false,
});

/** The same shape as Tool from @forge/llm, written here so the core does not import Forge */
export interface ToolDefinition {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export const EVALUATION_TOOL: ToolDefinition = {
  type: 'function',
  function: {
    name: 'record_evaluation',
    description: 'Record what the written record of this Jira epic documents for each of the four tests of IRC §41(d). Call it exactly once.',
    parameters: {
      type: 'object',
      properties: {
        issues: {
          type: 'array',
          description: 'One entry for each ticket listed under issues (not the epic).',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string' },
              role: {
                type: 'string',
                enum: ['research', 'support', 'excluded'],
                description: 'research: part of the process of experimentation (with needs_answer: where the possible technical problem was worked). support: directly supports that process. excluded: routine or excluded work.',
              },
              exclusion_reason: {
                type: ['string', 'null'],
                description: 'Only when role is excluded: which exclusion, in a few words. Otherwise null.',
              },
            },
            required: ['key', 'role', 'exclusion_reason'],
            additionalProperties: false,
          },
        },
        tests: {
          type: 'object',
          description: 'The four tests of IRC §41(d), each with its status and the quote that shows it.',
          properties: {
            permitted_purpose: test('New or improved function, performance, reliability or quality.'),
            technological: test('Relies on computer science, engineering, or the physical or biological sciences.'),
            uncertainty: test('Capability, method or design was uncertain at the start. Quote from a description or a comment, never a summary.'),
            experimentation: test('Alternatives identified and evaluated. Quote from a ticket description or comment, never a summary and never the epic.'),
          },
          required: ['permitted_purpose', 'technological', 'uncertainty', 'experimentation'],
          additionalProperties: false,
        },
        evidence: {
          type: 'array',
          description: '1 to 4 quotes that support the verdict. proof_on_file: the uncertainty and experimentation sentences. needs_answer: the sentence that shows the possible technical problem. routine: the sentences that show the routine or excluded nature.',
          items: quote,
          maxItems: 4,
        },
        reason: { type: 'string', description: 'One or two plain sentences: what the tickets show and why that leads to the verdict. Name the decisive tickets by key. Never say the work qualifies or is eligible.' },
        verdict: { type: 'string', enum: ['proof_on_file', 'routine', 'needs_answer'] },
        questions: {
          type: 'array',
          description: 'Only with needs_answer: 1 to 3 questions for the engineer. Otherwise an empty list.',
          maxItems: 3,
          items: {
            type: 'object',
            properties: {
              issue: { type: 'string', description: 'Key of the ticket the question is about.' },
              test: { type: 'string', enum: ['permitted_purpose', 'technological', 'uncertainty', 'experimentation'], description: 'The missing test the answer would show.' },
              text: { type: 'string', description: "Names the ticket key, quotes the engineer's own words in double quotes when there are any, asks for one missing piece, and never suggests the answer." },
            },
            required: ['issue', 'test', 'text'],
            additionalProperties: false,
          },
        },
        info_sought: {
          type: 'array',
          description: 'Draft of the information sought to be discovered: up to 3 quotes that state what the team was trying to find out. Only quotes. Empty with routine.',
          items: quote,
          maxItems: 3,
        },
      },
      required: ['verdict', 'reason', 'evidence', 'tests', 'issues', 'questions', 'info_sought'],
      additionalProperties: false,
    },
  },
};
