import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { use } from "react";

import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../../../../state/session";
import { useMachineAway } from "../../machines/useMachineAway";
import { useChatTranscript } from "../ChatTranscriptContext";
import { CrampedChatContext } from "../crampedChat";

/** Whether this device may answer for the chat's machine; "connecting" until the host says. */
export type OperateAccess = "granted" | "denied" | "connecting" | "read-only";

export function useOperateAccess(environmentId: EnvironmentId): OperateAccess {
  const granted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationOperateScope);
  const { canAnswer } = useChatTranscript();
  if (granted && !canAnswer) return "read-only";
  return granted ? "granted" : denied ? "denied" : "connecting";
}

/** The card's machine can't be reached; null while it can. */
export type CardAway = { readonly words: string | null } | null;

/**
 * Whether an answer can't reach the card's machine now. The notice over the composer says why,
 * except on a page the card fills or for a subagent's machine: there the card says it (`words`).
 */
export function useCardAway(environmentId: EnvironmentId): CardAway {
  const away = useMachineAway(environmentId);
  const cramped = use(CrampedChatContext);
  const chat = useChatTranscript();
  return away && { words: cramped || environmentId !== chat.environmentId ? away.title : null };
}
