// Forge LLM models used by the evaluation, fixed in the code of each version.
// Decided 2026-12-09: Haiku 5.5 first, Sonnet 5.5 as fallback, never Opus in Forge.
// The fallback takes over when the primary is unavailable or rate limited (busy); the regression inside Forge checks both.
export const MODELS: { primary: string; fallback: string | null } = {
  primary: 'claude-haiku-5-5',
  fallback: 'claude-sonnet-5-5',
};

/** True: the app does not call the model and the panel shows `Evaluation is paused.` (a version with this set to true is deployed if spending goes over budget) */
export const EVALUATION_PAUSED: boolean = false;
