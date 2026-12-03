import type { EnvironmentId, OrchestrationV2ProjectedTurnItem, ThreadId } from "@t3tools/contracts";
import type { ComponentType } from "react";

export interface MatterChatCardProps {
  readonly itemId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly entry: OrchestrationV2ProjectedTurnItem;
}

/**
 * Cards the chat draws for a turn item, keyed by its `type` (questions, plans, approvals, and the
 * work-log steps inside a "Worked for" group). Package C fills this; the transcript draws a
 * registered card in place of the plain row.
 */
export type MatterChatCard = ComponentType<MatterChatCardProps>;

export const MATTER_CHAT_CARDS: Readonly<Partial<Record<string, MatterChatCard>>> = {};

/** Drawn once after the last message (AI status row, child-thread approvals). Package C fills it. */
export function MatterChatFooterCards(_props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  return null;
}
