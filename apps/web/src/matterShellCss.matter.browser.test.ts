import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "./index.css";
import shellCss from "../../../matter/shell.css?inline";
import { adaptShellColor, hexToRgb } from "../../../matter/shellTint";
import { applyMatterShellAppearance, type MatterShellAppearance } from "./matterShellAppearance";

const SIDEBAR = "#f0f1f3";

function rgba(color: string): readonly [number, number, number, number] {
  const parts = (color.match(/[\d.]+/g) ?? []).map(Number);
  // rgb()/rgba() report 0–255 channels; color(srgb …) reports 0–1.
  const scale = color.startsWith("color(") ? 255 : 1;
  const [r = 0, g = 0, b = 0, a = 1] = parts;
  return [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale), a];
}

function hexChannels(hex: string): readonly [number, number, number] {
  return hexToRgb(hex).map((channel) => Math.round(channel * 255)) as [number, number, number];
}

async function mountShell() {
  await page.viewport(1200, 800);
  const root = document.documentElement;
  const style = document.createElement("style");
  style.textContent = shellCss;
  document.head.append(style);
  root.style.setProperty("--sidebar", SIDEBAR);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div data-slot="sidebar-wrapper"><div data-slot="sidebar"><div data-slot="sidebar-container"><div data-slot="sidebar-inner"><div class="mfs">rail</div></div></div></div></div>`,
  );
  const wrapper = document.querySelector<HTMLElement>('[data-slot="sidebar-wrapper"]')!;
  return {
    wrapper,
    inner: document.querySelector<HTMLElement>('[data-slot="sidebar-inner"]')!,
    rail: document.querySelector<HTMLElement>(".mfs")!,
    apply(settings: Partial<MatterShellAppearance>) {
      applyMatterShellAppearance(root, {
        shellMaterial: "solid",
        shellGrain: 0,
        shellTransparency: 50,
        shellColor: null,
        ...settings,
      });
    },
    frame: () => rgba(getComputedStyle(wrapper).backgroundColor),
    [Symbol.dispose]() {
      wrapper.remove();
      style.remove();
      root.classList.remove("dark");
      root.style.removeProperty("--sidebar");
      root.style.removeProperty("--app-theme-toolbar");
      root.style.removeProperty("--matter-shell-opacity");
      root.style.removeProperty("--matter-shell-tint-light");
      root.style.removeProperty("--matter-shell-tint-dark");
      for (const key of ["themeId", "matterShellMaterial", "matterShellTint", "matterShellGrain"]) {
        delete root.dataset[key];
      }
    },
  };
}

describe("Matter shell stylesheet", () => {
  it("keeps the sidebar rail and inner container clear so the frame shows through", async () => {
    using shell = await mountShell();
    shell.apply({ shellMaterial: "blur" });
    expect(rgba(getComputedStyle(shell.rail).backgroundColor)[3]).toBe(0);
    expect(rgba(getComputedStyle(shell.inner).backgroundColor)[3]).toBe(0);
    expect(rgba(getComputedStyle(document.body).backgroundColor)[3]).toBe(0);
  });

  it("paints Solid at full opacity in the theme's frame color", async () => {
    using shell = await mountShell();
    shell.apply({ shellMaterial: "solid", shellTransparency: 100 });
    expect(shell.frame()).toEqual([...hexChannels(SIDEBAR), 1]);
  });

  it("follows the transparency slider from near-opaque to fully clear", async () => {
    using shell = await mountShell();
    shell.apply({ shellMaterial: "transparent", shellTransparency: 0 });
    expect(shell.frame()[3]).toBeCloseTo(0.96, 2);
    shell.apply({ shellMaterial: "transparent", shellTransparency: 50 });
    expect(shell.frame()[3]).toBeCloseTo(0.46, 2);
    shell.apply({ shellMaterial: "transparent", shellTransparency: 100 });
    expect(shell.frame()[3]).toBe(0);
    shell.apply({ shellMaterial: "liquid-glass", shellTransparency: 50 });
    expect(shell.frame()[3]).toBeCloseTo(0.16, 2);
  });

  it("tints the frame with the theme-fitted shell color in light and dark", async () => {
    using shell = await mountShell();
    shell.apply({ shellMaterial: "solid", shellColor: "#4b4fa8" });
    expect(shell.frame()).toEqual([...hexChannels(adaptShellColor("#4b4fa8", "light")), 1]);

    document.documentElement.classList.add("dark");
    expect(shell.frame()).toEqual([...hexChannels(adaptShellColor("#4b4fa8", "dark")), 1]);

    shell.apply({ shellMaterial: "blur", shellColor: "#4b4fa8", shellTransparency: 50 });
    const [r, g, b, a] = shell.frame();
    expect([r, g, b]).toEqual(hexChannels(adaptShellColor("#4b4fa8", "dark")));
    expect(a).toBeCloseTo(0.3, 2);
  });

  it("slides the docked details card in when it opens, but never replays that on a thread switch", async () => {
    using shell = await mountShell();
    const { wrapper } = shell;
    const running = () =>
      wrapper.getAnimations({ subtree: true }).filter((entry) => entry.playState === "running");
    const navigate = () => {
      // panelAnimations.ts turns panel animations off for the first frames of every navigation.
      wrapper.dataset.panelAnimations = "false";
      flushStyle();
      wrapper.dataset.panelAnimations = "true";
      flushStyle();
    };
    const card = () => wrapper.querySelector<HTMLElement>("[data-thread-details-card]")!;
    const flushStyle = () => getComputedStyle(card()).opacity;
    const openDetails = () =>
      wrapper.insertAdjacentHTML(
        "beforeend",
        `<aside data-thread-details-panel="inline"><div data-thread-details-card>details</div></aside>`,
      );

    wrapper.dataset.panelAnimations = "true";
    openDetails();
    flushStyle();
    expect(running().length).toBeGreaterThan(0);
    for (const entry of running()) entry.finish();

    navigate();
    expect(running()).toEqual([]);
    expect(getComputedStyle(card()).opacity).toBe("1");

    // A details card that mounts with the new thread shows in place, too.
    wrapper.querySelector("aside")!.remove();
    wrapper.dataset.panelAnimations = "false";
    openDetails();
    flushStyle();
    wrapper.dataset.panelAnimations = "true";
    expect(running()).toEqual([]);
    expect(getComputedStyle(card()).opacity).toBe("1");
  });

  it("insets the closed sidebar's page without changing the header's inset on toggle", async () => {
    using shell = await mountShell();
    const { wrapper } = shell;
    wrapper.style.setProperty("--workspace-titlebar-content-left", "77px");
    wrapper.style.setProperty("--matter-shell-gap", "9px");
    wrapper.insertAdjacentHTML(
      "beforeend",
      `<main data-slot="sidebar-inset"><header data-chat-header>title</header></main>`,
    );
    const inset = wrapper.querySelector("main")!;
    const insetMargin = () => {
      for (const transition of inset.getAnimations()) transition.finish();
      return getComputedStyle(inset).marginInlineStart;
    };
    const probe = wrapper.querySelector("header")!.appendChild(document.createElement("div"));
    probe.style.width = "var(--workspace-titlebar-content-left)";
    const headerInset = () => getComputedStyle(probe).width;
    const state = (sidebar: "expanded" | "collapsed", drag?: "expanded" | "collapsed") => {
      wrapper.dataset.sidebarState = sidebar;
      if (drag) wrapper.dataset.sidebarDragState = drag;
      else delete wrapper.dataset.sidebarDragState;
    };

    state("collapsed");
    expect(insetMargin()).toBe("9px");
    expect(headerInset()).toBe("238px");
    state("collapsed", "collapsed");
    expect(headerInset()).toBe("238px");
    state("collapsed", "expanded");
    expect(headerInset()).toBe("238px");

    // Unread while expanded, so a toggle or a resize drag leaves it alone.
    state("expanded");
    expect(insetMargin()).toBe("0px");
    expect(headerInset()).toBe("238px");
    state("expanded", "expanded");
    expect(headerInset()).toBe("238px");
    state("expanded", "collapsed");
    expect(headerInset()).toBe("238px");

    // The closed sidebar's rail moves the card in, and titles keep their place in the window.
    wrapper.dataset.matterRailHost = "";
    state("collapsed");
    expect(insetMargin()).toBe("38px");
    expect(headerInset()).toBe("209px");
    state("expanded");
    expect(insetMargin()).toBe("0px");
    expect(headerInset()).toBe("209px");
    state("expanded", "collapsed");
    expect(insetMargin()).toBe("38px");
    expect(headerInset()).toBe("209px");
    state("collapsed", "expanded");
    expect(insetMargin()).toBe("0px");
    wrapper.style.setProperty("--matter-brand-width", "270px");
    expect(headerInset()).toBe("241px");
  });

  it("styles the terminal drawer from its wrapper's mark, never through a :has() on the drawer", async () => {
    using shell = await mountShell();
    const { wrapper } = shell;
    wrapper.insertAdjacentHTML(
      "beforeend",
      `<div data-matter-terminal-drawer><div><aside data-terminal-owner="drawer">terminal</aside></div></div>`,
    );
    const outer = wrapper.querySelector<HTMLElement>("[data-matter-terminal-drawer]")!;
    const inner = outer.firstElementChild!;

    // The row rises from the bottom whatever data-panel-animations says: a `div` rule under that
    // attribute restyled every div in the window when a navigation flipped it.
    wrapper.dataset.panelAnimations = "true";
    expect(getComputedStyle(inner).justifyContent).toBe("flex-end");
    expect(getComputedStyle(outer).transitionTimingFunction).not.toBe("ease");
    wrapper.dataset.panelAnimations = "false";
    expect(getComputedStyle(inner).justifyContent).toBe("flex-end");
    expect(getComputedStyle(outer).transitionTimingFunction).toBe("ease");

    // A :has() on the drawer makes its ancestors :has() hosts, and every thread switch then
    // restyles hundreds of elements under them.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(shellCss);
    const selectors: string[] = [];
    const collect = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) selectors.push(rule.selectorText);
        if ("cssRules" in rule) collect(rule.cssRules as CSSRuleList);
      }
    };
    collect(sheet.cssRules);
    expect(selectors.filter((selector) => /:has\([^)]*data-terminal-owner/.test(selector))).toEqual(
      [],
    );
  });

  it("keeps desktop inset headers transparent over the shell frame when a theme is active", async () => {
    using shell = await mountShell();
    const root = document.documentElement;
    root.dataset.themeId = "t3-chat";
    root.style.setProperty("--app-theme-toolbar", "#fcfcfc");
    shell.apply({ shellMaterial: "blur" });

    shell.wrapper.insertAdjacentHTML(
      "beforeend",
      `<main data-slot="sidebar-inset">` +
        `<header data-chat-header>chat</header>` +
        `<header data-workspace-page-header>page</header>` +
        `<div data-right-panel-tabbar>panel</div>` +
        `</main>`,
    );

    const chatHeader = shell.wrapper.querySelector<HTMLElement>("[data-chat-header]")!;
    const pageHeader = shell.wrapper.querySelector<HTMLElement>("[data-workspace-page-header]")!;
    const rightPanelTabbar = shell.wrapper.querySelector<HTMLElement>("[data-right-panel-tabbar]")!;

    expect(getComputedStyle(chatHeader).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(pageHeader).backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(getComputedStyle(rightPanelTabbar).backgroundColor).toBe("rgba(0, 0, 0, 0)");
  });
});
