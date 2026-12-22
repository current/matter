/* oxlint-disable shadcn/no-unknown-classes -- mbc-typing-steps comes from matter/bot-chat.css outside Tailwind. */
import { useGT } from "gt-react";
import { WrenchIcon } from "lucide-react";
import { use, type KeyboardEvent, type MouseEvent } from "react";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../../../contextMenuSource";
import { readLocalApi } from "../../../../localApi";
import { TimelineRowCtx } from "../../../chat/timelineRowContext";
import { Button } from "../../../ui/button";
import { SharedTooltipTrigger } from "../../../ui/shared-tooltip";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { botStepsTarget, type BotStepsTarget } from "./botChatRows";

/**
 * Whether a turn's steps show, and the action that shows or hides them. The steps open above the
 * row that asked, so that row holds still on screen while they do.
 */
function useBotSteps(target: BotStepsTarget | undefined) {
  const presentation = use(MatterBotChatPresentationCtx);
  const ctx = use(TimelineRowCtx);
  if (!presentation || !target) return null;
  const shown = presentation.openSteps.has(target.segmentKey);
  const toggle = (anchor: Element | null) => {
    const rowId = anchor?.closest<HTMLElement>("[data-timeline-row-id]")?.dataset.timelineRowId;
    const list = ctx.listRef.current;
    if (rowId && list) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: rowId });
    }
    presentation.toggleSteps(target.segmentKey);
    // Upstream keeps a finished run's steps behind its own fold; showing them opens it too.
    if (!shown) for (const runId of target.collapsedFoldRunIds) ctx.onToggleTurnFold(runId);
  };
  return { shown, toggle };
}

/** "Show tool calls" among a bot reply's hover actions. */
export function BotShowStepsButton({ message }: { message: object }) {
  const gt = useGT();
  const steps = useBotSteps(botStepsTarget(message));
  if (!steps) return null;
  const label = steps.shown ? gt`Hide tool calls` : gt`Show tool calls`;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          aria-label={label}
          aria-pressed={steps.shown}
          data-matter-bot-steps-toggle=""
          data-matter-status-follow=""
          onClick={(event) => steps.toggle(event.currentTarget)}
        />
      }
      label={label}
    >
      <WrenchIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

/** Quiet steps toggle inside the live typing row, shown only on hover or when expanded. */
export function BotTypingStepsToggle({ row }: { row: object }) {
  const gt = useGT();
  const steps = useBotSteps(botStepsTarget(row));
  if (!steps) return null;
  const label = steps.shown ? gt`Hide tool calls` : gt`Show tool calls`;
  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          className="mbc-typing-steps"
          aria-label={label}
          aria-expanded={steps.shown}
          data-matter-bot-steps-toggle=""
          data-matter-status-follow=""
          onClick={(event) => steps.toggle(event.currentTarget)}
        />
      }
      label={label}
    >
      <WrenchIcon className="size-3" aria-hidden="true" />
    </SharedTooltipTrigger>
  );
}

/**
 * The context menu of a bot row whose turn has hidden steps: "Show tool calls" or "Hide tool
 * calls". Nothing outside a bot chat, and a right-click on selected text keeps the browser's menu.
 */
export function useBotStepsRowMenu(row: object) {
  const gt = useGT();
  const steps = useBotSteps(botStepsTarget(row));
  if (!steps) return undefined;
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) return;
    const anchor = event.currentTarget;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    const label = steps.shown ? gt`Hide tool calls` : gt`Show tool calls`;
    void api.contextMenu
      .show(
        [{ id: "steps", label }] as const,
        { x: event.clientX, y: event.clientY },
        contextMenuSourceOf(event),
      )
      .then(
        (clicked) => {
          if (clicked === "steps") steps.toggle(anchor);
        },
        () => undefined,
      );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.defaultPrevented) openContextMenuFromKeyboard(event);
  };
  return { onContextMenu, onKeyDown };
}
