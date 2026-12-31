import type {
  OrchestrationV2Run,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderAdapterEvent } from "@t3tools/provider-core/server/ProviderAdapter";
import { matterCardFromToolItem } from "@t3tools/shared/matterBotCardOutput";
import {
  runAllowsSilentEmpty,
  runPromotesMidTurnNarration,
  isPlaceholderReply,
  stripNoResponseReply,
} from "./silentReply.ts";

type MessageEvent = Extract<ProviderAdapterEvent, { type: "message.updated" }>;
type ItemEvent = Extract<ProviderAdapterEvent, { type: "turn_item.updated" }>;
type Answer = Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>;

// Providers publish the same answer as a conversation message and a timeline item.
// Hold both until the terminal event, before streaming, persistence or idle flushes.
export function botReply(run: Pick<OrchestrationV2Run, "id" | "trigger" | "routineLabel">) {
  if (!run.trigger || !runAllowsSilentEmpty(run.trigger)) return;
  const holdNarration = !runPromotesMidTurnNarration(run.trigger);
  let message: MessageEvent | undefined;
  let item: (ItemEvent & { turnItem: Answer }) | undefined;
  const cards = new Set<OrchestrationV2TurnItem["id"]>();
  let visible = false;
  function hold(event: ProviderAdapterEvent) {
    if (
      event.type === "message.updated" &&
      event.message.role === "assistant" &&
      event.message.runId === run.id
    ) {
      if (event.message.id !== item?.turnItem.messageId) item = undefined;
      message = event;
      return true;
    }
    if (event.type !== "turn_item.updated" || event.turnItem.runId !== run.id) return false;
    const turnItem = event.turnItem;
    if (
      turnItem.type === "dynamic_tool" &&
      turnItem.status === "completed" &&
      matterCardFromToolItem(turnItem)
    )
      cards.add(turnItem.id);
    // Providers without message phases may finish after a tool without emitting a final answer.
    if (
      holdNarration &&
      (turnItem.type === "dynamic_tool" || turnItem.type === "command_execution") &&
      item?.turnItem.phase !== "final_answer" &&
      !item?.turnItem.attachments?.length &&
      !message?.message.attachments.length
    ) {
      item = undefined;
      message = undefined;
    }
    if (turnItem.type !== "assistant_message") return false;
    if (turnItem.messageId !== message?.message.id) message = undefined;
    item = { ...event, turnItem };
    return true;
  }
  function finish(): ProviderAdapterEvent[] {
    const answer = item?.turnItem;
    const prose = answer?.text ?? message?.message.text ?? "";
    const text =
      (holdNarration && (answer?.phase === "commentary" || answer?.phase === "partial_answer")) ||
      isPlaceholderReply(prose)
        ? ""
        : stripNoResponseReply(prose).assembled;
    const attachments = answer?.attachments?.length || message?.message.attachments.length;
    visible = !!text.trim() || !!attachments;
    if (!visible) return [];
    const events: ProviderAdapterEvent[] = [];
    if (message)
      events.push({ ...message, message: { ...message.message, text, streaming: false } });
    if (item && answer)
      events.push({
        ...item,
        turnItem: {
          ...answer,
          text,
          streaming: false,
          status: "completed",
          ...(run.routineLabel ? { routineLabel: run.routineLabel } : {}),
        },
      });
    return events;
  }
  return {
    hold,
    finish,
    report: () => ({
      marksUnread: visible || cards.size > 0,
      ...(cards.size ? { reportedCardIds: [...cards] } : {}),
    }),
  };
}
