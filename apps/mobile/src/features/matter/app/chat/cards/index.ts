import type { EnvironmentId, OrchestrationV2ProjectedTurnItem, ThreadId } from "@t3tools/contracts";
import type { ComponentType } from "react";

import { ApprovalCard } from "./ApprovalCard";
import { BotCardReceiptRow, DynamicToolCard } from "./bot/BotCardRows";
import { PlanCard } from "./PlanCard";
import { QuestionCard } from "./QuestionCard";
import { ReminderCard } from "./ReminderCard";
import { SecretCard } from "./SecretCard";
import { SubagentRow } from "./SubagentRow";
import { TodoCard } from "./TodoCard";
import { WorkStepRow } from "./WorkStepRow";

export { MatterChatFooterCards } from "./FooterCards";

export interface MatterChatCardProps {
  readonly itemId: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly entry: OrchestrationV2ProjectedTurnItem;
}

/**
 * Cards the chat draws for a turn item, keyed by its `type` (questions, secrets, plans, approvals, and the
 * work-log steps inside a "Worked for" group). The transcript draws a registered card in place
 * of the plain row.
 */
export type MatterChatCard = ComponentType<MatterChatCardProps>;

export const MATTER_CHAT_CARDS: Readonly<Partial<Record<string, MatterChatCard>>> = {
  approval_request: ApprovalCard,
  user_input_request: QuestionCard,
  secret_request: SecretCard,
  system_notice: ReminderCard,
  proposed_plan: PlanCard,
  todo_list: TodoCard,
  subagent: SubagentRow,
  reasoning: WorkStepRow,
  command_execution: WorkStepRow,
  file_change: WorkStepRow,
  file_search: WorkStepRow,
  web_search: WorkStepRow,
  // A bot's card tool draws its card; every other tool call stays a work-log step.
  dynamic_tool: DynamicToolCard,
};

/** A bot chat's receipt for an action on a card (a user message the row builder marks as a card). */
export const MATTER_BOT_CARD_RECEIPT: MatterChatCard = BotCardReceiptRow;
