import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ensureClientSettingsHydrated, persistClientSettingsPatch } from "../../hooks/useSettings";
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
      glassOpacity: 60,
      panelAnimationDurationMs: 200,
      wordWrap: false,
    },
    async () => {},
  );
  {
    await using screen = await render(<RestoreCopy />);
    await vi.waitFor(() =>
      expect(restoreList(screen)).toBe(
        "Glass opacity, Panel animations, Working section, Word wrap",
      ),
    );
  }
  vi.stubEnv("MODE", "production");
  using _env = { [Symbol.dispose]: () => vi.unstubAllEnvs() };
  await using screen = await render(<RestoreCopy />);
  await vi.waitFor(() => expect(restoreList(screen)).toBe("Word wrap"));
});
