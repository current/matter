// Preloaded by the eval scripts (`node --import`). Matter keeps the eval key in the repo root
// `.env` under its own name: dev servers load that file into their env and pass it to provider
// CLIs, and Claude Code prefers ANTHROPIC_API_KEY over the Max sign-in, billing every agent turn.
export const MATTER_EVALS_ANTHROPIC_KEY = "MATTER_EVALS_ANTHROPIC_API_KEY";

export function applyMatterEvalsKey(env: NodeJS.ProcessEnv): void {
  const key = env[MATTER_EVALS_ANTHROPIC_KEY]?.trim();
  if (key) env.ANTHROPIC_API_KEY = key;
}

applyMatterEvalsKey(process.env);
