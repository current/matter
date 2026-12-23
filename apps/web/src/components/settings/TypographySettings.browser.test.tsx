import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import {
  applyMatterUiFont,
  DEFAULT_MATTER_UI_FONT,
  MATTER_UI_FONT_STORAGE_KEY,
  readMatterUiFont,
} from "../../matterUiFont";
import { FontDetailsSection, InterfaceTextSection } from "./TypographySettings";

const state = vi.hoisted(() => ({
  searchTargetId: null as string | null,
  settings: null as UnifiedSettings | null,
  listeners: new Set<() => void>(),
}));

vi.mock(import("./useScopedSettings"), async (original) => ({
  ...(await original()),
  useScopedSettings: (() =>
    useSyncExternalStore(
      (listener) => {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
      },
      () => state.settings ?? DEFAULT_UNIFIED_SETTINGS,
    )) as never,
  useScopedSettingsMixed: () => false,
  useUpdateScopedSettings: (() => (patch: Partial<UnifiedSettings>) => {
    state.settings = { ...(state.settings ?? DEFAULT_UNIFIED_SETTINGS), ...patch };
    for (const listener of state.listeners) listener();
  }) as never,
}));
// The previews mount Ghostty and Shiki, which this test does not exercise.
vi.mock(import("./SettingsFontPreviews"), () => ({
  CodeFontPreview: () => <div />,
  PromptFontPreview: () => <div data-testid="prompt-font-preview">Prompt preview</div>,
  TerminalFontPreview: () => <div />,
}));
vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  useSettingsSearchTargetId: () => state.searchTargetId,
}));

function setup(searchTargetId: string | null) {
  state.searchTargetId = searchTargetId;
  state.settings = DEFAULT_UNIFIED_SETTINGS;
  state.listeners.clear();
  removeLocalStorageItem(TYPOGRAPHY_ADVANCED_STORAGE_KEY);
  removeLocalStorageItem(MATTER_UI_FONT_STORAGE_KEY);
  applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
  return {
    [Symbol.dispose]: () => {
      state.settings = DEFAULT_UNIFIED_SETTINGS;
      state.listeners.clear();
      removeLocalStorageItem(TYPOGRAPHY_ADVANCED_STORAGE_KEY);
      removeLocalStorageItem(MATTER_UI_FONT_STORAGE_KEY);
      applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
    },
  };
}

const both = (
  <>
    <InterfaceTextSection />
    <FontDetailsSection />
  </>
);

async function dispatchEscape(input: { element(): Element }) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
  let propagated = false;
  const onDocumentKeyDown = (received: KeyboardEvent) => {
    if (received === event) propagated = true;
  };
  document.addEventListener("keydown", onDocumentKeyDown);
  try {
    await act(() => input.element().dispatchEvent(event));
  } finally {
    document.removeEventListener("keydown", onDocumentKeyDown);
  }
  return { defaultPrevented: event.defaultPrevented, propagated };
}

describe("Interface text and fonts", () => {
  it("shows one interface font picker, with the text size on its own row", async () => {
    using _storage = setup(null);
    await using screen = await render(both);

    expect(screen.getByRole("combobox", { name: "Interface font" }).elements()).toHaveLength(1);
    // Upstream's duplicate "Interface font family" picker is gone.
    expect(document.querySelector('[aria-label="Interface font family"]')).toBeNull();
    await expect.element(screen.getByRole("combobox", { name: "Text size" })).toBeVisible();
  });

  it("switches the interface font, updates computed font-family, and resets cleanly", async () => {
    using _storage = setup(null);
    state.settings = { ...DEFAULT_UNIFIED_SETTINGS, fontSizeInterface: 16 };
    await using screen = await render(both);

    const picker = screen.getByRole("combobox", { name: "Interface font" });
    await userEvent.click(picker);
    await userEvent.click(screen.getByRole("option", { name: /^IBM Plex Sans/ }));
    await expect.element(picker).toHaveTextContent("IBM Plex Sans");
    expect(readMatterUiFont()).toBe("ibm-plex-sans");
    expect(getComputedStyle(document.body).fontFamily).toContain("IBM Plex Sans");

    // In Separate fonts mode, Prompt font's default placeholder reflects the active Matter UI font.
    await userEvent.click(screen.getByRole("switch", { name: "Separate fonts" }));
    await expect
      .element(screen.getByRole("textbox", { name: "Prompt font family" }))
      .toHaveAttribute("placeholder", "IBM Plex Sans");

    await userEvent.click(screen.getByRole("button", { name: "Reset interface font to default" }));
    expect(readMatterUiFont()).toBe(DEFAULT_MATTER_UI_FONT);
    expect(state.settings?.fontSizeInterface).toBe(DEFAULT_UNIFIED_SETTINGS.fontSizeInterface);
    expect(state.settings?.fontFamilySans).toBe("");
    expect(getComputedStyle(document.body).fontFamily).toContain("system-ui");
  });

  it("trims whitespace from font family input before saving", async () => {
    using _storage = setup(null);
    state.settings = { ...DEFAULT_UNIFIED_SETTINGS, fontFamilyCode: "" };
    await using screen = await render(both);
    using _timers = fakeTimers();
    const input = screen.getByRole("textbox", { name: "Monospace font family" });

    const initialSettings = state.settings;
    await input.fill("   ");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveValue("");
    expect(state.settings).toBe(initialSettings);

    await input.fill("  monospace  ");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveValue("monospace");
    expect(state.settings?.fontFamilyCode).toBe("monospace");

    // A debounced save of the trimmed value must not strip the space the user is typing.
    const savedSettings = state.settings;
    await userEvent.keyboard(" ");
    await act(() => vi.advanceTimersByTime(400));
    expect(state.settings).toBe(savedSettings);
    await expect.element(input).toHaveValue("monospace ");
    expect(await dispatchEscape(input)).toEqual({ defaultPrevented: false, propagated: true });
    await userEvent.tab();
    await expect.element(input).toHaveValue("monospace");

    await input.fill("  NoSuchFont  ");
    await userEvent.tab();
    await expect.element(input).toHaveValue("  NoSuchFont  ");
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    expect(state.settings).toBe(savedSettings);
  });
});
