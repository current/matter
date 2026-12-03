import type { ComponentType } from "react";

/**
 * Cards the chat draws for a turn item, keyed by its `type` (questions, plans, approvals).
 * Package C fills this; the transcript draws a registered card in place of the plain row.
 */
export type MatterChatCard = ComponentType<{ readonly itemId: string }>;

export const MATTER_CHAT_CARDS: Readonly<Partial<Record<string, MatterChatCard>>> = {};
