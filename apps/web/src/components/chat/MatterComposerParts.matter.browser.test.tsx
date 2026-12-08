import "~/index.css";
import "../../../../../matter/composer.css";

import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";

import {
  MATTER_GOOEY_VOICE_STORAGE_KEY,
  useMatterGooeyVoiceSetting,
  writeMatterGooeyVoice,
} from "../../matterGooeyVoice";
import { m } from "../../i18n/messages";
import { ComposerSurface, composerMainSurfaceClassName } from "./ComposerSurface";
import {
  MatterComposerAttachButton,
  MatterComposerProjectLabel,
  MatterComposerTriggerButtons,
  matterTrayWorkspaceLabel,
  MatterDictateIcon,
  MatterGooeyAnchor,
  MatterVoiceModeIcon,
} from "./MatterComposerParts.matter";

function gooeySetting(enabled: boolean): Disposable {
  writeMatterGooeyVoice(enabled);
  return { [Symbol.dispose]: () => localStorage.removeItem(MATTER_GOOEY_VOICE_STORAGE_KEY) };
}

function reduceMotion(matches: boolean): Disposable {
  const real = window.matchMedia.bind(window);
  const spy = vi.spyOn(window, "matchMedia").mockImplementation((query) =>
    query === "(prefers-reduced-motion: reduce)"
      ? ({
          matches,
          media: query,
          addEventListener() {},
          removeEventListener() {},
        } as unknown as MediaQueryList)
      : real(query),
  );
  return { [Symbol.dispose]: () => spy.mockRestore() };
}

function Composer(props: {
  readonly sendDisabled: boolean;
  readonly contextRow: boolean;
  readonly activeThread?: boolean;
  readonly onSubmit?: () => void;
  readonly onDictate?: () => void;
  readonly onVoiceMode?: () => void;
}) {
  const [gooeyVoice] = useMatterGooeyVoiceSetting();
  const mic = (
    <button
      type="button"
      aria-label="Start voice input"
      data-composer-dictate=""
      onPointerDown={(event) => {
        if (event.button === 0) props.onDictate?.();
      }}
    >
      <MatterDictateIcon />
    </button>
  );
  return (
    <div style={{ width: 640 }}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit?.();
        }}
      >
        <ComposerSurface.Shell data-matter-composer="" contextRow={props.contextRow}>
          <ComposerSurface.Host>
            <div data-chat-composer-main-surface="true" className={composerMainSurfaceClassName()}>
              <div data-chat-composer-surface="true">
                <div data-chat-composer-body="true" />
                <div data-chat-composer-footer="true" className="flex items-center">
                  <div className="me-2 flex items-center">
                    <MatterComposerAttachButton onOpenPicker={() => {}} />
                    <MatterComposerTriggerButtons disabled={false} onInsert={() => {}} />
                  </div>
                  <div data-chat-composer-actions="right" className="flex flex-1 items-center">
                    <div
                      data-chat-composer-footer-controls="true"
                      className="flex flex-1 justify-end"
                    >
                      <button type="button" data-chat-provider-model-picker="true">
                        Opus 5.5
                      </button>
                      <div data-resting-block="mode" data-composer-block-icon-only="false">
                        <button type="button">Full access</button>
                      </div>
                    </div>
                    {gooeyVoice ? (
                      <MatterGooeyAnchor
                        label="Dictate (Alt+Space)"
                        actions={[
                          {
                            id: "voice-mode",
                            label: "Voice mode",
                            icon: <MatterVoiceModeIcon />,
                            onSelect: () => props.onVoiceMode?.(),
                          },
                        ]}
                      >
                        {mic}
                      </MatterGooeyAnchor>
                    ) : (
                      <>
                        {mic}
                        <button
                          type="button"
                          aria-label="Start voice mode"
                          onClick={() => props.onVoiceMode?.()}
                        >
                          <MatterVoiceModeIcon />
                        </button>
                      </>
                    )}
                    <span className="inline-flex">
                      <button
                        type="submit"
                        className="rounded-full disabled:pointer-events-none"
                        disabled={props.sendDisabled}
                      >
                        Send
                      </button>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </ComposerSurface.Host>
          {props.contextRow ? (
            <ComposerSurface.ContextStrip>
              <MatterComposerProjectLabel title="Matter" />
              <div className="flex flex-1 items-center">
                {props.activeThread ? (
                  <span data-composer-context-control="">t3-gooey</span>
                ) : (
                  <button
                    type="button"
                    data-composer-shortcut="composer.workspace"
                    data-composer-context-control=""
                  >
                    New worktree
                  </button>
                )}
              </div>
              <div className="flex items-center">
                <button type="button" data-slot="combobox-trigger">
                  {props.activeThread ? "t3/gooey-composer-polish" : "From main"}
                </button>
              </div>
              <button
                type="button"
                aria-haspopup="menu"
                data-composer-context-control=""
                className="ms-auto"
              >
                Full access
              </button>
            </ComposerSurface.ContextStrip>
          ) : null}
        </ComposerSurface.Shell>
      </form>
    </div>
  );
}

const style = (element: Element) => getComputedStyle(element);
const shell = () => document.querySelector("[data-matter-composer]")!;

describe("final choice composer", () => {
  it("puts where the work happens on the left of the tray and how it runs on the right", async () => {
    await using screen = await render(<Composer sendDisabled contextRow />, { router: false });
    const assertTrayLayout = (workspaceSelector: string) => {
      expect(style(shell()).borderTopLeftRadius).toBe("17px");
      expect(style(shell()).paddingTop).toBe("4px");
      expect(style(shell()).paddingBottom).toBe("0px");
      const host = document.querySelector('[data-slot="composer-host"]')!;
      expect(style(host).borderTopLeftRadius).toBe("13px");
      const strip = document.querySelector('[data-slot="composer-context-strip"]')!;
      expect(style(strip).minHeight).toBe("38px");
      const workspace = document.querySelector(workspaceSelector)!;
      const permissions = document.querySelector(
        '[data-slot="composer-context-strip"] button[aria-haspopup="menu"]',
      )!;
      const branch = document.querySelector('button[data-slot="combobox-trigger"]')!;
      const project = document.querySelector("[data-matter-composer-project]")!;
      expect(project.getBoundingClientRect().right).toBeLessThanOrEqual(
        branch.getBoundingClientRect().left + 3,
      );
      expect(project.textContent).toBe("Matter/");
      expect(branch.getBoundingClientRect().right).toBeLessThan(
        workspace.getBoundingClientRect().left,
      );
      expect(workspace.getBoundingClientRect().right).toBeLessThanOrEqual(
        permissions.getBoundingClientRect().left + 1,
      );
    };

    assertTrayLayout('[data-composer-shortcut="composer.workspace"]');

    await screen.rerender(<Composer sendDisabled contextRow activeThread />);
    assertTrayLayout("span[data-composer-context-control]");
  });

  it("collapses the outer cradle cleanly with no empty rim when no under-tray shows", async () => {
    await using _ = await render(<Composer sendDisabled contextRow={false} />, { router: false });
    expect(style(shell()).paddingTop).toBe("0px");
    expect(style(shell()).paddingBottom).toBe("0px");
    expect(style(shell()).borderTopWidth).toBe("0px");
    expect(style(shell()).borderTopLeftRadius).toBe("13px");
  });

  it("draws send as a red circle once there is something to send", async () => {
    await using _ = await render(<Composer sendDisabled={false} contextRow />, { router: false });
    const send = document.querySelector('button[type="submit"]')!;
    expect(style(send).width).toBe("28px");
    expect(style(send).backgroundColor).toBe("rgb(229, 72, 77)");
  });

  it("keeps send quiet while the prompt is empty", async () => {
    await using _ = await render(<Composer sendDisabled contextRow />, { router: false });
    const send = document.querySelector('button[type="submit"]')!;
    expect(style(send).backgroundColor).not.toBe("rgb(229, 72, 77)");
  });

  it("keeps the mic beside send whether or not there is text", async () => {
    await using screen = await render(<Composer sendDisabled contextRow />, { router: false });
    const mic = () => document.querySelector("[data-composer-dictate]")!;
    const send = () => document.querySelector('button[type="submit"]')!;
    expect(style(send()).display).not.toBe("none");
    expect(style(mic()).display).not.toBe("none");

    await screen.rerender(<Composer sendDisabled={false} contextRow />);
    expect(style(send()).display).not.toBe("none");
    expect(style(mic()).display).not.toBe("none");
  });

  it("leads the bar with +, @ and / and ends it with the model before the mic and send", async () => {
    await using _ = await render(<Composer sendDisabled contextRow />, { router: false });
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const plus = rect("[data-matter-composer-attach]");
    const mention = rect('[data-matter-composer-trigger="@"]');
    const slash = rect('[data-matter-composer-trigger="/"]');
    const picker = rect("[data-chat-provider-model-picker]");
    const mic = rect("[data-composer-dictate]");
    const send = rect('button[type="submit"]');
    expect(plus.right).toBeLessThanOrEqual(mention.left + 1);
    expect(mention.right).toBeLessThanOrEqual(slash.left + 1);
    expect(picker.left - slash.right).toBeGreaterThan(200);
    expect(picker.right).toBeLessThanOrEqual(mic.left + 1);
    expect(mic.right).toBeLessThanOrEqual(send.left + 1);
  });

  it("types @ or / at the caret from its bar button", async () => {
    const onInsert = vi.fn();
    await using screen = await render(
      <MatterComposerTriggerButtons disabled={false} onInsert={onInsert} />,
      { router: false },
    );
    const click = async (name: string) => {
      const button = screen.getByRole("button", { name }).element() as HTMLElement;
      await act(() => button.click());
    };
    await click("Mention files");
    await click("Commands");
    expect(onInsert.mock.calls).toEqual([["@"], ["/"]]);
  });

  it("names the workspace in one word unless a locked worktree has its own name", () => {
    const label = (input: Partial<Parameters<typeof matterTrayWorkspaceLabel>[0]>) =>
      matterTrayWorkspaceLabel({
        label: "Local checkout",
        effectiveEnvMode: "local",
        forceNewWorktree: false,
        envModeLocked: false,
        activeWorktreePath: null,
        resolve: m,
        ...input,
      });
    expect(label({})).toBe("Local");
    expect(label({ effectiveEnvMode: "worktree" })).toBe("Worktree");
    expect(label({ forceNewWorktree: true })).toBe("Worktree");
    expect(
      label({ envModeLocked: true, activeWorktreePath: "/w/feature-x", label: "feature-x" }),
    ).toBe("feature-x");
  });

  it("moves permissions to the left of the footer", async () => {
    await using _ = await render(<Composer sendDisabled contextRow />, { router: false });
    const mode = document.querySelector('[data-resting-block="mode"]')!;
    const picker = document.querySelector("[data-chat-provider-model-picker]")!;
    expect(mode.getBoundingClientRect().right).toBeLessThan(picker.getBoundingClientRect().left);
  });

  it("opens the file picker from the plus button", async () => {
    const onOpenPicker = vi.fn();
    await using screen = await render(<MatterComposerAttachButton onOpenPicker={onOpenPicker} />, {
      router: false,
    });
    const button = screen.getByRole("button", { name: "Attach files" }).element() as HTMLElement;
    await act(() => button.click());
    expect(onOpenPicker).toHaveBeenCalledTimes(1);
  });
});

describe("gooey voice button", () => {
  const svg = () => document.querySelector("[data-matter-gooey-svg]");
  const voiceMode = () => page.getByRole("button", { name: "Voice mode" });

  it("keeps Dictate inline and moves Voice Mode into the pop-out", async () => {
    using _setting = gooeySetting(false);
    await using _screen = await render(<Composer sendDisabled contextRow />, { router: false });

    const mic = page.getByRole("button", { name: "Start voice input" });
    await expect.element(mic).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Start voice mode" })).toBeVisible();
    expect(document.querySelector("[data-matter-gooey-anchor]")).toBeNull();

    await act(() => writeMatterGooeyVoice(true));
    await expect.element(mic).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Start voice mode" }))
      .not.toBeInTheDocument();
    expect(document.querySelector("[data-matter-gooey-anchor]")).not.toBeNull();
    // Idle state mounts zero SVG filters.
    expect(svg()).toBeNull();
    expect(document.querySelector("feGaussianBlur")).toBeNull();
  });

  it("pours Voice Mode out of Dictate on hover even while Send is disabled", async () => {
    using _setting = gooeySetting(true);
    using _motion = reduceMotion(false);
    const onVoiceMode = vi.fn();
    const onDictate = vi.fn();
    await using _screen = await render(
      <Composer sendDisabled contextRow onVoiceMode={onVoiceMode} onDictate={onDictate} />,
      { router: false },
    );

    await userEvent.hover(page.getByRole("button", { name: "Start voice input" }));
    await expect.element(voiceMode()).toBeVisible();
    expect(svg()).not.toBeNull();
    expect(document.querySelector("feColorMatrix")).not.toBeNull();
    expect(onDictate).not.toHaveBeenCalled();

    await userEvent.click(voiceMode());
    expect(onVoiceMode).toHaveBeenCalledTimes(1);
    await expect.poll(svg).toBeNull();
    await expect.element(voiceMode()).not.toBeInTheDocument();
  });

  it("closes when the pointer leaves, and a left click on the mic still dictates", async () => {
    using _setting = gooeySetting(true);
    using _motion = reduceMotion(false);
    const onDictate = vi.fn();
    await using _screen = await render(<Composer sendDisabled contextRow onDictate={onDictate} />, {
      router: false,
    });

    const mic = page.getByRole("button", { name: "Start voice input" });
    await userEvent.hover(mic);
    await expect.element(voiceMode()).toBeVisible();
    await userEvent.hover(page.getByRole("button", { name: "Opus 5.5" }));
    await expect.poll(svg).toBeNull();

    await userEvent.click(mic);
    expect(onDictate).toHaveBeenCalledTimes(1);
  });

  it("also opens on right-click and closes on Escape or an outside click", async () => {
    using _setting = gooeySetting(true);
    using _motion = reduceMotion(false);
    await using _screen = await render(<Composer sendDisabled contextRow />, { router: false });

    const mic = page.getByRole("button", { name: "Start voice input" });
    const openWithRightClick = async () => {
      const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      await act(() => mic.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(true);
      await expect.element(voiceMode()).toBeVisible();
    };

    await openWithRightClick();
    await userEvent.keyboard("{Escape}");
    await expect.poll(svg).toBeNull();

    await openWithRightClick();
    await act(() => {
      document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });
    await expect.poll(svg).toBeNull();
  });

  it("skips the SVG blur filter under reduced motion", async () => {
    using _setting = gooeySetting(true);
    using _motion = reduceMotion(true);
    await using _screen = await render(<Composer sendDisabled contextRow />, { router: false });

    await userEvent.hover(page.getByRole("button", { name: "Start voice input" }));
    await expect.element(voiceMode()).toBeVisible();
    expect(svg()).toBeNull();
    expect(document.querySelector("feGaussianBlur")).toBeNull();

    await userEvent.keyboard("{Escape}");
    await expect.element(voiceMode()).not.toBeInTheDocument();
  });
});
