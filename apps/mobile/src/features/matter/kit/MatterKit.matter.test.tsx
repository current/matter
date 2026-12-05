import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Children = { children?: ReactNode };
type Box = Children & { className?: string; testID?: string; accessibilityRole?: string };

const mocks = vi.hoisted(() => ({
  announce: vi.fn(),
  fontScale: 1,
  appearance: "light" as "light" | "dark",
}));

vi.mock("react-native", () => ({
  View: ({ children, className, testID, style }: Box & { style?: Record<string, unknown> }) => (
    <div
      className={className}
      data-testid={testID}
      data-radius={style?.borderRadius}
      data-padding={style?.padding}
      data-width={style?.width}
      data-gap={style?.gap}
      data-fill={style?.backgroundColor}
    >
      {children}
    </div>
  ),
  StyleSheet: { hairlineWidth: 0.5 },
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: Children & { onPress?: () => void; accessibilityLabel?: string }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
  // The test build inlines Platform.OS for its platform (iOS by default).
  Platform: { OS: "ios" },
  AccessibilityInfo: { announceForAccessibility: mocks.announce },
  useWindowDimensions: () => ({ fontScale: mocks.fontScale }),
}));
vi.mock("../../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: mocks.appearance }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({
    name,
    size,
    tintColorClassName,
  }: {
    name: string;
    size: number;
    tintColorClassName: string;
  }) => <span data-symbol={name} data-size={size} data-tint={tintColorClassName} />,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, className, accessibilityRole }: Box) => (
    <span className={className} role={accessibilityRole}>
      {children}
    </span>
  ),
  AppTextInput: ({ className, placeholder }: { className?: string; placeholder?: string }) => (
    <input className={className} placeholder={placeholder} />
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ title, children }: Children & { title?: string }) => (
    <section>
      <h3>{title}</h3>
      {children}
    </section>
  ),
}));

import { connectionTone } from "../../connection/connectionTone";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { MatterContentUnavailable } from "./MatterContentUnavailable.matter";
import { MatterFormField, MatterFormGroup } from "./MatterFormGroup.matter";
import { MatterNotice } from "./MatterNotice.matter";
import { MatterStatusPill } from "./MatterStatusPill.matter";
import { MatterToneGlyph } from "./MatterToneGlyph.matter";
import { MATTER_KIT_TONES, MATTER_NEUTRAL_PILL_FILL, type MatterKitTone } from "./matterKitTones";

const roots: Array<ReturnType<typeof createRoot>> = [];

async function render(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  roots.push(root);
  await act(async () => root.render(node));
  return container;
}

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  mocks.announce.mockClear();
  mocks.fontScale = 1;
  mocks.appearance = "light";
});

const byTestId = (container: HTMLElement, id: string) =>
  container.querySelector(`[data-testid="${id}"]`);

describe("MatterContentUnavailable", () => {
  it("draws a plain screen with its symbol, a header title and the action", async () => {
    const onAction = vi.fn();
    const container = await render(
      <MatterContentUnavailable
        variant="plain"
        symbol={PullRequestGlyph.pullRequest}
        title="No pull requests"
        detail="They show up here."
        actionLabel="Refresh"
        onAction={onAction}
      />,
    );
    const symbol = container.querySelector("[data-symbol]");
    expect(symbol?.getAttribute("data-symbol")).toBe(PullRequestGlyph.pullRequest);
    expect(symbol?.getAttribute("data-size")).toBe("44");
    expect(container.querySelector('[role="header"]')?.textContent).toBe("No pull requests");
    await act(async () => container.querySelector("button")?.click());
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("puts the card variant in a borderless grouped card, centred", async () => {
    const container = await render(
      <MatterContentUnavailable symbol="folder" title="No projects" detail="Add one." />,
    );
    const card = container.firstElementChild as HTMLElement;
    expect(card.className).toContain("bg-grouped-card");
    expect(card.className).toContain("items-center");
    expect(card.className).not.toContain("border-border");
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-size")).toBe("36");
  });

  it("grows the symbol with Dynamic Type, capped at 2x", async () => {
    mocks.fontScale = 2.5;
    const container = await render(
      <MatterContentUnavailable
        variant="plain"
        symbol="folder"
        title="No projects"
        detail="Add one."
      />,
    );
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-size")).toBe("88");
  });
  it("leaves the symbol out when none is given and prefers a custom action", async () => {
    const container = await render(
      <MatterContentUnavailable
        title="Nothing"
        detail="Empty."
        actionLabel="Ignored"
        onAction={() => {}}
        action={<span>Custom</span>}
      />,
    );
    expect(byTestId(container, "matter-content-unavailable-symbol")).toBeNull();
    expect(container.textContent).toContain("Custom");
    expect(container.textContent).not.toContain("Ignored");
  });
});

describe("MatterNotice", () => {
  it("leads a default notice with a neutral info well on the grouped fill", async () => {
    const container = await render(<MatterNotice message="Saved." />);
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-symbol")).toBe(
      "info.circle",
    );
    expect(byTestId(container, "matter-tone-glyph")?.className).toContain(
      MATTER_KIT_TONES.neutral.tile,
    );
    const notice = container.firstElementChild as HTMLElement;
    expect(notice.className).toContain("bg-grouped-card");
    // Concentric with the 24pt well: 24pt group radius, 12pt inset.
    expect(notice.getAttribute("data-radius")).toBe("24");
    expect(notice.getAttribute("data-padding")).toBe("12");
    expect(mocks.announce).toHaveBeenCalledWith("Saved.");
  });

  it("keeps danger's tint and red glyph, with the words in ink", async () => {
    const container = await render(<MatterNotice tone="danger" message="It failed." />);
    expect((container.firstElementChild as HTMLElement).className).toContain("bg-danger");
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-tint")).toBe(
      MATTER_KIT_TONES.danger.glyph,
    );
    const words = [...container.querySelectorAll("span")].find(
      (node) => node.textContent === "It failed.",
    );
    expect(words?.className).toContain("text-foreground");
    expect(words?.className).not.toContain("text-danger-foreground");
  });

  it("draws floating notices on the same borderless fill, with the caller's icon, and dismisses", async () => {
    const onDismiss = vi.fn();
    const container = await render(
      <MatterNotice
        floating
        icon="exclamationmark.circle"
        iconTone="danger"
        message="Couldn't send."
        onDismiss={onDismiss}
        dismissLabel="Dismiss error"
      />,
    );
    const notice = container.firstElementChild as HTMLElement;
    expect(notice.className).toContain("bg-grouped-card");
    expect(notice.className).not.toMatch(/(^|\s)border(\s|$)|border-border/);
    expect(notice.getAttribute("data-padding")).toBe("12");
    expect(byTestId(container, "matter-tone-glyph")?.className).toContain(
      MATTER_KIT_TONES.danger.tile,
    );
    expect(
      container
        .querySelector('[aria-label="Dismiss error"] [data-symbol]')
        ?.getAttribute("data-tint"),
    ).toBe("accent-icon-muted");
    await act(async () =>
      (container.querySelector('[aria-label="Dismiss error"]') as HTMLElement).click(),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
  it("grows the well and glyph with Dynamic Type, capped at 2x, keeping the inset", async () => {
    mocks.fontScale = 3.1;
    const container = await render(<MatterNotice message="Saved." />);
    expect(byTestId(container, "matter-tone-glyph")?.getAttribute("data-width")).toBe("48");
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-size")).toBe("28");
    expect((container.firstElementChild as HTMLElement).getAttribute("data-padding")).toBe("12");
  });
  it("carries a title, the message and trailing actions, as the clone failure does", async () => {
    const onRetry = vi.fn();
    const container = await render(
      <MatterNotice
        tone="danger"
        title="Failed to clone nope"
        message="Could not resolve host."
        actions={
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        }
      />,
    );
    expect(container.textContent).toContain("Failed to clone nope");
    expect(container.textContent).toContain("Could not resolve host.");
    await act(async () => container.querySelector("button")?.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(mocks.announce).toHaveBeenCalledWith("Failed to clone nope. Could not resolve host.");
  });
  it("gives warning its own fill and glyph", async () => {
    const container = await render(<MatterNotice tone="warning" message="Cancelled." />);
    expect((container.firstElementChild as HTMLElement).className).toContain("bg-warning");
    expect(container.querySelector("[data-symbol]")?.getAttribute("data-symbol")).toBe(
      "exclamationmark.triangle",
    );
  });
});

describe("MatterStatusPill", () => {
  it("draws a dot in the tone and medium words for every connection state", async () => {
    const states = [
      "connected",
      "reconnecting",
      "connecting",
      "unsupported",
      "error",
      "offline",
      "available",
    ] as const;
    for (const state of states) {
      const tone = connectionTone(state);
      const container = await render(<MatterStatusPill {...tone} size="compact" />);
      const pill = container.firstElementChild as HTMLElement;
      if (tone.textClassName === "text-foreground-secondary") {
        expect(pill.getAttribute("data-fill")).toBe(MATTER_NEUTRAL_PILL_FILL.light);
        expect(pill.className).not.toContain(tone.pillClassName);
      } else {
        expect(pill.className).toContain(tone.pillClassName);
      }
      expect(byTestId(container, "matter-status-dot")?.className).toMatch(/\bbg-/);
      const words = container.querySelector("span");
      expect(words?.textContent).toBe(tone.label);
      expect(words?.className).toContain("font-t3-medium");
      expect(words?.className).not.toContain("font-t3-bold");
    }
  });

  it("keeps the default size's larger words", async () => {
    const container = await render(<MatterStatusPill {...connectionTone("connected")} />);
    expect(container.querySelector("span")?.className).toContain("text-xs");
    expect(byTestId(container, "matter-status-dot")?.className).toContain(
      "bg-adaptive-emerald-600-400",
    );
  });
  it("fills a neutral pill with the tertiary fill in dark too", async () => {
    mocks.appearance = "dark";
    const container = await render(<MatterStatusPill {...connectionTone("available")} />);
    expect((container.firstElementChild as HTMLElement).getAttribute("data-fill")).toBe(
      MATTER_NEUTRAL_PILL_FILL.dark,
    );
  });
  it("scales the dot and its gap with the words, stopping at 2x", async () => {
    mocks.fontScale = 3;
    const container = await render(<MatterStatusPill {...connectionTone("connected")} />);
    expect(byTestId(container, "matter-status-dot")?.getAttribute("data-width")).toBe("12");
    expect((container.firstElementChild as HTMLElement).getAttribute("data-gap")).toBe("10");
  });
});

describe("MatterToneGlyph", () => {
  it("tints every tone's glyph and tile", async () => {
    for (const tone of Object.keys(MATTER_KIT_TONES) as MatterKitTone[]) {
      const container = await render(<MatterToneGlyph tone={tone} symbol="checklist" />);
      expect(byTestId(container, "matter-tone-glyph")?.className).toContain(
        MATTER_KIT_TONES[tone].tile,
      );
      expect(container.querySelector("[data-symbol]")?.getAttribute("data-tint")).toBe(
        MATTER_KIT_TONES[tone].glyph,
      );
    }
  });

  it("rounds a notice well and squares a card tile at 7pt", async () => {
    const round = await render(<MatterToneGlyph tone="info" symbol="checklist" />);
    expect(byTestId(round, "matter-tone-glyph")?.getAttribute("data-radius")).toBe("12");
    const tile = await render(<MatterToneGlyph tone="info" shape="tile" symbol="checklist" />);
    expect(byTestId(tile, "matter-tone-glyph")?.getAttribute("data-radius")).toBe("7");
  });
});

describe("MatterFormGroup", () => {
  it("lays fields out as rows on the text edge and pads the action, split by hairlines", async () => {
    const container = await render(
      <MatterFormGroup title="New worktree">
        <MatterFormField placeholder="main" accessibilityLabel="Base branch" />
        <MatterFormField placeholder="feature/x" accessibilityLabel="New branch" />
        <button type="button">Create worktree</button>
      </MatterFormGroup>,
    );
    expect(container.querySelector("h3")?.textContent).toBe("New worktree");
    const fields = container.querySelectorAll("input");
    expect(fields).toHaveLength(2);
    for (const field of fields) {
      expect(field.className).toContain("px-4");
      expect(field.className).toContain("border-0");
      expect(field.className).toContain("bg-transparent");
    }
    expect(container.querySelectorAll('[data-testid="matter-form-hairline"]')).toHaveLength(2);
    const actions = container.querySelectorAll('[data-testid="matter-form-action"]');
    expect(actions).toHaveLength(1);
    expect(actions[0]?.textContent).toBe("Create worktree");
  });
});
