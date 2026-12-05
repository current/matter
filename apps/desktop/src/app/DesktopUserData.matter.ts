/**
 * Matter: a dev window's own Electron profile, so several dev windows (one per worktree) can run
 * at once instead of fighting over the shared dev profile's single-instance lock. Packaged builds
 * never read it.
 */
export function matterDevUserDataDir(
  isDevelopment: boolean,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (!isDevelopment) return undefined;
  return env.T3CODE_DESKTOP_USER_DATA_DIR?.trim() || undefined;
}
