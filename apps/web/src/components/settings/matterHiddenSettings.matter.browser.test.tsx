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
  localStorage.setItem("mattr:account-mark:v1", JSON.stringify("color"));
  using _env = { [Symbol.dispose]: () => localStorage.removeItem("mattr:account-mark:v1") };
  await using screen = await render(<RestoreCopy />);
  await vi.waitFor(() => expect(restoreList(screen)).toContain("Account mark"));

  await updateDeviceSettings({ wordWrap: true, claudeSideAnswersEnabled: false });
  expect(getClientSettings().wordWrap).toBe(true);
  expect(getClientSettings()).not.toHaveProperty("claudeSideAnswersEnabled");
});
