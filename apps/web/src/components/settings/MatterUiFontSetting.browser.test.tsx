import { render } from "../../../test/render";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const ORIGINAL_PLATFORM = navigator.platform;
function useNavigatorPlatform(platform: string): Disposable {
  Object.defineProperty(navigator, "platform", { value: platform, configurable: true });
  return {
    [Symbol.dispose]: () => {
      Object.defineProperty(navigator, "platform", {
        value: ORIGINAL_PLATFORM,
        configurable: true,
      });
    },
  };
}

import "../../index.css";
import { applyAppearanceFontVariables, isFontFamilyAvailable } from "../../appearanceFonts";
import {
  applyMatterUiFont,
  DEFAULT_MATTER_UI_FONT,
  MATTER_UI_FONT_STORAGE_KEY,
  MATTER_UI_FONTS,
  matterUiFontDefinition,
  readMatterUiFont,
  startMatterUiFont,
  syncMatterUiFontListMarker,
} from "../../matterUiFont";

vi.mock(import("./settingsLayout"), async (original) => ({
  ...(await original()),
  SettingsRow: ({ children, resetAction }) => (
    <div>
      {resetAction}
      {children}
    </div>
  ),
}));

import { MatterUiFontSetting } from "./MatterUiFontSetting";

const BUNDLED_UI_FONT_CASES = [
  ["geist", "Geist Variable"],
  ["inter", "Inter Variable"],
  ["ibm-plex-sans", "IBM Plex Sans"],
  ["allo", "Figtree Variable"],
  ["anthropic-sans", "Source Sans 3 Variable"],
  ["jetbrains-sans", "Inter Tight Variable"],
  ["google-sans-flex", "Google Sans Flex Variable"],
  ["berkeley-mono", "Commit Mono"],
] as const;

describe("MatterUiFontSetting", () => {
  it("previews each face in itself and applies a pick across the app at once", async () => {
    using _platform = useNavigatorPlatform("MacIntel");
    const stop = startMatterUiFont();
    using _font = {
      [Symbol.dispose]: () => {
        stop();
        localStorage.removeItem(MATTER_UI_FONT_STORAGE_KEY);
        applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
      },
    };
    await using _screen = await render(<MatterUiFontSetting />, { router: false });
    const options = page.getByRole("radio");
    await expect.poll(() => options.elements().length).toBe(MATTER_UI_FONTS.length);
    await expect.element(page.getByRole("radio", { name: /^SF Pro \/ system-ui/ })).toBeChecked();

    const geist = page.getByRole("radio", { name: /^Geist/ });
    const preview = geist.element().querySelector<HTMLElement>("[aria-hidden]:last-child");
    expect(preview?.style.fontFamily).toContain("Geist");
    expect(geist.element().textContent).not.toContain("stand-in");
    expect(page.getByRole("radio", { name: /^Anthropic Sans/ }).element().textContent).toMatch(
      /Source Sans 3 stand-in|Installed/,
    );

    await userEvent.click(geist);
    await expect.element(geist).toBeChecked();
    expect(readMatterUiFont()).toBe("geist");
    expect(document.documentElement.dataset.matterUiFont).toBe("geist");

    await userEvent.click(page.getByRole("button", { name: "Reset UI font to default" }));
    expect(readMatterUiFont()).toBe(DEFAULT_MATTER_UI_FONT);
    expect(document.documentElement.dataset.matterUiFont).toBeUndefined();
  });

  // Regression: every bundled UI font loads cleanly, updates real UI surfaces, survives
  // appearance variable updates without being clobbered, and restores cleanly across reload.
  it("switches through every bundled Matter UI font cleanly and restores system without clobbering", async () => {
    using _platform = useNavigatorPlatform("MacIntel");
    using _font = {
      [Symbol.dispose]: () => {
        localStorage.removeItem(MATTER_UI_FONT_STORAGE_KEY);
        applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
        document.documentElement.style.removeProperty("--font-sans");
      },
    };
    // Simulate a legacy inline --font-sans (e.g. persisted "Geneva") before switching.
    document.documentElement.style.setProperty("--font-sans", "Geneva, sans-serif");

    const surfaceHost = document.body.appendChild(document.createElement("div"));
    surfaceHost.innerHTML = `
      <aside class="mfs"><div class="mts">Sidebar item</div></aside>
      <div class="font-(family-name:--font-composer,var(--font-sans))" data-testid="composer-probe">Composer prompt</div>
      <p class="font-sans" data-testid="message-probe">Assistant message</p>
    `;
    using _surface = { [Symbol.dispose]: () => surfaceHost.remove() };
    const sidebarProbe = surfaceHost.querySelector<HTMLElement>(".mfs")!;
    const timelineProbe = surfaceHost.querySelector<HTMLElement>(".mts")!;
    const composerProbe = surfaceHost.querySelector<HTMLElement>('[data-testid="composer-probe"]')!;
    const messageProbe = surfaceHost.querySelector<HTMLElement>('[data-testid="message-probe"]')!;

    await using _screen = await render(<MatterUiFontSetting />, { router: false });

    for (const [id, family] of BUNDLED_UI_FONT_CASES) {
      const option = page.getByRole("radio", {
        name: new RegExp(`^${matterUiFontDefinition(id).name}`),
      });
      await userEvent.click(option);
      await expect.element(option).toBeChecked();

      expect(readMatterUiFont()).toBe(id);
      expect(document.documentElement.dataset.matterUiFont).toBe(id);

      await expect
        .poll(() =>
          [...document.fonts].some(
            (face) => face.family.replaceAll('"', "") === family && face.status === "loaded",
          ),
        )
        .toBe(true);

      // Appearance updates (e.g. font size / code font changes) must never clobber the pick.
      applyAppearanceFontVariables(document.documentElement, {
        sans: "",
        code: "",
        composer: "",
        sizeInterface: 14,
        sizePrompt: 14,
        sizeCode: 13,
        smoothing: true,
        separate: false,
      });
      syncMatterUiFontListMarker(document.documentElement);

      for (const el of [document.body, sidebarProbe, timelineProbe, composerProbe, messageProbe]) {
        const computed = getComputedStyle(el).fontFamily;
        expect(computed).toContain(family);
        expect(computed).not.toContain("Geneva");
      }
    }

    // Switching back to SF Pro / system-ui clears the override and must NOT fall back to Geneva.
    const systemOption = page.getByRole("radio", { name: /^SF Pro \/ system-ui/ });
    await userEvent.click(systemOption);
    await expect.element(systemOption).toBeChecked();
    expect(readMatterUiFont()).toBe("system");
    expect(document.documentElement.dataset.matterUiFont).toBeUndefined();
    for (const el of [document.body, sidebarProbe, timelineProbe, composerProbe, messageProbe]) {
      const computed = getComputedStyle(el).fontFamily;
      expect(computed).toContain("system-ui");
      expect(computed).not.toContain("Geneva");
    }
  });

  // Regression: the app font must change on click even when no entry hook subscribed to storage.
  it.each([
    ["berkeley-mono", "Commit Mono"],
    ["ibm-plex-sans", "IBM Plex Sans"],
    ["geist", "Geist Variable"],
  ] as const)(
    "clicking %s loads %s and re-renders the whole interface in it, across a reload",
    async (id, family) => {
      using _font = {
        [Symbol.dispose]: () => {
          localStorage.removeItem(MATTER_UI_FONT_STORAGE_KEY);
          applyMatterUiFont(document.documentElement, DEFAULT_MATTER_UI_FONT);
        },
      };
      const sample = document.body.appendChild(document.createElement("span"));
      sample.textContent = "Ship the agent. mmmmMMWli1O0@# fjord";
      using _sample = { [Symbol.dispose]: () => sample.remove() };
      await document.fonts.ready;
      const defaultWidth = sample.getBoundingClientRect().width;

      await using _screen = await render(<MatterUiFontSetting />, { router: false });
      const option = page.getByRole("radio", {
        name: new RegExp(`^${matterUiFontDefinition(id).name}`),
      });
      await userEvent.click(option);
      await expect.element(option).toBeChecked();

      expect(readMatterUiFont()).toBe(id);
      expect(getComputedStyle(document.body).fontFamily).toContain(
        matterUiFontDefinition(id).stack.split(",")[0]!.replaceAll('"', ""),
      );
      await expect
        .poll(() =>
          [...document.fonts].some(
            (face) => face.family.replaceAll('"', "") === family && face.status === "loaded",
          ),
        )
        .toBe(true);
      expect(getComputedStyle(document.body).fontFamily).toContain(family);
      await expect.poll(() => sample.getBoundingClientRect().width).not.toBe(defaultWidth);

      // A reload drops the injected rule; the saved pick brings it back before first render.
      document.getElementById("matter-ui-font")?.remove();
      delete document.documentElement.dataset.matterUiFont;
      startMatterUiFont()();
      expect(document.documentElement.dataset.matterUiFont).toBe(id);
      expect(getComputedStyle(document.body).fontFamily).toContain(family);
    },
  );

  it("can't pick SF Pro Text while it isn't installed, since it would render as the default", async () => {
    using _platform = useNavigatorPlatform("MacIntel");
    await using _screen = await render(<MatterUiFontSetting />, { router: false });
    const sfPro = page.getByRole("radio", { name: /^SF Pro Text/ });
    await expect.element(sfPro).toBeVisible();
    if (isFontFamilyAvailable("SF Pro Text")) {
      await expect.element(sfPro).toBeEnabled();
    } else {
      await expect.element(sfPro).toBeDisabled();
      expect(sfPro.element().textContent).toContain("Not installed");
    }
  });

  it("hides SF Pro Text and labels the system font System on non-Mac platforms", async () => {
    using _platform = useNavigatorPlatform("Win32");
    await using _screen = await render(<MatterUiFontSetting />, { router: false });
    await expect.element(page.getByRole("radio", { name: /^System\b/ })).toBeChecked();
    expect(document.querySelector('[data-matter-ui-font-option="sf-pro-text"]')).toBeNull();
  });
});
