import { ensureClientSettingsHydrated, persistClientSettingsUpdate } from "../hooks/useSettings";

export async function completeOnboarding({ firstRun = false } = {}): Promise<void> {
  await ensureClientSettingsHydrated();
  const onboardingCompletedAt = new Date().toISOString();
  await persistClientSettingsUpdate((current) => ({
    ...current,
    onboardingCompletedAt,
    // Settings links back to setup, so finishing it a second time is not a new install.
    ...(firstRun && current.onboardingCompletedAt === null
      ? { matterNewInstallDefaults: true }
      : {}),
  }));
}
