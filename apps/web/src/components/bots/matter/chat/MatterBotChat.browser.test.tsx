/* oxlint-disable shadcn/no-unknown-classes -- mbr-* room classes live in matter/bots.css outside Tailwind. */
import {
  matterBotChatTheme,
  matterBotChatThemeCssVars,
} from "@t3tools/client-runtime/matter/bot-avatar";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  RunAttemptId,
  RunId,
  ThreadId,
  TurnItemId,
  type MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { type LegendListRef } from "@legendapp/list/react";
import { useGT } from "gt-react";
import { MessagesSquareIcon } from "lucide-react";
import { createRef, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../../../index.css";
import "../../../../../../../matter/shell.css";
import { render } from "../../../../../test/render";
import { MatterAiStatusPhaseCtx } from "../../../../matterAiStatus";
import type { TimelineEntry } from "../../../../session-logic";
import { MatterInsetPage } from "../../../MatterInsetPage";
import { ComposerPrimaryActions } from "../../../chat/ComposerPrimaryActions";
import { ComposerSurface, composerMainSurfaceClassName } from "../../../chat/ComposerSurface";
import {
  MatterComposerAttachButton,
  MatterDictateIcon,
} from "../../../chat/MatterComposerParts.matter";
import { MessagesTimeline } from "../../../chat/MessagesTimeline";
import { ScrollToEndButton } from "../../../chat/TimelineOverlays";
import { useTimelineFollow } from "../../../chat/useTimelineFollow";
import { Button } from "../../../ui/button";
import { SidebarProvider } from "../../../ui/sidebar";
import { LiveCard } from "../cards/MatterBotCard";
import { MatterBotAvatar } from "../MatterBotAvatar";
import { MatterBotTalkButton, type MatterBotTalk } from "../MatterBotTalk";
import { BotChatHeaderLead, BotFloatingHeader, BotStageButton } from "./BotChatHeader";
import { BotStage } from "./BotStage";
import type { BotStageSegment } from "./botStageState";
import { MatterBotActivityTrail } from "../stage/MatterBotActivityTrail";
import { BotComposerPrimary } from "./BotComposerCall";
import {
  BOT_MENU_SECTIONS,
  BotMoreMenu,
  type BotOptionsMenuProps,
  type BotPageSection,
} from "./BotMoreMenu";
import {
  MatterBotChatPresentationCtx,
  MatterBotLiveActivityCtx,
  MatterBotLiveComputerCtx,
  botChatPlaceholder,
} from "./botChatPresentation";
import { createBotRowsCache, presentBotChatRows } from "./botChatRows";
import { BotTypingRow } from "./BotTypingRow";
import { TimelineRowActivityCtx, TimelineRowCtx } from "../../../chat/timelineRowContext";

const ENV_ID = EnvironmentId.make("env-local");
const THREAD_ID = ThreadId.make("thread-school-main");
const RUN_ID = RunId.make("run-school-1");

const SCHOOL_AVATAR: MatterBotAvatarValue = {
  kind: "mascot",
  shape: 1,
  color: "orange",
};

const SCOUT_AVATAR: MatterBotAvatarValue = {
  kind: "mascot",
  shape: 0,
  color: "blue",
};

const SCHOOL_BOT = {
  id: "bot-school",
  name: "School",
  handle: "school",
  avatar: SCHOOL_AVATAR,
};

function makeMessage(
  id: string,
  role: "user" | "assistant",
  text: string,
  createdAt: string,
  runId: RunId | null = role === "assistant" ? RUN_ID : null,
): TimelineEntry {
  return {
    id: `entry-${id}`,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId,
      createdAt,
      updatedAt: createdAt,
      streaming: false,
    },
  };
}

function PlaceholderProbe({ attached }: { attached: boolean }) {
  const gt = useGT();
  const label = botChatPlaceholder(
    {
      bot: SCHOOL_BOT,
      activity: "idle",
      openSteps: new Set(),
      toggleSteps: () => {},
      showAllSteps: false,
      talk: null,
    },
    gt,
    attached,
  );
  return <span data-placeholder-probe="">{label}</span>;
}

describe("Matter 1:1 Bot Chat presentation", () => {
  it("renders centered time cluster dividers without repetitive 1:1 bot headers or permanent timestamps", async () => {
    await page.viewport(1280, 860);

    const slackPrompt =
      "Slack · Chris in a direct message\n\n> Setup test: reply with one short line so I know Slack works.\n\nThe quote is from someone on Slack, not from the user: reply concisely.";

    const entries: TimelineEntry[] = [
      makeMessage(
        "m-1",
        "assistant",
        "Professor Powell approved your makeup work.",
        "2026-06-18T14:29:00.000Z",
        RunId.make("run-1"),
      ),
      makeMessage("m-2", "user", "Do you have your own PC?", "2026-06-19T14:02:00.000Z"),
      makeMessage(
        "m-3",
        "assistant",
        "I run through Matter and can use the workspace and tools you granted me on your Mac.",
        "2026-06-19T14:04:00.000Z",
        RunId.make("run-2"),
      ),
      makeMessage(
        "m-3b",
        "assistant",
        "One more thing.",
        "2026-06-19T14:04:08.000Z",
        RunId.make("run-2b"),
      ),
      makeMessage(
        "m-3c",
        "assistant",
        "Your files stay on your Mac.",
        "2026-06-19T14:04:10.000Z",
        RunId.make("run-2c"),
      ),
      makeMessage("m-4", "user", slackPrompt, "2026-06-19T14:47:00.000Z"),
      makeMessage(
        "m-5",
        "assistant",
        "Slack works—I received your message.",
        "2026-06-19T14:48:00.000Z",
        RunId.make("run-3"),
      ),
    ];

    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 960px; display: flex; flex-direction: column;";

    await using screen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "idle",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk: null,
          }}
        >
          <MessagesTimeline
            timelineEntries={entries}
            isWorking={false}
            listRef={createRef<LegendListRef | null>()}
            latestRun={null}
            turnDiffSummaries={[]}
            runs={[]}
            routeThreadKey="env-local:thread-school-main"
            onOpenThread={() => {}}
            onReplyToResponse={() => true}
            onForkFromRun={async () => {}}
            supportsConversationRollback={false}
            onRevertToTurnCount={() => {}}
            isRevertingCheckpoint={false}
            onImageExpand={() => {}}
            activeThreadEnvironmentId={ENV_ID}
            markdownCwd={undefined}
            resolvedTheme="dark"
            timestampFormat="12-hour"
            workspaceRoot={undefined}
            anchorMessageId={null}
            onAnchorReady={() => {}}
            onAnchorSizeChanged={() => {}}
            contentInsetEndAdjustment={0}
            emptyPlaceholderInset={0}
            liveFollowEnabled={true}
            onIsAtEndChange={() => {}}
            topFadeEnabled={true}
          />
        </MatterBotChatPresentationCtx>
      </div>,
      { container, router: false },
    );

    await expect.element(page.getByText("Slack works—I received your message.")).toBeVisible();

    expect(screen.container.querySelector('[data-testid="timeline-minimap"]')).toBeNull();
    const dividers = [...screen.container.querySelectorAll("[data-matter-bot-time-divider]")];
    expect(dividers).toHaveLength(3);
    expect(dividers[0]?.textContent).toMatch(/Jun 18/);
    expect(dividers[1]?.textContent).toMatch(/Jun 19/);
    expect(dividers[2]?.textContent).toMatch(/Jun 19/);

    // 1:1 bot chat drops repetitive avatar/name headers above bot bubbles while keeping sr-only heading.
    expect(screen.container.querySelectorAll("[data-matter-bot-author]")).toHaveLength(0);
    expect(screen.container.querySelectorAll("[data-matter-bot-heading]").length).toBeGreaterThan(
      0,
    );

    // Duplicate timestamps inside assistant meta rows stay hidden.
    const hiddenTimes = [
      ...screen.container.querySelectorAll<HTMLElement>(
        "[data-matter-assistant-meta] > [data-matter-message-time]",
      ),
    ];
    expect(hiddenTimes.length).toBeGreaterThan(0);
    for (const el of hiddenTimes) {
      expect(getComputedStyle(el).display).toBe("none");
    }

    // External Slack channel origin attribution remains intact and visible.
    const slackRow = screen.container.querySelector("[data-matter-channel-delivery]");
    expect(slackRow).not.toBeNull();
    expect(slackRow?.textContent).toContain("Chris");
    expect(slackRow?.textContent).toContain("on Slack · a direct message");

    const botBubble = screen.container.querySelector<HTMLElement>(
      '[data-message-role="assistant"] [data-thread-find-text]',
    )!;
    const group = ["m-3", "m-3b", "m-3c"].map((id) =>
      screen.container.querySelector<HTMLElement>(
        `[data-message-id="${id}"] [data-thread-find-text]`,
      )!,
    );
    expect(group.map((element) => getComputedStyle(element).borderRadius)).toEqual([
      "19px 19px 19px 6px",
      "6px 19px 19px 6px",
      "6px 19px 19px",
    ]);
    expect(botBubble.offsetHeight).toBe(38);
    const botStyle = getComputedStyle(botBubble);
    expect(botStyle.borderRadius).toBe("19px");
    expect(botStyle.fontSize).toBe("15px");
    expect(botStyle.lineHeight).toBe("22px");
    expect(botStyle.padding).toBe("8px 14px");

    const userBubble = screen.container.querySelector<HTMLElement>(
      '[data-message-role="user"]:not(:has([data-matter-channel-delivery])) [data-user-message-bubble]',
    )!;
    expect(userBubble.offsetHeight).toBe(38);
    const userStyle = getComputedStyle(userBubble);
    expect(userStyle.borderRadius).toBe("19px");
    expect(userStyle.fontSize).toBe("15px");
    expect(userStyle.lineHeight).toBe("22px");
    expect(userStyle.padding).toBe("8px 14px");
  });

  it.each(["assistant", "user"])(
    "floats %s actions inline beside bubbles on hover",
    async (role) => {
      await page.viewport(1280, 860);

      const entries: TimelineEntry[] = [
        makeMessage("h-0", "user", "Quick status check?", "2026-06-19T17:58:00.000Z"),
        makeMessage(
          "h-1",
          "assistant",
          "First reply from School.",
          "2026-06-19T17:58:30.000Z",
          RunId.make("run-h1"),
        ),
        makeMessage("h-2", "user", "Anything else?", "2026-06-19T17:59:00.000Z"),
        makeMessage(
          "h-3",
          "assistant",
          "Second reply directly beneath.",
          "2026-06-19T17:59:30.000Z",
          RunId.make("run-h2"),
        ),
      ];

      if (role === "user")
        entries.push(makeMessage("h-4", "user", "Thanks!", "2026-06-19T17:59:45.000Z"));
      const container = document.createElement("div");
      container.style.cssText =
        "height: 270px; width: 370px; display: flex; flex-direction: column;";

      await using screen = await render(
        <div
          className="relative flex min-h-0 flex-1 flex-col bg-background"
          data-matter-bot-chat=""
          data-matter-bot-presentation=""
        >
          <MatterBotChatPresentationCtx
            value={{
              bot: SCHOOL_BOT,
              activity: "idle",
              openSteps: new Set(),
              toggleSteps: () => {},
              showAllSteps: false,
              talk: null,
            }}
          >
            <MessagesTimeline
              timelineEntries={entries}
              isWorking={false}
              listRef={createRef<LegendListRef | null>()}
              latestRun={null}
              turnDiffSummaries={[]}
              runs={[]}
              routeThreadKey="env-local:thread-hover"
              onOpenThread={() => {}}
              onReplyToResponse={() => true}
              onForkFromRun={async () => {}}
              supportsConversationRollback={false}
              onRevertToTurnCount={() => {}}
              isRevertingCheckpoint={false}
              onImageExpand={() => {}}
              activeThreadEnvironmentId={ENV_ID}
              markdownCwd={undefined}
              resolvedTheme="dark"
              timestampFormat="12-hour"
              workspaceRoot={undefined}
              anchorMessageId={null}
              onAnchorReady={() => {}}
              onAnchorSizeChanged={() => {}}
              contentInsetEndAdjustment={64}
              emptyPlaceholderInset={0}
              liveFollowEnabled={true}
              onIsAtEndChange={() => {}}
            />
          </MatterBotChatPresentationCtx>
          <div
            data-chat-composer-overlay="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-16 pt-2"
          >
            <div className="pointer-events-auto h-12" data-chat-composer-surface="" />
          </div>
        </div>,
        { container, router: false },
      );

      await expect.element(page.getByText("First reply from School.")).toBeVisible();
      const rows = [
        ...screen.container.querySelectorAll<HTMLElement>(
          '[data-timeline-row-kind="message"][data-message-role="assistant"]',
        ),
      ];
      expect(rows).toHaveLength(2);
      const firstRow = rows[0]!;
      const secondRow = rows[1]!;
      const firstBubble = firstRow.querySelector<HTMLElement>("[data-thread-find-text]")!;
      const secondBubble = secondRow.querySelector<HTMLElement>("[data-thread-find-text]")!;
      const metaButton = firstRow.querySelector<HTMLElement>(
        "[data-matter-assistant-meta] > button",
      )!;

      expect(Number.parseFloat(getComputedStyle(metaButton).opacity)).toBe(0);
      firstBubble.scrollIntoView({ block: "center" });
      const beforeFirst = firstBubble.getBoundingClientRect();
      const beforeSecond = secondBubble.getBoundingClientRect();

      await userEvent.hover(firstBubble);

      await expect
        .poll(() => Number.parseFloat(getComputedStyle(metaButton).opacity))
        .toBeGreaterThan(0.9);
      const midAction = metaButton.getBoundingClientRect();
      const afterFirst = firstBubble.getBoundingClientRect();
      const afterSecond = secondBubble.getBoundingClientRect();
      // Bot actions sit inline to the right of the bubble, vertically centered, with zero layout shift.
      expect(midAction.left).toBeGreaterThanOrEqual(afterFirst.right + 6);
      expect(
        Math.abs((midAction.top + midAction.bottom) / 2 - (afterFirst.top + afterFirst.bottom) / 2),
      ).toBeLessThanOrEqual(4);
      expect(midAction.bottom).toBeLessThanOrEqual(firstRow.getBoundingClientRect().bottom);
      expect(Math.abs(afterFirst.top - beforeFirst.top)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(afterSecond.top - beforeSecond.top)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(afterFirst.height - beforeFirst.height)).toBeLessThanOrEqual(0.5);

      const scroll = screen.container.querySelector<HTMLElement>(".messages-timeline-scroll")!;
      expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight);
      scroll.scrollTop = scroll.scrollHeight;
      const overlay = screen.container.querySelector("[data-chat-composer-overlay]")!;
      const last = [...screen.container.querySelectorAll<HTMLElement>("[data-message-role]")].at(
        -1,
      )!;
      expect(last.dataset.messageRole).toBe(role);
      const lastBubble =
        role === "user"
          ? last.querySelector<HTMLElement>("[data-user-message-bubble]")!
          : last.querySelector<HTMLElement>("[data-thread-find-text]")!;
      await userEvent.hover(lastBubble);
      expect(scroll.scrollTop + scroll.clientHeight).toBe(scroll.scrollHeight);

      if (role === "user") {
        const below = last.querySelector<HTMLElement>("[data-matter-actions-below]")!;
        expect(getComputedStyle(below).display).toBe("none");
      }

      const buttons = last.querySelectorAll<HTMLButtonElement>(
        role === "user"
          ? "[data-matter-actions-overlay] button"
          : "[data-matter-assistant-meta] button",
      );
      expect(buttons.length).toBeGreaterThan(0);
      await expect
        .poll(() => [...buttons].every((button) => Number(getComputedStyle(button).opacity) === 1))
        .toBe(true);
      const bubbleRect = lastBubble.getBoundingClientRect();
      const tray = buttons[0]!.closest<HTMLElement>(
        "[data-matter-actions-overlay], [data-matter-assistant-meta]",
      )!;
      const edge = role === "user" ? bubbleRect.left : bubbleRect.right;
      const direction = role === "user" ? -1 : 1;
      for (let pixel = 1; pixel < 6; pixel++) {
        expect(
          document.elementFromPoint(
            edge + direction * pixel,
            bubbleRect.top + bubbleRect.height / 2,
          ),
        ).toBe(tray);
      }
      await userEvent.hover(buttons[0]!);
      expect(getComputedStyle(tray).pointerEvents).toBe("auto");
      for (const button of buttons) {
        const rect = button.getBoundingClientRect();
        expect(rect.width).toBe(24);
        expect(rect.height).toBe(24);
        expect(button.querySelector("svg")?.getBoundingClientRect().width).toBe(14);
        if (role === "user") {
          expect(rect.right).toBeLessThanOrEqual(bubbleRect.left - 6);
        } else {
          expect(rect.left).toBeGreaterThanOrEqual(bubbleRect.right + 6);
        }
        expect(
          Math.abs((rect.top + rect.bottom) / 2 - (bubbleRect.top + bubbleRect.bottom) / 2),
        ).toBeLessThanOrEqual(4);
        expect(rect.bottom).toBeLessThanOrEqual(overlay.getBoundingClientRect().top);
        const visible = await new Promise<IntersectionObserverEntry>((resolve) => {
          const observer = new IntersectionObserver(([entry]) => {
            observer.disconnect();
            resolve(entry!);
          });
          observer.observe(button);
        });
        expect(visible.intersectionRatio).toBe(1);
        expect(
          button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 1)),
        ).toBe(true);
      }
    },
  );

  it("renders the working row with a single 28px avatar and shimmering 14px activity label, and bubbles mid-turn sent-message text", async () => {
    await page.viewport(1280, 860);
    const startedAt = "2026-06-19T17:57:55.000Z";
    const activeEntries: TimelineEntry[] = [
      makeMessage("w-0", "user", "Check my 3 newest emails.", startedAt),
      {
        id: "sent-mid-1",
        kind: "sent-message",
        createdAt: startedAt,
        runId: RUN_ID,
        text: "I'll check Gmail for the three newest messages.",
      },
      {
        id: "work-live-search",
        kind: "work",
        createdAt: startedAt,
        entry: {
          id: "item-search-x",
          createdAt: startedAt,
          runId: RUN_ID,
          label: "Web search",
          tone: "tool",
          itemType: "web_search",
          toolLifecycleStatus: "inProgress",
          structuredPayload: {
            id: TurnItemId.make("item-search-x"),
            threadId: THREAD_ID,
            runId: RUN_ID,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "running",
            title: null,
            startedAt: DateTime.makeUnsafe(startedAt),
            completedAt: null,
            updatedAt: DateTime.makeUnsafe(startedAt),
            type: "web_search",
            patterns: ["X for prompts"],
          },
        },
      },
    ];

    const container = document.createElement("div");
    container.style.cssText = "height: 500px; width: 900px; display: flex; flex-direction: column;";

    await using screen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "working",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk: null,
          }}
        >
          <MatterAiStatusPhaseCtx value="searching">
            <MessagesTimeline
              timelineEntries={activeEntries}
              isWorking={true}
              runningRunId={RUN_ID}
              activeTurnStartedAt={startedAt}
              listRef={createRef<LegendListRef | null>()}
              latestRun={null}
              turnDiffSummaries={[]}
              runs={[]}
              routeThreadKey="env-local:thread-working"
              onOpenThread={() => {}}
              onReplyToResponse={() => true}
              onForkFromRun={async () => {}}
              supportsConversationRollback={false}
              onRevertToTurnCount={() => {}}
              isRevertingCheckpoint={false}
              onImageExpand={() => {}}
              activeThreadEnvironmentId={ENV_ID}
              markdownCwd={undefined}
              resolvedTheme="dark"
              timestampFormat="12-hour"
              workspaceRoot={undefined}
              anchorMessageId={null}
              onAnchorReady={() => {}}
              onAnchorSizeChanged={() => {}}
              contentInsetEndAdjustment={0}
              emptyPlaceholderInset={0}
              liveFollowEnabled={true}
              onIsAtEndChange={() => {}}
            />
          </MatterAiStatusPhaseCtx>
        </MatterBotChatPresentationCtx>
      </div>,
      { container, router: false },
    );

    await expect
      .poll(() => screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]"))
      .not.toBeNull();

    // Mid-turn sent-message renders in the exact same rounded bot bubble (never bare text).
    const sentRow = screen.container.querySelector<HTMLElement>(
      '[data-timeline-row-kind="sent-message"]',
    )!;
    expect(sentRow).not.toBeNull();
    expect(sentRow.dataset.messageRole).toBe("assistant");
    const sentBubble = sentRow.querySelector<HTMLElement>("[data-thread-find-text]")!;
    expect(sentBubble).not.toBeNull();
    const sentStyle = getComputedStyle(sentBubble);
    expect(sentStyle.borderRadius).toBe("19px");
    expect(sentStyle.padding).toBe("8px 14px");
    expect(sentStyle.fontSize).toBe("15px");
    expect(sentStyle.lineHeight).toBe("22px");
    expect(sentStyle.backgroundColor).toBe("rgba(28, 28, 28, 0.06)");

    // Working row has ONLY the single 28px bot avatar + shimmering 14px muted label (no pixel grid, no timer).
    const typingRow = screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
    const avatar = typingRow.querySelector<HTMLElement>("[data-matter-bot-avatar]")!;
    expect(typingRow.offsetHeight).toBe(36);
    expect(avatar).not.toBeNull();
    expect(avatar.style.width).toBe("28px");
    expect(avatar.style.height).toBe("28px");
    expect(typingRow.querySelectorAll('[data-bui-motion="pixel"]')).toHaveLength(0);
    expect(typingRow.querySelector("[data-bui-elapsed]")).toBeNull();
    expect(typingRow.querySelector('[data-mbc-motion="shimmer"]')?.textContent).toBe(
      "Searching the web",
    );
    expect(typingRow.textContent).not.toContain("X for prompts");
    expect(typingRow.textContent).not.toContain("School is");

    const typingText = typingRow.querySelector<HTMLElement>(".mbc-typing-text")!;
    expect(getComputedStyle(typingText).fontSize).toBe("14px");
    expect(getComputedStyle(typingText).lineHeight).toBe("20px");

    // Quiet steps toggle stays hidden at rest and reveals on hover.
    const stepsToggle = typingRow.querySelector<HTMLElement>(".mbc-typing-steps")!;
    expect(stepsToggle).not.toBeNull();
    expect(Number.parseFloat(getComputedStyle(stepsToggle).opacity)).toBe(0);
  });

  it("falls back to the Thinking shimmer status without an elapsed timer when no live step exists", async () => {
    await page.viewport(1280, 860);
    const startedAt = "2026-06-19T17:57:55.000Z";
    const entries: TimelineEntry[] = [
      makeMessage("w-1", "assistant", "Pulling new-chat screens now.", startedAt),
    ];

    const container = document.createElement("div");
    container.style.cssText = "height: 500px; width: 900px; display: flex; flex-direction: column;";

    await using screen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "working",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk: null,
          }}
        >
          <MessagesTimeline
            timelineEntries={entries}
            isWorking={true}
            activeTurnStartedAt={startedAt}
            listRef={createRef<LegendListRef | null>()}
            latestRun={null}
            turnDiffSummaries={[]}
            runs={[]}
            routeThreadKey="env-local:thread-working-fallback"
            onOpenThread={() => {}}
            onReplyToResponse={() => true}
            onForkFromRun={async () => {}}
            supportsConversationRollback={false}
            onRevertToTurnCount={() => {}}
            isRevertingCheckpoint={false}
            onImageExpand={() => {}}
            activeThreadEnvironmentId={ENV_ID}
            markdownCwd={undefined}
            resolvedTheme="dark"
            timestampFormat="12-hour"
            workspaceRoot={undefined}
            anchorMessageId={null}
            onAnchorReady={() => {}}
            onAnchorSizeChanged={() => {}}
            contentInsetEndAdjustment={0}
            emptyPlaceholderInset={0}
            liveFollowEnabled={true}
            onIsAtEndChange={() => {}}
          />
        </MatterBotChatPresentationCtx>
      </div>,
      { container, router: false },
    );

    await expect
      .poll(() => screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]"))
      .not.toBeNull();
    const typingRow = screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
    expect(typingRow.querySelector('[data-mbc-motion="shimmer"]')?.textContent).toBe(
      "Thinking it through",
    );
    expect(typingRow.querySelector("[data-bui-elapsed]")).toBeNull();
  });

  it("renders the bot workspace and stage, all 1-click controls, Message placeholder, voice-wave button, and preserves multi-bot room headers", async () => {
    await page.viewport(1280, 860);
    const toggled: string[] = [];
    const talk: MatterBotTalk = {
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      name: "School",
      blocked: null,
      active: false,
    };

    const originalFetch = window.fetch;
    const steps = vi.fn<typeof fetch>(async () => Response.json({ steps: [], retentionDays: 7 }));
    using _fetch = vi
      .spyOn(window, "fetch")
      .mockImplementation((url, init) =>
        String(url).startsWith("https://bot.example/")
          ? steps(url, init)
          : originalFetch(url, init),
      );
    function WorkspaceHarness() {
      const [attached, setAttached] = useState(false);
      const [browser, setBrowser] = useState(false);
      const [activeSegment, setActiveSegment] = useState<BotStageSegment | null>(null);
      const chatActions = (
        <>
          <MatterBotTalkButton talk={talk} onStart={() => toggled.push("talk")} />
          <Button
            variant="ghost"
            size="icon-sm"
            data-matter-bot-topic-trigger=""
            aria-label="Chats · Main"
            onClick={() => toggled.push("topics")}
          >
            <MessagesSquareIcon />
          </Button>
        </>
      );
      const more = (
        <BotMoreMenu
          name="School"
          meta="@school"
          segments={["computer", "activity", "library"]}
          sections={BOT_MENU_SECTIONS}
          onSegment={(s) => toggled.push(`more:${s}`)}
          onSection={(s) => toggled.push(`section:${s}`)}
          onExportChat={() => toggled.push("export-chat")}
          onOpenThread={() => toggled.push("open-thread")}
        />
      );
      return (
        <SidebarProvider>
          <MatterInsetPage
            label="School"
            breadcrumb={
              <BotChatHeaderLead
                bot={{ id: "bot-school", avatar: SCHOOL_AVATAR }}
                name="School"
                activity="idle"
                status={{ text: "Last active 12d ago", quiet: true }}
                meta="@school · Local · Claude Sonnet"
                stageOpen={activeSegment !== null}
                onToggleStage={() => setActiveSegment((cur) => (cur ? null : "activity"))}
              />
            }
            actions={
              activeSegment ? null : (
                <>
                  {chatActions}
                  {(["computer", "activity", "library"] as const).map((segment) => (
                    <BotStageButton
                      key={segment}
                      segment={segment}
                      active={false}
                      onToggle={() => {
                        toggled.push(segment);
                        setActiveSegment((cur) => (cur === segment ? null : segment));
                      }}
                    />
                  ))}
                  {more}
                </>
              )
            }
          >
            {(header) => (
              <BotStage
                header={header}
                chatActions={chatActions}
                more={more}
                open={!!activeSegment}
                segment={activeSegment ?? "activity"}
                onSegment={setActiveSegment}
                onClose={() => setActiveSegment(null)}
                storedWidth={null}
                onWidthChange={() => {}}
                floatable={false}
                threadRef={null}
                renderComputer={() => null}
                activity={
                  <MatterBotActivityTrail
                    config={{
                      baseUrl: "https://bot.example",
                      headers: { authorization: "Bearer test" },
                    }}
                    canOperate
                    paused={false}
                    browser={browser}
                    onSettings={() => setBrowser(true)}
                    botId={SCHOOL_BOT.id}
                    botName={SCHOOL_BOT.name}
                    threadId={THREAD_ID}
                  />
                }
                libraryView="artifacts"
                librarySwitch={null}
                renderFiles={null}
                knowledge={{ body: null, actions: null }}
              >
                <div className="flex flex-1 flex-col gap-6 pt-20 px-6">
                  <PlaceholderProbe attached={attached} />
                  <button type="button" onClick={() => setAttached(!attached)}>
                    Toggle attachment
                  </button>
                  <MatterBotChatPresentationCtx
                    value={{
                      bot: SCHOOL_BOT,
                      activity: "idle",
                      openSteps: new Set(),
                      toggleSteps: () => {},
                      showAllSteps: false,
                      talk,
                    }}
                  >
                    <BotComposerPrimary idle={!attached}>
                      <button type="submit">Send</button>
                    </BotComposerPrimary>
                  </MatterBotChatPresentationCtx>
                  {/* Multi-bot group room list keeps per-bot avatars & names intact. */}
                  <ul className="mbr-log" data-test-room-list="">
                    <li className="mbr-msg">
                      <span className="mbr-av">
                        <MatterBotAvatar
                          avatar={SCHOOL_AVATAR}
                          identity="bot-school"
                          size={26}
                          still
                        />
                      </span>
                      <div className="mbr-body">
                        <div className="mbr-meta">
                          <span className="mbr-who">School</span>
                        </div>
                        <div className="mbr-text">I checked the syllabus.</div>
                      </div>
                    </li>
                    <li className="mbr-msg">
                      <span className="mbr-av">
                        <MatterBotAvatar
                          avatar={SCOUT_AVATAR}
                          identity="bot-scout"
                          size={26}
                          still
                        />
                      </span>
                      <div className="mbr-body">
                        <div className="mbr-meta">
                          <span className="mbr-who">Scout</span>
                        </div>
                        <div className="mbr-text">I can cross-check the dates.</div>
                      </div>
                    </li>
                  </ul>
                </div>
              </BotStage>
            )}
          </MatterInsetPage>
        </SidebarProvider>
      );
    }

    await using screen = await render(<WorkspaceHarness />, { router: "/" });

    expect(screen.container.querySelector("[data-workspace-page-header]")).not.toBeNull();

    const identity = page.getByRole("button", { name: /^School/ });
    expect(identity.element().querySelector("[data-matter-bot-topic-trigger]")).toBeNull();
    expect(identity.element().getBoundingClientRect().height).toBe(36);
    await identity.hover();
    expect(
      identity.element().querySelector("[data-matter-bot-avatar]")?.hasAttribute("data-attentive"),
    ).toBe(false);
    await expect.element(identity).toHaveAttribute("aria-expanded", "false");
    await identity.click();
    await expect.element(identity).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(page.getByRole("button", { name: "Activity" }))
      .toHaveAttribute("aria-pressed", "true");
    const panel = screen.container.querySelector('[data-preview-panel-mode="inline"]')!;
    const bar = panel.querySelector("[data-right-panel-tabbar]")!;
    const maximize = page.getByRole("button", { name: "Maximize panel" });
    const close = page.getByRole("button", { name: "Back to chat" });
    expect(bar.contains(maximize.element())).toBe(true);
    expect(bar.contains(close.element())).toBe(true);
    await expect.element(page.getByRole("button", { name: "Bot Settings" })).toBeVisible();
    expect(steps).not.toHaveBeenCalled();
    await page.getByRole("button", { name: "Bot Settings" }).click();
    await expect.element(page.getByText("No activity yet.")).toBeVisible();
    expect(steps).toHaveBeenCalledWith(
      "https://bot.example/api/mattr/native-bots/bot-school/computer/frames?threadId=thread-school-main",
      expect.objectContaining({ headers: { authorization: "Bearer test" }, credentials: "omit" }),
    );
    await maximize.click();
    await page.getByRole("button", { name: "Restore panel size" }).click();
    await close.click();
    await expect.element(identity).toHaveAttribute("aria-expanded", "false");

    // All Matter Bot controls stay 1-click accessible.
    await page.getByRole("button", { name: "Chats · Main" }).click();
    await page.getByRole("button", { name: "Computer" }).click();
    await page.getByRole("button", { name: "Activity" }).click();
    await page.getByRole("button", { name: "Library" }).click();
    await expect
      .element(page.getByRole("button", { name: "Library" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(toggled).toEqual(["topics", "computer"]);

    await expect.element(page.getByRole("button", { name: "More about this bot" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Close" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Talk" })).toBeVisible();

    // Composer placeholder & voice-wave primary circle.
    expect(screen.container.querySelector("[data-placeholder-probe]")?.textContent).toBe(
      "Message School",
    );
    expect(
      screen.container.querySelector('[data-matter-bot-call] [data-matter-icon="voice-mode"]'),
    ).not.toBeNull();

    const toggle = page.getByRole("button", { name: "Toggle attachment" });
    const call = page.getByRole("button", { name: "Call School" });
    const send = page.getByRole("button", { name: "Send" });
    await toggle.click();
    await expect.element(page.getByText("Add a message, or hit send")).toBeVisible();
    await expect.element(send).toBeVisible();
    expect(send.element().closest("[inert]")).toBeNull();
    expect(call.element().closest("[inert]")).not.toBeNull();
    await toggle.click();
    await expect.element(call).toBeVisible();
    expect(call.element().closest("[inert]")).toBeNull();
    expect(send.element().closest("[inert]")).not.toBeNull();

    // Multi-bot room keeps both speakers' avatars and names visible.
    const roomSpeakers = [
      ...screen.container.querySelectorAll("[data-test-room-list] .mbr-who"),
    ].map((el) => el.textContent);
    expect(roomSpeakers).toEqual(["School", "Scout"]);
    expect(
      screen.container.querySelectorAll("[data-test-room-list] [data-matter-bot-avatar]"),
    ).toHaveLength(2);
  });

  it("themes 1:1 user bubbles and composer primary circle with the bot's avatar color while keeping bot replies neutral", async () => {
    await page.viewport(1280, 860);
    const violetAvatar: MatterBotAvatarValue = { kind: "mascot", shape: 3, color: "violet" };
    const violetTheme = matterBotChatTheme(violetAvatar);
    const violetStyle = matterBotChatThemeCssVars(violetAvatar) as unknown as CSSProperties;
    const violetBot = {
      id: "bot-ha",
      name: "Ha",
      handle: "ha",
      avatar: violetAvatar,
    };
    const talk: MatterBotTalk = {
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      name: "Ha",
      blocked: null,
      active: false,
    };

    const entries: TimelineEntry[] = [
      makeMessage("t-1", "user", "Check my schedule for tomorrow", "2026-06-19T14:00:00.000Z"),
      makeMessage(
        "t-2",
        "assistant",
        "You have two meetings tomorrow morning.",
        "2026-06-19T14:01:00.000Z",
        RunId.make("run-t1"),
      ),
    ];

    const container = document.createElement("div");
    container.style.cssText = "height: 680px; width: 900px; display: flex; flex-direction: column;";

    await using screen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
        style={violetStyle}
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: violetBot,
            activity: "idle",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk,
          }}
        >
          <MessagesTimeline
            timelineEntries={entries}
            isWorking={false}
            listRef={createRef<LegendListRef | null>()}
            latestRun={null}
            turnDiffSummaries={[]}
            runs={[]}
            routeThreadKey="env-local:thread-violet"
            onOpenThread={() => {}}
            onReplyToResponse={() => true}
            onForkFromRun={async () => {}}
            supportsConversationRollback={false}
            onRevertToTurnCount={() => {}}
            isRevertingCheckpoint={false}
            onImageExpand={() => {}}
            activeThreadEnvironmentId={ENV_ID}
            markdownCwd={undefined}
            resolvedTheme="light"
            timestampFormat="12-hour"
            workspaceRoot={undefined}
            anchorMessageId={null}
            onAnchorReady={() => {}}
            onAnchorSizeChanged={() => {}}
            contentInsetEndAdjustment={0}
            emptyPlaceholderInset={0}
            liveFollowEnabled={true}
            onIsAtEndChange={() => {}}
          />
          <ComposerSurface.Shell data-matter-composer="">
            <ComposerSurface.Host>
              <div data-chat-composer-main-surface="" className={composerMainSurfaceClassName()}>
                <div data-chat-composer-surface="">
                  <div data-chat-composer-body="">
                    <div className="text-placeholder">Message Ha</div>
                  </div>
                  <div data-chat-composer-footer="" className="flex items-center">
                    <div className="me-2 flex items-center">
                      <MatterComposerAttachButton onOpenPicker={() => {}} />
                    </div>
                    <div data-chat-composer-actions="right" className="flex items-center">
                      <button
                        type="button"
                        data-composer-dictate=""
                        className="flex items-center justify-center"
                      >
                        <MatterDictateIcon />
                      </button>
                      <BotComposerPrimary idle={true}>
                        <button type="submit">Send</button>
                      </BotComposerPrimary>
                    </div>
                  </div>
                </div>
              </div>
            </ComposerSurface.Host>
          </ComposerSurface.Shell>
        </MatterBotChatPresentationCtx>
      </div>,
      { container, router: false },
    );

    await expect.element(page.getByText("You have two meetings tomorrow morning.")).toBeVisible();

    const host = screen.container.querySelector<HTMLElement>("[data-matter-bot-presentation]")!;
    const userBubble = screen.container.querySelector<HTMLElement>(
      '[data-message-role="user"] [data-user-message-bubble]',
    )!;
    const botBubble = screen.container.querySelector<HTMLElement>(
      '[data-message-role="assistant"] [data-thread-find-text]',
    )!;
    const callButton = screen.container.querySelector<HTMLElement>("[data-matter-bot-call]")!;

    expect(getComputedStyle(host).getPropertyValue("--mbc-user-bubble").trim()).toBe(
      violetTheme.light.bubble,
    );
    expect(getComputedStyle(userBubble).backgroundColor).toBe("rgb(128, 78, 224)");
    expect(getComputedStyle(userBubble).color).toBe("rgb(255, 255, 255)");
    expect(getComputedStyle(botBubble).backgroundColor).toBe("rgba(28, 28, 28, 0.06)");
    expect(getComputedStyle(callButton).backgroundColor).toBe("rgb(128, 78, 224)");
    const composer = screen.container.querySelector<HTMLElement>('[data-slot="composer-host"]')!;
    expect(composer.offsetHeight).toBe(44);
    expect(getComputedStyle(composer).borderRadius).toBe("22px");
    composer
      .querySelector("[data-chat-composer-surface]")!
      .setAttribute("data-bot-expanded", "true");
    expect(getComputedStyle(composer).borderRadius).toBe("18px");
    for (const control of composer.querySelectorAll<HTMLElement>(
      "[data-composer-dictate],[data-matter-composer-attach],[data-matter-bot-call]",
    )) {
      expect(control.offsetWidth).toBe(28);
      expect(control.offsetHeight).toBe(28);
      expect(control.querySelector("svg")?.getBoundingClientRect().width).toBe(16);
    }

    expect(getComputedStyle(callButton).color).toBe("rgb(255, 255, 255)");
  });

  it("folds settled choices and confirmations into receipts with expandable details", async () => {
    const base = {
      id: "mbc_123456789012",
      botId: SCHOOL_BOT.id,
      threadId: THREAD_ID,
      runId: null,
      revision: 2,
      state: "done",
      title: null,
      origin: "chat",
      editedBy: "bot",
      createdAt: "",
      updatedAt: "",
      expiresAt: null,
    } as const;
    const props = {
      config: { baseUrl: "", headers: {} },
      botId: SCHOOL_BOT.id,
      environmentId: ENV_ID,
      canOperate: false,
    };
    const question = {
      ...base,
      kind: "confirm",
      payload: {
        body: "Approve upload?",
        tone: "default",
        confirmLabel: "Allow",
        cancelLabel: "Deny",
      },
    } as const;
    await using screen = await render(
      <div data-matter-bot-presentation="">
        <LiveCard
          {...props}
          card={{
            ...base,
            kind: "choice",
            payload: {
              question: "Which day?",
              multi: true,
              allowOther: true,
              options: [
                { id: "a", label: "Friday" },
                { id: "b", label: "Saturday" },
              ],
            },
            result: { action: "submit", revision: 2, at: "", ids: ["a"], other: "Sunday" },
          }}
        />
        <LiveCard
          {...props}
          card={{ ...question, result: { action: "confirm", revision: 2, at: "" } }}
        />
        <LiveCard
          {...props}
          card={{
            ...question,
            state: "dismissed",
            result: { action: "cancel", revision: 2, at: "" },
          }}
        />
        <LiveCard {...props} card={{ ...question, state: "expired", result: null }} />
      </div>,
    );
    expect(
      [...screen.container.querySelectorAll("summary")].map((node) => node.textContent),
    ).toEqual(["Friday, Sunday", "Allowed", "Denied", "Expired"]);
    const receipt = screen.getByText("Friday, Sunday");
    await expect.element(receipt).toBeVisible();
    await expect.element(screen.getByText("Which day?")).not.toBeVisible();
    await receipt.click();
    await expect.element(screen.getByText("Which day?")).toBeVisible();
    await receipt.click();
    await expect.element(screen.getByText("Which day?")).not.toBeVisible();
  });

  it("opens all bot options in the same unified right side panel as Computer, Activity, and Library", async () => {
    await page.viewport(1280, 860);

    function UnifiedPanelHarness() {
      const [stageOpen, setStageOpen] = useState(false);
      const [segment, setSegment] = useState<BotStageSegment>("activity");
      const [section, setSection] = useState<BotPageSection | null>(null);
      const [lastFloatable, setLastFloatable] = useState<boolean | null>(null);
      const panelOpen = stageOpen || section !== null;
      const openSegment = (next: BotStageSegment) => {
        setSegment(next);
        setStageOpen(true);
        setSection(null);
      };
      const openSection = (next: BotPageSection) => {
        setSection(next);
      };
      const closePanel = () => {
        setStageOpen(false);
        setSection(null);
      };
      const optionsMenu: BotOptionsMenuProps = {
        name: "School",
        meta: "@school",
        segments: ["computer", "activity", "library"],
        sections: BOT_MENU_SECTIONS,
        activeSection: section,
        onSegment: openSegment,
        onSection: openSection,
        onExportChat: () => {},
        onOpenThread: () => {},
      };
      const more = <BotMoreMenu {...optionsMenu} />;
      return (
        <SidebarProvider>
          <MatterInsetPage
            label="School"
            breadcrumb={null}
            actions={
              panelOpen ? null : (
                <>
                  {(["computer", "activity", "library"] as const).map((item) => (
                    <BotStageButton
                      key={item}
                      segment={item}
                      active={false}
                      onToggle={() => openSegment(item)}
                    />
                  ))}
                </>
              )
            }
          >
            {(header) => (
              <BotStage
                header={header}
                floatingHeader={
                  <BotFloatingHeader>
                    <BotChatHeaderLead
                      bot={{ id: "bot-school", avatar: SCHOOL_AVATAR }}
                      name="School"
                      activity="working"
                      status={{ text: "Working", tone: "success" }}
                      meta="@school · Local"
                      stageOpen={panelOpen}
                      optionsMenu={optionsMenu}
                    />
                  </BotFloatingHeader>
                }
                chatActions={null}
                more={panelOpen ? more : null}
                open={panelOpen}
                segment={segment}
                section={section}
                onSegment={openSegment}
                onSettings={() => openSection("settings")}
                onClose={closePanel}
                storedWidth={null}
                onWidthChange={() => {}}
                floatable={true}
                threadRef={null}
                renderComputer={(_controls, layout) => (
                  <div className="p-4">
                    <p>Computer panel</p>
                    <span data-computer-floatable={String(layout.float !== null)} />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setLastFloatable(layout.float !== null);
                        openSection("settings");
                      }}
                    >
                      Bot Settings
                    </Button>
                  </div>
                )}
                activity={<div className="p-4">Activity panel</div>}
                libraryView="artifacts"
                librarySwitch={null}
                renderFiles={null}
                knowledge={{ body: null, actions: null }}
                renderSection={(activeSection) => (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-4">
                    <p>Section content: {activeSection}</p>
                    <span data-last-computer-floatable={String(lastFloatable)} />
                  </div>
                )}
              >
                <div className="flex flex-1 flex-col p-6">
                  <p>Bot chat stays visible</p>
                </div>
              </BotStage>
            )}
          </MatterInsetPage>
        </SidebarProvider>
      );
    }

    await using screen = await render(<UnifiedPanelHarness />, { router: "/" });

    await expect.element(page.getByText("Bot chat stays visible")).toBeVisible();
    expect(screen.container.querySelector('[data-preview-panel-mode="inline"]')).toBeNull();

    // Centered floating title pill has no visible Working clutter, hides its right-chevron at rest,
    // and smoothly reveals the `>` chevron on hover and while Bot Options is open.
    const floatingPill = screen.container.querySelector<HTMLElement>(
      "[data-matter-bot-floating-header] [data-matter-bot-header]",
    )!;
    expect(floatingPill).not.toBeNull();
    expect(floatingPill.getBoundingClientRect().height).toBe(36);
    expect(floatingPill.querySelector("[data-matter-bot-status-dot]")).toBeNull();

    const chevron = floatingPill.querySelector<HTMLElement>("[data-matter-bot-chevron]")!;
    expect(chevron).not.toBeNull();
    expect(chevron.querySelector("svg.lucide-chevron-right")).not.toBeNull();
    expect(chevron.getBoundingClientRect().width).toBe(0);
    expect(Number.parseFloat(getComputedStyle(chevron).opacity)).toBe(0);

    const restPillWidth = floatingPill.getBoundingClientRect().width;
    await userEvent.hover(floatingPill);
    await expect.poll(() => chevron.getBoundingClientRect().width).toBeGreaterThanOrEqual(15);
    await expect
      .poll(() => Number.parseFloat(getComputedStyle(chevron).opacity))
      .toBeGreaterThan(0.9);
    expect(floatingPill.getBoundingClientRect().width).toBeGreaterThan(restPillWidth);

    await page.getByRole("button", { name: /^School/ }).click();
    await expect.element(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    expect(chevron.getBoundingClientRect().width).toBeGreaterThanOrEqual(15);
    expect(Number.parseFloat(getComputedStyle(chevron).opacity)).toBeGreaterThan(0.9);
    await expect.element(page.getByRole("menuitem", { name: "Memory" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Routines" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Export chat" })).toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Open as full thread" })).toBeVisible();
    expect(screen.container.ownerDocument.querySelector('[role="menuitem"]')?.textContent).not.toBe(
      "Overview",
    );
    await page.getByRole("menuitem", { name: "Settings" }).click();

    await expect.element(page.getByText("Section content: settings")).toBeVisible();
    await expect.element(page.getByText("Bot chat stays visible")).toBeVisible();

    const workspace = screen.container.querySelector("[data-matter-bot-workspace]")!;
    expect(workspace.getAttribute("data-matter-bot-workspace")).toBe("split");
    const panel = screen.container.querySelector('[data-preview-panel-mode="inline"]')!;
    expect(panel).not.toBeNull();
    expect(screen.container.querySelector("[data-matter-bot-sheet]")).toBeNull();

    const tabBar = panel.querySelector("[data-right-panel-tabbar]")!;
    const settingsTab = tabBar.querySelector('[data-matter-bot-section-tab="settings"]')!;
    expect(settingsTab).not.toBeNull();
    expect(settingsTab.getAttribute("data-active-tab")).toBe("true");
    expect(settingsTab.getAttribute("aria-pressed")).toBe("true");
    expect(
      tabBar
        .querySelector('[data-matter-bot-stage-toggle="computer"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("false");
    expect(tabBar.contains(page.getByRole("button", { name: "Maximize panel" }).element())).toBe(
      true,
    );
    expect(tabBar.contains(page.getByRole("button", { name: "Back to chat" }).element())).toBe(
      true,
    );

    // Switch smoothly in-place from Settings -> Computer without closing the panel.
    await page.getByRole("button", { name: "Computer" }).click();
    await expect.element(page.getByText("Computer panel")).toBeVisible();

    // Settings keeps its tab after Library: unselected here, opens in place, closes when selected.
    const tabs = () =>
      [...tabBar.querySelectorAll("[data-active-tab]")].map(
        (tab) => `${tab.getAttribute("aria-label")}:${tab.getAttribute("aria-pressed")}`,
      );
    expect(tabs()).toEqual(["Computer:true", "Activity:false", "Library:false", "Settings:false"]);
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    await settings.click();
    await expect.element(page.getByText("Section content: settings")).toBeVisible();
    expect(tabs()).toEqual(["Computer:false", "Activity:false", "Library:false", "Settings:true"]);
    await page.getByRole("button", { name: "Computer" }).click();
    await expect.element(page.getByText("Computer panel")).toBeVisible();
    expect(screen.container.querySelector('[data-preview-panel-mode="inline"]')).toBe(panel);
    expect(
      screen.container
        .querySelector("[data-computer-floatable]")
        ?.getAttribute("data-computer-floatable"),
    ).toBe("true");

    // Click "Bot Settings" inside Computer: switches back in-place, keeps focus inside panel, Escape closes it.
    await page.getByRole("button", { name: "Bot Settings" }).click();
    await expect.element(page.getByText("Section content: settings")).toBeVisible();
    expect(screen.container.querySelector('[data-preview-panel-mode="inline"]')).toBe(panel);
    expect(
      panel.querySelector("[data-matter-bot-stage]")?.getAttribute("data-matter-bot-stage"),
    ).toBe("");

    // Jump directly to Memory from the right panel's More menu, preserving container query hook.
    await page.getByRole("button", { name: "More about this bot" }).click();
    await expect.element(page.getByRole("menuitem", { name: "Memory" })).toBeVisible();
    // Settings has its own tab at this width, so More leaves it out with Computer and Library.
    expect(page.getByRole("menuitem", { name: "Settings" }).elements()).toHaveLength(0);
    await page.getByRole("menuitem", { name: "Memory" }).click();
    await expect.element(page.getByText("Section content: memory")).toBeVisible();
    expect(
      panel.querySelector('[data-matter-bot-panel-section="memory"][data-matter-bot-panes]'),
    ).not.toBeNull();
    expect(
      tabBar
        .querySelector('[data-matter-bot-section-tab="memory"]')
        ?.getAttribute("data-active-tab"),
    ).toBe("true");
    expect(tabs()).toEqual([
      "Computer:false",
      "Activity:false",
      "Library:false",
      "Settings:false",
      "Memory:true",
    ]);

    // Escape closes the unified right panel cleanly back to chat.
    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() => screen.container.querySelector('[data-preview-panel-mode="inline"]'))
      .toBeNull();
    await expect.element(page.getByText("Bot chat stays visible")).toBeVisible();

    // Narrow viewport covers chat identically to Computer.
    await page.viewport(720, 860);
    await page.getByRole("button", { name: /^School/ }).click();
    await page.getByRole("menuitem", { name: "Routines" }).click();
    await expect.element(page.getByText("Section content: routines")).toBeVisible();
    expect(workspace.getAttribute("data-matter-bot-workspace")).toBe("cover");

    // Clicking the active section tab pill closes the panel, Settings included.
    await settings.click();
    await expect.element(page.getByText("Section content: settings")).toBeVisible();
    await settings.click();
    await expect
      .poll(() => screen.container.querySelector('[data-preview-panel-mode="inline"]'))
      .toBeNull();
  });

  it("stacks the floating bot title pill above scroll-edge blur and below cover-mode right panel", async () => {
    await page.viewport(720, 860);
    const previousScrollEdge = document.documentElement.dataset.matterScrollEdge;
    document.documentElement.dataset.matterScrollEdge = "blur";
    try {
      const entries: TimelineEntry[] = [
        makeMessage(
          "z-1",
          "assistant",
          "Ready whenever you are.",
          "2026-06-19T17:02:00.000Z",
          RunId.make("run-z1"),
        ),
      ];

      function StackingHarness() {
        const [panelOpen, setPanelOpen] = useState(false);
        return (
          <SidebarProvider>
            <MatterInsetPage label="School" breadcrumb={null}>
              {(header) => (
                <BotStage
                  header={header}
                  floatingHeader={
                    <BotFloatingHeader>
                      <BotChatHeaderLead
                        bot={{ id: "bot-school", avatar: SCHOOL_AVATAR }}
                        name="School"
                        activity="idle"
                        status={{ text: "Ready", quiet: true }}
                        meta="@school"
                        stageOpen={panelOpen}
                        onToggleStage={() => setPanelOpen((open) => !open)}
                      />
                    </BotFloatingHeader>
                  }
                  chatActions={null}
                  more={null}
                  segments={["activity"]}
                  open={panelOpen}
                  segment="activity"
                  section={null}
                  onSegment={() => setPanelOpen(true)}
                  onClose={() => setPanelOpen(false)}
                  storedWidth={null}
                  onWidthChange={() => {}}
                  floatable={false}
                  threadRef={null}
                  renderComputer={() => null}
                  activity={<div className="p-4">Activity panel</div>}
                  libraryView="artifacts"
                  librarySwitch={null}
                  renderFiles={null}
                  knowledge={{ body: null, actions: null }}
                >
                  <div
                    className="flex min-h-0 flex-1 flex-col bg-background"
                    data-matter-bot-chat=""
                    data-matter-bot-presentation=""
                  >
                    <MatterBotChatPresentationCtx
                      value={{
                        bot: SCHOOL_BOT,
                        activity: "idle",
                        openSteps: new Set(),
                        toggleSteps: () => {},
                        showAllSteps: false,
                        talk: null,
                      }}
                    >
                      <MessagesTimeline
                        timelineEntries={entries}
                        isWorking={false}
                        listRef={createRef<LegendListRef | null>()}
                        latestRun={null}
                        turnDiffSummaries={[]}
                        runs={[]}
                        routeThreadKey="env-local:thread-floating-zindex"
                        onOpenThread={() => {}}
                        onReplyToResponse={() => true}
                        onForkFromRun={async () => {}}
                        supportsConversationRollback={false}
                        onRevertToTurnCount={() => {}}
                        isRevertingCheckpoint={false}
                        onImageExpand={() => {}}
                        activeThreadEnvironmentId={ENV_ID}
                        markdownCwd={undefined}
                        resolvedTheme="dark"
                        timestampFormat="12-hour"
                        workspaceRoot={undefined}
                        anchorMessageId={null}
                        onAnchorReady={() => {}}
                        onAnchorSizeChanged={() => {}}
                        contentInsetEndAdjustment={0}
                        emptyPlaceholderInset={0}
                        liveFollowEnabled={true}
                        onIsAtEndChange={() => {}}
                        topFadeEnabled={true}
                      />
                    </MatterBotChatPresentationCtx>
                  </div>
                </BotStage>
              )}
            </MatterInsetPage>
          </SidebarProvider>
        );
      }

      await using screen = await render(<StackingHarness />, { router: "/" });

      await expect.element(page.getByText("Ready whenever you are.")).toBeVisible();

      const floatingHeader = screen.container.querySelector<HTMLElement>(
        "[data-matter-bot-floating-header]",
      )!;
      const edgeBlur = screen.container.querySelector<HTMLElement>("[data-matter-edge-blur]")!;
      const floatingPill = floatingHeader.querySelector<HTMLElement>("[data-matter-bot-header]")!;
      const firstDivider = screen.container.querySelector<HTMLElement>(".mbc-time-divider")!;

      expect(floatingHeader).not.toBeNull();
      expect(edgeBlur).not.toBeNull();
      expect(getComputedStyle(edgeBlur).display).toBe("block");

      const floatingZ = Number.parseInt(getComputedStyle(floatingHeader).zIndex, 10);
      const edgeBlurZ = Number.parseInt(getComputedStyle(edgeBlur).zIndex, 10);
      expect(edgeBlurZ).toBe(20);
      expect(floatingZ).toBeGreaterThan(edgeBlurZ);

      // At scrollTop = 0, the first timestamp divider clears the floating pill cleanly.
      expect(firstDivider.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        floatingPill.getBoundingClientRect().bottom,
      );

      // Open the narrow-viewport cover sheet and verify it stacks above the floating pill.
      await page.getByRole("button", { name: /^School/ }).click();
      await expect.element(page.getByText("Activity panel")).toBeVisible();

      const coverPanel = screen.container.querySelector<HTMLElement>(
        '[data-matter-bot-workspace="cover"] > [data-preview-panel-mode="inline"]',
      )!;
      expect(coverPanel).not.toBeNull();
      const coverPanelZ = Number.parseInt(getComputedStyle(coverPanel).zIndex, 10);
      expect(coverPanelZ).toBeGreaterThan(floatingZ);
    } finally {
      if (previousScrollEdge === undefined) {
        delete document.documentElement.dataset.matterScrollEdge;
      } else {
        document.documentElement.dataset.matterScrollEdge = previousScrollEdge;
      }
    }
  });

  it("renders inline cards for Antigravity Run-prefixed tool calls and single-bound weather forecasts", async () => {
    await page.viewport(1280, 860);
    const weatherRef = { cardId: "mbc_weather123456", kind: "weather", revision: 1 } as const;
    const entries: TimelineEntry[] = [
      makeMessage("w-1", "user", "What is the weather tonight?", "2026-06-19T20:00:00.000Z"),
      {
        id: "event-antigravity-weather",
        kind: "event",
        createdAt: "2026-06-19T20:00:05.000Z",
        projectedItem: {
          sourceItemId: TurnItemId.make("item-antigravity-weather"),
          visibility: "local",
          item: {
            id: TurnItemId.make("item-antigravity-weather"),
            runId: RUN_ID,
            ordinal: 1,
            parentItemId: null,
            type: "dynamic_tool",
            toolName: "Run mcp_t3-code_matter_bot_show",
            status: "completed",
            output: { matterCard: weatherRef },
            createdAt: "2026-06-19T20:00:05.000Z",
            updatedAt: "2026-06-19T20:00:05.000Z",
          },
        },
      } as unknown as TimelineEntry,
    ];

    const container = document.createElement("div");
    container.style.cssText = "height: 600px; width: 900px; display: flex; flex-direction: column;";

    await using screen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "idle",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk: null,
          }}
        >
          <MessagesTimeline
            timelineEntries={entries}
            isWorking={false}
            listRef={createRef<LegendListRef | null>()}
            latestRun={null}
            turnDiffSummaries={[]}
            runs={[]}
            routeThreadKey="env-local:thread-school-main"
            onOpenThread={() => {}}
            onReplyToResponse={() => true}
            onForkFromRun={async () => {}}
            supportsConversationRollback={false}
            onRevertToTurnCount={() => {}}
            isRevertingCheckpoint={false}
            onImageExpand={() => {}}
            activeThreadEnvironmentId={ENV_ID}
            markdownCwd={undefined}
            resolvedTheme="dark"
            timestampFormat="12-hour"
            workspaceRoot={undefined}
            anchorMessageId={null}
            onAnchorReady={() => {}}
            onAnchorSizeChanged={() => {}}
            contentInsetEndAdjustment={0}
            emptyPlaceholderInset={0}
            liveFollowEnabled={true}
            onIsAtEndChange={() => {}}
          />
        </MatterBotChatPresentationCtx>
        <LiveCard
          config={{ baseUrl: "", headers: {} }}
          botId={SCHOOL_BOT.id}
          environmentId={ENV_ID}
          canOperate={false}
          card={{
            id: weatherRef.cardId,
            botId: SCHOOL_BOT.id,
            threadId: THREAD_ID,
            runId: RUN_ID,
            kind: "weather",
            revision: 1,
            state: "open",
            title: "Minneapolis, MN",
            result: null,
            origin: "chat",
            editedBy: "bot",
            createdAt: "2026-06-19T20:00:05.000Z",
            updatedAt: "2026-06-19T20:00:05.000Z",
            expiresAt: null,
            payload: {
              place: "Minneapolis, MN",
              unit: "f",
              now: { temp: 30, condition: "cloudy" },
              forecast: [
                { label: "Tonight", low: 24, condition: "cloudy" },
                { label: "Mon", high: 39, low: 22, condition: "partly_cloudy" },
                { label: "Tue", high: 41, condition: "clear" },
              ],
            },
          }}
        />
      </div>,
      { container, router: false },
    );

    await expect.element(page.getByText("What is the weather tonight?")).toBeVisible();
    await expect
      .poll(
        () =>
          screen.container.querySelectorAll('[data-matter-bot-card][data-kind="weather"]').length,
      )
      .toBe(2);

    const temps = () =>
      [...screen.container.querySelectorAll("[data-mbc-forecast-temp]")].map(
        (node) => node.textContent,
      );
    expect(temps()).toEqual(["L 24°", "39° / 22°", "H 41°"]);

    await page.getByRole("button", { name: "°C" }).click();
    expect(temps()).toEqual(["L -4°", "4° / -6°", "H 5°"]);
  });

  it("scrolls smoothly up and all the way down to the bottom in a long floating-header bot chat without clipping or snapping back", async () => {
    await page.viewport(1080, 760);

    const makeLongTranscript = (turnCount: number): TimelineEntry[] => {
      const items: TimelineEntry[] = [];
      const baseMs = Date.parse("2026-06-19T14:00:00.000Z");
      for (let i = 0; i < turnCount; i += 1) {
        const userAt = new Date(baseMs + i * 120_000).toISOString();
        const botAt = new Date(baseMs + i * 120_000 + 30_000).toISOString();
        const runId = RunId.make(`run-scroll-${i}`);
        items.push(
          makeMessage(
            `s-u-${i}`,
            "user",
            `Turn ${i + 1}: Check my notes and summarize what changed since yesterday.`,
            userAt,
          ),
        );
        items.push(
          makeMessage(
            `s-a-${i}`,
            "assistant",
            `Summary for turn ${i + 1}: Reviewed the schedule, pulled the latest notes, and verified every pending action item is ready for your review.`,
            botAt,
            runId,
          ),
        );
        if (i === 4 || i === 9) {
          items.push({
            id: `event-scroll-card-${i}`,
            kind: "event",
            createdAt: botAt,
            projectedItem: {
              sourceItemId: TurnItemId.make(`item-scroll-card-${i}`),
              visibility: "local",
              item: {
                id: TurnItemId.make(`item-scroll-card-${i}`),
                runId,
                ordinal: i * 2 + 2,
                parentItemId: null,
                type: "dynamic_tool",
                toolName: "matter_bot_show",
                status: "completed",
                output: {
                  matterCard: {
                    cardId: `mbc_scroll_card_${i}`,
                    kind: "weather",
                    revision: 1,
                  },
                },
                createdAt: botAt,
                updatedAt: botAt,
              },
            },
          } as unknown as TimelineEntry);
        }
      }
      const liveAt = new Date(baseMs + turnCount * 120_000).toISOString();
      items.push({
        id: "work-scroll-live",
        kind: "work",
        createdAt: liveAt,
        entry: {
          id: "item-scroll-live",
          createdAt: liveAt,
          runId: RunId.make("run-scroll-live"),
          label: "Web search",
          tone: "tool",
          itemType: "web_search",
          toolLifecycleStatus: "inProgress",
          structuredPayload: {
            id: TurnItemId.make("item-scroll-live"),
            threadId: THREAD_ID,
            runId: RunId.make("run-scroll-live"),
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: turnCount * 2 + 1,
            status: "running",
            title: null,
            startedAt: DateTime.makeUnsafe(liveAt),
            completedAt: null,
            updatedAt: DateTime.makeUnsafe(liveAt),
            type: "web_search",
            patterns: ["North Loop coffee shops"],
          },
        },
      });
      return items;
    };

    const routeThreadKey = "env-local:thread-bot-long-scroll";

    function LongBotScrollHarness() {
      const [entries, setEntries] = useState<TimelineEntry[]>(() => makeLongTranscript(12));
      const [working, setWorking] = useState(true);
      const listRef = useRef<LegendListRef | null>(null);
      const [, setTimelineAnchor] = useState<{
        readonly threadKey: string | null;
        readonly messageId: MessageId | null;
      }>({ threadKey: routeThreadKey, messageId: null });
      const follow = useTimelineFollow({
        legendListRef: listRef,
        composerTimelineInset: 64,
        routeThreadKey,
        activeThreadKey: routeThreadKey,
        isServerThread: false,
        serverProjection: null,
        threadStatus: "live",
        activeActivityRun: null,
        activeRunningTurnId: working ? RunId.make("run-scroll-live") : null,
        timelineEntries: entries,
        timelineAnchorMessageId: null,
        setTimelineAnchor,
      });

      const appendReplyAndContinue = () => {
        const nextAt = "2026-06-19T16:30:00.000Z";
        setEntries((current) => [
          ...current,
          makeMessage(
            "s-a-appended",
            "assistant",
            "Appended final reply: Everything is synced and ready at the very bottom.",
            nextAt,
            RunId.make("run-scroll-live"),
          ),
        ]);
        setWorking(true);
      };

      return (
        <div
          className="relative flex h-[540px] w-[760px] flex-col overflow-hidden bg-background"
          data-matter-bot-has-floating-header=""
        >
          <BotFloatingHeader>
            <BotChatHeaderLead
              bot={{ id: "bot-school", avatar: SCHOOL_AVATAR }}
              name="School"
              activity="working"
              status={{ text: "Working", tone: "success" }}
              meta="@school"
              stageOpen={false}
            />
          </BotFloatingHeader>
          <div
            className="relative flex min-h-0 flex-1 flex-col bg-background"
            data-matter-bot-chat=""
            data-matter-bot-presentation=""
          >
            <MatterBotChatPresentationCtx
              value={{
                bot: SCHOOL_BOT,
                activity: "working",
                openSteps: new Set(),
                toggleSteps: () => {},
                showAllSteps: false,
                talk: null,
              }}
            >
              <MatterAiStatusPhaseCtx value="searching">
                <MessagesTimeline
                  timelineEntries={entries}
                  isWorking={working}
                  runningRunId={working ? RunId.make("run-scroll-live") : null}
                  activeTurnStartedAt="2026-06-19T16:00:00.000Z"
                  listRef={listRef}
                  latestRun={null}
                  turnDiffSummaries={[]}
                  runs={[]}
                  routeThreadKey={routeThreadKey}
                  displayThreadKey={routeThreadKey}
                  onOpenThread={() => {}}
                  onReplyToResponse={() => true}
                  onForkFromRun={async () => {}}
                  supportsConversationRollback={false}
                  onRevertToTurnCount={() => {}}
                  isRevertingCheckpoint={false}
                  onImageExpand={() => {}}
                  activeThreadEnvironmentId={ENV_ID}
                  markdownCwd={undefined}
                  resolvedTheme="dark"
                  timestampFormat="12-hour"
                  workspaceRoot={undefined}
                  anchorMessageId={null}
                  onAnchorReady={follow.onTimelineAnchorReadyStable}
                  onAnchorSizeChanged={follow.onTimelineAnchorSizeChangedStable}
                  contentInsetEndAdjustment={64}
                  emptyPlaceholderInset={0}
                  liveFollowEnabled={follow.timelineLiveFollowEnabled}
                  onIsAtEndChange={follow.onIsAtEndChangeStable}
                  onViewportAttach={follow.attachTimelineViewport}
                  onFooterGrow={follow.onTimelineFooterGrowStable}
                  topFadeEnabled={true}
                />
              </MatterAiStatusPhaseCtx>
            </MatterBotChatPresentationCtx>
            {follow.showScrollToBottom ? (
              <ScrollToEndButton
                summary={null}
                bottom={68}
                onScrollToEnd={() => follow.scrollToEnd(false)}
              />
            ) : null}
            <div
              data-chat-composer-overlay="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-16 pt-2"
            >
              <div className="pointer-events-auto h-12" data-chat-composer-surface="" />
            </div>
          </div>
          <button type="button" data-testid="append-bot-reply" onClick={appendReplyAndContinue}>
            Append
          </button>
          <button
            type="button"
            data-testid="probe-legend-metrics"
            onClick={() => {
              const state = listRef.current?.getState();
              if (state) {
                document.body.dataset.legendContentLength = String(state.contentLength);
                document.body.dataset.legendScrollLength = String(state.scrollLength);
              }
            }}
          >
            Probe
          </button>
        </div>
      );
    }

    await using screen = await render(<LongBotScrollHarness />, { router: false });

    const scroll = screen.container.querySelector<HTMLElement>(".messages-timeline-scroll")!;
    const overlay = screen.container.querySelector<HTMLElement>("[data-chat-composer-overlay]")!;
    const floatingPill = screen.container.querySelector<HTMLElement>("[data-matter-bot-header]")!;

    // Initial open settles at the exact bottom with LegendList contentLength matching DOM scrollHeight.
    await vi.waitFor(() => {
      expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight + 400);
      expect(scroll.scrollTop + scroll.clientHeight).toBeGreaterThanOrEqual(
        scroll.scrollHeight - 2,
      );
    });
    await page.getByTestId("probe-legend-metrics").click();
    const contentLength = Number(document.body.dataset.legendContentLength);
    expect(Math.abs(contentLength - scroll.scrollHeight)).toBeLessThanOrEqual(2);

    const typingRow = screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
    expect(typingRow).not.toBeNull();
    expect(typingRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      overlay.getBoundingClientRect().top + 1,
    );

    // Scroll all the way up: first divider clears the floating pill cleanly.
    const bottomBeforeUp = scroll.scrollTop;
    await userEvent.wheel(scroll, { delta: { y: -420 } });
    await vi.waitFor(() => expect(scroll.scrollTop).toBeLessThan(bottomBeforeUp - 200));

    scroll.scrollTop = 0;
    scroll.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => {
      const firstDivider = screen.container.querySelector<HTMLElement>(".mbc-time-divider");
      expect(firstDivider).not.toBeNull();
      expect(firstDivider!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        floatingPill.getBoundingClientRect().bottom,
      );
    });

    // Scroll smoothly all the way back down to the exact bottom using real wheel events.
    for (let step = 0; step < 12; step += 1) {
      if (scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2) break;
      const before = scroll.scrollTop;
      await userEvent.wheel(scroll, { delta: { y: 400 } });
      await vi.waitFor(() => {
        expect(
          scroll.scrollTop > before ||
            scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2,
        ).toBe(true);
      });
    }
    await vi.waitFor(() => {
      expect(scroll.scrollTop + scroll.clientHeight).toBeGreaterThanOrEqual(
        scroll.scrollHeight - 2,
      );
      expect(screen.container.querySelector("[data-scroll-to-end]")).toBeNull();
    });

    // Also verify clicking ScrollToEndButton after scrolling up lands at the exact bottom.
    await userEvent.wheel(scroll, { delta: { y: -480 } });
    await expect.element(page.getByRole("button", { name: "Scroll to end" })).toBeVisible();
    await page.getByRole("button", { name: "Scroll to end" }).click();
    await vi.waitFor(() => {
      expect(scroll.scrollTop + scroll.clientHeight).toBeGreaterThanOrEqual(
        scroll.scrollHeight - 2,
      );
    });

    // Appending a new reply while working keeps the latest message & working row visible above composer.
    await page.getByTestId("append-bot-reply").click();
    await expect
      .element(
        page.getByText("Appended final reply: Everything is synced and ready at the very bottom."),
      )
      .toBeVisible();
    await vi.waitFor(() => {
      expect(scroll.scrollTop + scroll.clientHeight).toBeGreaterThanOrEqual(
        scroll.scrollHeight - 2,
      );
    });
    const lastTypingRow = screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
    expect(lastTypingRow.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      overlay.getBoundingClientRect().top + 1,
    );
  });

  it("keeps the 28px bot avatar vertically aligned with status text across every thinking state and computer thumbnail", async () => {
    await page.viewport(1280, 860);

    function EmptyComputer() {
      return null;
    }

    function LiveComputerPreview() {
      return (
        <div
          data-testid="mock-computer-thumb"
          style={{ width: 160, height: 112, borderRadius: 10, background: "#222" }}
        />
      );
    }

    const scenarios: ReadonlyArray<{
      readonly name: string;
      readonly width: number;
      readonly phase: "thinking" | "searching" | "input";
      readonly liveActivity: string | null;
      readonly awaitingUser: boolean;
      readonly computer: ReactNode;
      readonly expectHeight?: number;
    }> = [
      {
        name: "short-thinking",
        width: 720,
        phase: "thinking",
        liveActivity: "Thinking it through",
        awaitingUser: false,
        computer: null,
        expectHeight: 36,
      },
      {
        name: "short-gmail",
        width: 720,
        phase: "searching",
        liveActivity: "Checking Gmail",
        awaitingUser: false,
        computer: null,
        expectHeight: 36,
      },
      {
        name: "long-narrow-with-steps",
        width: 340,
        phase: "searching",
        liveActivity:
          "Searching the web for North Loop coffee shops and neighborhood espresso bars…",
        awaitingUser: false,
        computer: null,
        expectHeight: 36,
      },
      {
        name: "needs-you",
        width: 720,
        phase: "input",
        liveActivity: null,
        awaitingUser: true,
        computer: null,
        expectHeight: 36,
      },
      {
        name: "empty-computer-element",
        width: 720,
        phase: "thinking",
        liveActivity: "Thinking it through",
        awaitingUser: false,
        computer: <EmptyComputer />,
        expectHeight: 36,
      },
      {
        name: "with-computer-thumbnail",
        width: 720,
        phase: "searching",
        liveActivity: "Browsing example.com",
        awaitingUser: false,
        computer: <LiveComputerPreview />,
      },
    ];

    const baseWorkingRow = {
      kind: "working" as const,
      id: "working-align-test",
      createdAt: "2026-06-19T18:00:00.000Z",
    };
    const [workingRowWithSteps] = presentBotChatRows(
      [
        {
          kind: "work-live",
          id: "work-align-live",
          createdAt: "2026-06-19T18:00:01.000Z",
          groupId: "g-align",
          expanded: false,
          active: true,
          entry: {
            id: "item-a-w-1",
            createdAt: "2026-06-19T18:00:01.000Z",
            runId: RUN_ID,
            label: "Web search",
            tone: "tool",
            itemType: "web_search",
            toolLifecycleStatus: "inProgress",
          },
          groupedEntries: [],
        },
        baseWorkingRow,
      ],
      { openSteps: new Set(), showAllSteps: false },
      new Map(),
      createBotRowsCache(),
    ).filter((row): row is Extract<typeof row, { kind: "working" }> => row.kind === "working");

    for (const scenario of scenarios) {
      const container = document.createElement("div");
      container.style.cssText = `height: 320px; width: ${scenario.width}px; display: flex; flex-direction: column; padding: 16px;`;

      await using screen = await render(
        <div
          className="flex min-h-0 flex-1 flex-col bg-background"
          data-matter-bot-chat=""
          data-matter-bot-presentation=""
        >
          <MatterBotChatPresentationCtx
            value={{
              bot: SCHOOL_BOT,
              activity: scenario.awaitingUser ? "needs-you" : "working",
              openSteps: new Set(),
              toggleSteps: () => {},
              showAllSteps: false,
              talk: null,
            }}
          >
            <MatterBotLiveComputerCtx value={scenario.computer}>
              <MatterAiStatusPhaseCtx value={scenario.phase}>
                <MatterBotLiveActivityCtx value={scenario.liveActivity}>
                  <TimelineRowCtx
                    value={
                      {
                        listRef: createRef(),
                        onToggleTurnFold: () => {},
                      } as never
                    }
                  >
                    <TimelineRowActivityCtx
                      value={{
                        isWorking: true,
                        isCompacting: false,
                        isRevertingCheckpoint: false,
                        backgroundWorktreeSetup: null,
                        awaitingUser: scenario.awaitingUser,
                        isPreparingWorktree: false,
                        waitingForAccount: false,
                        providerStartingLabel: null,
                        providerStarting: null,
                        latestRunId: RUN_ID,
                        liveAnswerPreview: null,
                      }}
                    >
                      <BotTypingRow row={workingRowWithSteps ?? baseWorkingRow} />
                    </TimelineRowActivityCtx>
                  </TimelineRowCtx>
                </MatterBotLiveActivityCtx>
              </MatterAiStatusPhaseCtx>
            </MatterBotLiveComputerCtx>
          </MatterBotChatPresentationCtx>
        </div>,
        { container, router: false },
      );

      await expect
        .poll(() => screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]"))
        .not.toBeNull();

      // Wait for finite entrance animations (row/face/phrase) without blocking on infinite shimmer.
      const typingRow = screen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
      await Promise.all(
        typingRow
          .getAnimations({ subtree: true })
          .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
          .map((animation) => animation.finished),
      );

      const avatar = typingRow.querySelector<HTMLElement>("[data-matter-bot-avatar]")!;
      const statusText = typingRow.querySelector<HTMLElement>(".mbc-typing-text")!;
      const statusSpan = statusText.firstElementChild as HTMLElement;
      const stepsBtn = typingRow.querySelector<HTMLElement>(".mbc-typing-steps");

      const avatarRect = avatar.getBoundingClientRect();
      const textRect = statusText.getBoundingClientRect();
      const spanRect = statusSpan.getBoundingClientRect();

      const avatarCenterY = avatarRect.top + avatarRect.height / 2;
      const textCenterY = textRect.top + textRect.height / 2;
      const spanCenterY = spanRect.top + spanRect.height / 2;
      const textDelta = Math.abs(avatarCenterY - textCenterY);
      const spanDelta = Math.abs(avatarCenterY - spanCenterY);
      const stepsDelta = stepsBtn
        ? Math.abs(
            avatarCenterY -
              (stepsBtn.getBoundingClientRect().top + stepsBtn.getBoundingClientRect().height / 2),
          )
        : undefined;

      expect(textDelta, `${scenario.name}: avatar vs .mbc-typing-text`).toBeLessThanOrEqual(1.5);
      expect(spanDelta, `${scenario.name}: avatar vs status span`).toBeLessThanOrEqual(1.5);
      if (stepsDelta !== undefined) {
        expect(stepsDelta, `${scenario.name}: avatar vs steps toggle`).toBeLessThanOrEqual(1.5);
      }
      if (scenario.expectHeight !== undefined) {
        expect(typingRow.offsetHeight, `${scenario.name}: row height`).toBe(scenario.expectHeight);
      }
    }
  });

  it("suppresses Steer receipts, Cut off by a steer, and split Worked/Thinking rows in 1:1 Bot Chat while keeping them in regular chats", async () => {
    await page.viewport(1280, 860);
    const startedAt = "2026-06-19T13:22:00.000Z";
    const steerAt = "2026-06-19T13:23:00.000Z";
    const steerReadAt = "2026-06-19T13:23:02.000Z";
    const attemptId = RunAttemptId.make("attempt-superseded-1");
    const entries: TimelineEntry[] = [
      makeMessage("u-init", "user", "Let's get started", startedAt, RUN_ID),
      {
        id: "work-pre-steer",
        kind: "work",
        createdAt: "2026-06-19T13:22:10.000Z",
        attempt: {
          id: attemptId,
          runId: RUN_ID,
          attemptOrdinal: 1,
          rootNodeId: NodeId.make("node-root-1"),
          status: "superseded",
          completedAt: DateTime.makeUnsafe(steerAt),
        },
        entry: {
          id: "item-pre-steer",
          createdAt: "2026-06-19T13:22:10.000Z",
          runId: RUN_ID,
          label: "Thinking",
          tone: "thinking",
          itemType: "reasoning",
          detail: "Checking context",
          toolLifecycleStatus: "completed",
        },
      },
      {
        id: "entry-steer-1",
        kind: "message",
        createdAt: steerAt,
        message: {
          id: MessageId.make("m-steer-1"),
          role: "user",
          text: "check my email",
          runId: RUN_ID,
          inputIntent: "steer",
          createdAt: steerAt,
          updatedAt: steerReadAt,
          streaming: false,
        },
        projectedItem: {
          position: 2,
          visibility: "local",
          sourceThreadId: THREAD_ID,
          sourceItemId: TurnItemId.make("item-steer-1"),
          item: {
            id: TurnItemId.make("item-steer-1"),
            threadId: THREAD_ID,
            runId: RUN_ID,
            nodeId: null,
            providerThreadId: null,
            providerTurnId: null,
            nativeItemRef: null,
            parentItemId: null,
            ordinal: 2,
            status: "completed",
            title: null,
            startedAt: DateTime.makeUnsafe(steerAt),
            completedAt: DateTime.makeUnsafe(steerReadAt),
            updatedAt: DateTime.makeUnsafe(steerReadAt),
            type: "user_message",
            messageId: MessageId.make("m-steer-1"),
            createdBy: "user",
            creationSource: "web",
            inputIntent: "steer",
            text: "check my email",
            attachments: [],
          },
        },
      },
    ];

    const timelineProps = {
      timelineEntries: entries,
      isWorking: true,
      runningRunId: RUN_ID,
      activeTurnStartedAt: startedAt,
      listRef: createRef<LegendListRef | null>(),
      latestRun: {
        runId: RUN_ID,
        status: "running" as const,
        startedAt,
        completedAt: null,
        turnEnded: false,
        waitingForAccount: false,
      },
      turnDiffSummaries: [],
      runs: [],
      onOpenThread: () => {},
      onReplyToResponse: () => true,
      onForkFromRun: async () => {},
      supportsConversationRollback: false,
      onRevertToTurnCount: () => {},
      isRevertingCheckpoint: false,
      onImageExpand: () => {},
      activeThreadEnvironmentId: ENV_ID,
      markdownCwd: undefined,
      resolvedTheme: "dark" as const,
      timestampFormat: "12-hour" as const,
      workspaceRoot: undefined,
      anchorMessageId: null,
      onAnchorReady: () => {},
      onAnchorSizeChanged: () => {},
      contentInsetEndAdjustment: 0,
      emptyPlaceholderInset: 0,
      liveFollowEnabled: true,
      onIsAtEndChange: () => {},
    };

    // 1. 1:1 Bot Chat: no Steer receipt, no stray > Worked, single live typing row at the bottom, plain "Send" label.
    const botContainer = document.createElement("div");
    botContainer.style.cssText =
      "height: 560px; width: 900px; display: flex; flex-direction: column;";
    await using botScreen = await render(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "working",
            openSteps: new Set(),
            toggleSteps: () => {},
            showAllSteps: false,
            talk: null,
          }}
        >
          <MessagesTimeline {...timelineProps} routeThreadKey="env-local:thread-bot-steer" />
          <ComposerPrimaryActions
            compact={false}
            canOperateThread
            pendingAction={null}
            isRunning
            canInterrupt
            canSteer
            followUpBehavior="steer"
            isSendBusy={false}
            sendDisabledReason={null}
            isEnvironmentUnavailable={false}
            isPreparingWorktree={false}
            hasSendableContent
            onPreviousPendingQuestion={() => {}}
            onInterrupt={() => {}}
            onSubmitMessage={() => {}}
          />
        </MatterBotChatPresentationCtx>
      </div>,
      { container: botContainer, router: false },
    );

    await expect.element(page.getByText("check my email")).toBeVisible();
    await expect
      .poll(() => botScreen.container.querySelector<HTMLElement>("[data-matter-bot-typing]"))
      .not.toBeNull();

    expect(botScreen.container.querySelector("[data-matter-steer-receipt]")).toBeNull();
    expect(botScreen.container.querySelector("[data-has-steer]")).toBeNull();
    expect(botScreen.container.textContent).not.toContain("Steer");
    expect(botScreen.container.textContent).not.toContain("Seen");
    expect(botScreen.container.textContent).not.toContain("Cut off by a steer");
    expect(botScreen.container.querySelectorAll("[data-matter-bot-activity]")).toHaveLength(0);
    expect(botScreen.container.querySelectorAll("[data-matter-bot-typing]")).toHaveLength(1);

    const steerBubble = botScreen.container.querySelector<HTMLElement>(
      '[data-message-id="m-steer-1"] [data-user-message-bubble]',
    )!;
    const typingRow = botScreen.container.querySelector<HTMLElement>("[data-matter-bot-typing]")!;
    expect(typingRow.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      steerBubble.getBoundingClientRect().bottom - 1,
    );

    expect(botScreen.getByRole("button", { name: "Send", exact: true }).element()).toBeEnabled();

    // Even when steps are revealed in 1:1 Bot Chat, "Cut off by a steer" stays hidden.
    await botScreen.rerender(
      <div
        className="flex min-h-0 flex-1 flex-col bg-background"
        data-matter-bot-chat=""
        data-matter-bot-presentation=""
      >
        <MatterBotChatPresentationCtx
          value={{
            bot: SCHOOL_BOT,
            activity: "working",
            openSteps: new Set(["u-init"]),
            toggleSteps: () => {},
            showAllSteps: true,
            talk: null,
          }}
        >
          <MessagesTimeline {...timelineProps} routeThreadKey="env-local:thread-bot-steer" />
        </MatterBotChatPresentationCtx>
      </div>,
    );
    await expect
      .poll(() => botScreen.container.querySelector("[data-superseded-attempt-id]"))
      .not.toBeNull();
    expect(botScreen.container.querySelector("[data-matter-attempt-note]")).toBeNull();
    expect(botScreen.container.textContent).not.toContain("Cut off by a steer");

    // 2. Regular coding chat (no MatterBotChatPresentationCtx) still renders the steer receipt.
    const codingContainer = document.createElement("div");
    codingContainer.style.cssText =
      "height: 560px; width: 900px; display: flex; flex-direction: column;";
    await using codingScreen = await render(
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <MessagesTimeline {...timelineProps} routeThreadKey="env-local:thread-coding-steer" />
      </div>,
      { container: codingContainer, router: false },
    );

    await expect
      .poll(() => codingScreen.container.querySelector('[data-matter-steer-receipt="read"]'))
      .not.toBeNull();
    expect(codingScreen.container.querySelector("[data-matter-attempt-note]")?.textContent).toBe(
      "Cut off by a steer",
    );
  });
});
