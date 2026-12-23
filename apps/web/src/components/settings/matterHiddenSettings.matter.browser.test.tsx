import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import {
  ensureClientSettingsHydrated,
  getClientSettings,
  persistClientSettingsPatch,
  updateDeviceSettings,
} from "../../hooks/useSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { useSettingsRestore } from "./SettingsPanels";

function RestoreLabels() {
  const { changedSettingLabels } = useSettingsRestore();
  return <output>{changedSettingLabels.join(", ")}</output>;
}

const RestoreCopy = () => (
  <SettingsScopeProvider search={{}} onChange={() => {}}>
    <RestoreLabels />
  </SettingsScopeProvider>
);

const restoreList = (screen: { container: HTMLElement }) =>
  screen.container.querySelector("output")?.textContent ?? "";

it("leaves settings Matter hides out of Restore defaults' list of what it resets", async () => {
  await ensureClientSettingsHydrated();
  await persistClientSettingsPatch(
    {
      sidebarWorkingShelfEnabled: false,
      panelAnimationDurationMs: 200,
      wordWrap: false,
    },
    async () => {},
  );
  {
    await using screen = await render(<RestoreCopy />);
    await vi.waitFor(() =>
      expect(restoreList(screen)).toBe("Animate panels, Working section, Word wrap"),
    );
  }
  vi.stubEnv("MODE", "production");
  using _env = { [Symbol.dispose]: () => vi.unstubAllEnvs() };
  await using screen = await render(<RestoreCopy />);
  await vi.waitFor(() => expect(restoreList(screen)).toBe("Animate panels, Word wrap"));
});

it("restores Matter's own device preferences and never writes a machine's settings", async () => {
  const saved = {
    "mattr:account-mark:v1": "color",
    "mattr:turn-summary:v1": true,
    "mattr:bots:default-host:v1": "machine",
  };
  for (const [key, value] of Object.entries(saved))
    localStorage.setItem(key, JSON.stringify(value));
  using _env = {
    [Symbol.dispose]: () => Object.keys(saved).forEach((key) => localStorage.removeItem(key)),
  };
  await updateDeviceSettings({ matterHeldBackAddonsShown: true });
  await using screen = await render(<RestoreCopy />);
  for (const label of [
    "Account mark",
    "What changed after each turn",
    "Run bots on",
    "More add-ons",
  ])
    await vi.waitFor(() => expect(restoreList(screen)).toContain(label));

  await updateDeviceSettings({
    wordWrap: true,
    matterHeldBackAddonsShown: false,
    claudeSideAnswersEnabled: false,
  });
  expect(getClientSettings().wordWrap).toBe(true);
  expect(getClientSettings()).not.toHaveProperty("claudeSideAnswersEnabled");
});
