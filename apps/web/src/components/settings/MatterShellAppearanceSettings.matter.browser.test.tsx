import { render } from "../../../test/render";
import { type ClientSettings, DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import {
  MATTER_GOOEY_VOICE_STORAGE_KEY,
  readMatterGooeyVoice,
  writeMatterGooeyVoice,
} from "../../matterGooeyVoice";
import type { ScopedSettingsPatch } from "./scopedSettings";

const state = vi.hoisted(() => ({
  settings: {} as Partial<ClientSettings>,
  updateSettings: vi.fn<(patch: ScopedSettingsPatch) => void>(),
}));

vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() => ({ ...DEFAULT_UNIFIED_SETTINGS, ...state.settings })) as never,
  useScopedSettingsMixed: () => false,
  useUpdateScopedSettings: () => state.updateSettings,
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsRow: ({ id, control, resetAction }) => (
    <div data-testid={id}>
      {control}
      {resetAction}
    </div>
  ),
}));
// The material, transparency, blur and glass rows only render in the desktop app.
vi.mock("../../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../env")>()),
  isElectron: true,
}));
// Blur amount and glass style are macOS-only; CI browsers may run elsewhere.
Object.defineProperty(navigator, "platform", { value: "MacIntel", configurable: true });

import {
  MatterGooeyVoiceSetting,
  MatterWindowDetailSettings,
  MatterWindowSettings,
} from "./MatterShellAppearanceSettings";

async function renderSettings(settings: Partial<ClientSettings> = {}) {
  state.settings = settings;
  state.updateSettings.mockReset();
  return render(<MatterWindowDetailSettings />, { router: false });
}

describe("Window and voice button settings", () => {
  it("hides the intensity rows for Solid and shows the color swatches", async () => {
    await using _screen = await renderSettings({ shellMaterial: "solid" });
    await expect.element(page.getByRole("group", { name: "Window color" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Default" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector('[data-testid="setting-shell-transparency"]')).toBeNull();
    expect(document.querySelector('[data-testid="setting-shell-blur"]')).toBeNull();
    expect(document.querySelector('[data-testid="shell-glass-style"]')).toBeNull();
  });

  it("shows transparency and blur amount for Blur and saves each slider", async () => {
    await using _screen = await renderSettings({ shellMaterial: "blur" });
    const transparency = page.getByRole("slider", { name: "Window transparency" });
    const blur = page.getByRole("slider", { name: "Blur amount" });
    await expect.element(transparency).toHaveValue("15");
    await expect.element(blur).toHaveValue("100");

    await userEvent.fill(transparency, "80");
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellTransparency: 80 });
    await userEvent.fill(blur, "25");
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellBlur: 25 });
    expect(document.querySelector('[data-testid="shell-glass-style"]')).toBeNull();
  });

  it("offers Mica on Windows and no material on Linux", async () => {
    state.settings = { shellMaterial: "liquid-glass" };
    const platform = vi.spyOn(navigator, "platform", "get");
    using _platform = { [Symbol.dispose]: () => platform.mockRestore() };
    const windowSettings = (
      <>
        <MatterWindowSettings />
        <MatterWindowDetailSettings />
      </>
    );
    {
      platform.mockReturnValue("Win32");
      await using _screen = await render(windowSettings, { router: false });
      await expect
        .element(page.getByRole("combobox", { name: "Window material" }))
        .toHaveTextContent("Mica");
      await expect.element(page.getByRole("slider", { name: "Window transparency" })).toBeVisible();
      expect(document.querySelector('[data-testid="shell-glass-style"]')).toBeNull();
    }
    platform.mockReturnValue("Linux x86_64");
    await using _screen = await render(windowSettings, { router: false });
    await expect.element(page.getByRole("group", { name: "Window color" })).toBeVisible();
    expect(document.querySelector('[data-testid="shell-material"]')).toBeNull();
    expect(document.querySelector('[data-testid="setting-shell-transparency"]')).toBeNull();
  });

  it("shows the glass style for Liquid Glass, without a blur amount", async () => {
    await using _screen = await renderSettings({
      shellMaterial: "liquid-glass",
      shellGlassStyle: "clear",
    });
    await expect
      .element(page.getByRole("combobox", { name: "Glass style" }))
      .toHaveTextContent("Clear");
    await expect.element(page.getByRole("slider", { name: "Window transparency" })).toBeVisible();
    expect(document.querySelector('[data-testid="setting-shell-blur"]')).toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Reset glass style to default" }));
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellGlassStyle: "regular" });
  });

  it("picks a preset, a custom color, and resets to Default", async () => {
    await using screen = await renderSettings();
    await userEvent.click(page.getByRole("button", { name: "Ocean Slate" }));
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellColor: "#3f6e8c" });

    const custom = page.getByLabelText("Custom color").element() as HTMLInputElement;
    custom.value = "#AA3355";
    custom.dispatchEvent(new Event("input", { bubbles: true }));
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellColor: "#aa3355" });

    state.settings = { shellColor: "#aa3355" };
    await screen.rerender(<MatterWindowDetailSettings />);
    await expect.element(page.getByLabelText("Custom color (selected)")).toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Default" }))
      .toHaveAttribute("aria-pressed", "false");
    await userEvent.click(page.getByRole("button", { name: "Reset window color to default" }));
    expect(state.updateSettings).toHaveBeenLastCalledWith({ shellColor: null });
  });

  it("marks the selected preset", async () => {
    await using _screen = await renderSettings({ shellColor: "#7d4e85" });
    await expect
      .element(page.getByRole("button", { name: "Dusk Plum" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(page.getByRole("button", { name: "Default" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("toggles and resets the Gooey voice button setting", async () => {
    writeMatterGooeyVoice(true);
    using _cleanup = {
      [Symbol.dispose]: () => localStorage.removeItem(MATTER_GOOEY_VOICE_STORAGE_KEY),
    };
    await using _screen = await render(<MatterGooeyVoiceSetting />, { router: false });
    const toggle = page.getByRole("switch", { name: "Gooey voice button" });
    await expect.element(toggle).toBeChecked();

    await userEvent.click(toggle);
    await expect.element(toggle).not.toBeChecked();
    expect(readMatterGooeyVoice()).toBe(false);

    await userEvent.click(
      page.getByRole("button", { name: "Reset gooey voice button to default" }),
    );
    await expect.element(toggle).toBeChecked();
    expect(readMatterGooeyVoice()).toBe(true);
  });
});
