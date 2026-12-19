import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { VoiceSettingsPanel } from "../components/settings/VoiceSettingsPanel";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import "../../../../matter/native-settings.css";

it.each(["light", "dark"])(
  "keeps the %s Native Mac voice settings in one group of sibling rows",
  async (theme) => {
    const root = document.documentElement;
    const dark = root.classList.contains("dark");
    const native = root.hasAttribute("data-matter-native");
    using cleanup = new DisposableStack();
    cleanup.defer(() => {
      root.classList.toggle("dark", dark);
      root.toggleAttribute("data-matter-native", native);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
    root.classList.toggle("dark", theme === "dark");
    root.toggleAttribute("data-matter-native", true);
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
    vi.stubGlobal("desktopBridge", { island: {} });
    await using screen = await render(
      <div data-mla-settings="">
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <VoiceSettingsPanel />
        </SettingsScopeProvider>
      </div>,
    );
    await expect.element(screen.getByText("Global Voice Mode (Mac)")).toBeVisible();
    const section = document.querySelector("#global-voice-mode")!;
    const rows = Array.from(section.querySelectorAll('[data-slot="settings-row"]'));
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(new Set(rows.map((row) => row.parentElement)).size).toBe(1);
    expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth + 1);
    expect(section.textContent).toContain("General Assistant");
    expect(section.textContent).toContain("⌘⇧D");
  },
);
