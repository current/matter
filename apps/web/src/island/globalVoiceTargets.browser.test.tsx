import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  configureGlobalVoice,
  updateIslandSettings,
  getIslandSettings,
} from "./islandSettingsStore";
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
    const previous = getIslandSettings();
    vi.stubGlobal("desktopBridge", {
      getClientSettings: async () => ({}),
      getLocalEnvironmentBootstraps: () => [],
      island: { updateSettings: async () => {} },
      voiceRuntime: {
        command: async ({ type }: { type: string }) =>
          type === "status"
            ? { available: true }
            : type === "global-request-permission"
              ? true
              : { ok: true },
      },
    });
    cleanup.defer(() => updateIslandSettings(previous));
    await configureGlobalVoice({ shortcut: "right-option" });
    updateIslandSettings({ enabled: true, shortcut: "option" });
    await using screen = await render(
      <div data-mla-settings="">
        <SettingsScopeProvider search={{}} onChange={() => {}}>
          <VoiceSettingsPanel />
        </SettingsScopeProvider>
      </div>,
    );
    await screen.getByRole("button", { name: "More Voice Mode settings" }).click();
    await expect.element(screen.getByText("Global Voice Mode (Mac)")).toBeVisible();
    const section = document.querySelector("#global-voice-mode")!;
    const rows = Array.from(section.querySelectorAll('[data-slot="settings-row"]'));
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(new Set(rows.map((row) => row.parentElement)).size).toBe(1);
    expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth + 1);
    expect(section.textContent).toContain("General Assistant");
    expect(section.textContent).toContain("⌘⇧D");
    const trigger = screen.getByRole("combobox", { name: "Voice Mode shortcut" });
    await expect.element(trigger).toHaveTextContent("Off");
    const record = async (code: string) => {
      await trigger.click();
      await page.getByRole("option", { name: "Record shortcut" }).click();
      const button = screen.getByRole("button", { name: "Press shortcut" });
      await expect.element(button).toHaveAttribute("data-keybinding-capture", "");
      button.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          code,
          key: code.slice(-1),
          metaKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    await record("Unidentified");
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Choose a supported key with Command, Control or Option.");
    await record("KeyV");
    await expect.element(trigger).toHaveTextContent("⌘⇧V");
    await screen.getByRole("button", { name: "Check access" }).click();
    await expect.element(screen.getByText("Microphone access granted.")).toBeVisible();
    const endpoint = screen.getByRole("combobox", { name: "Pause before replying" });
    await expect.element(endpoint).toHaveTextContent("Balanced · 1.7 s");
    await endpoint.click();
    await page.getByRole("option", { name: "Patient · 2.5 s" }).click();
    expect(getIslandSettings().voiceAssistant.silenceTimeoutMs).toBe(2500);
    await expect.element(endpoint).toHaveTextContent("Patient · 2.5 s");
  },
);
