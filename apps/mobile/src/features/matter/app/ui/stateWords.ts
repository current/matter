import type { MatterTimelineNeedsKind } from "@t3tools/client-runtime/matter/timeline-feed";
import { msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { MatterState } from "./MStateMark";

/** What a chat waits on you for, in the Mac Timeline's words (`needsLabel`). */
const NEEDS_WORD: Record<MatterTimelineNeedsKind, string | Msg> = {
  approval: msg({ context: "a thread is waiting for the user to approve an action" })`Approval`,
  input: msg({ context: "a thread is waiting for the user to answer a question" })`Question`,
  blocked: msg({
    context: "a thread's agent stopped on something it was not allowed to do",
  })`Blocked`,
  limited: msg({ context: "a thread stopped at its provider's usage limit" })`Usage limit`,
  subagent: msg({ context: "one of a thread's subagents is waiting for the user" })`Subagent`,
  request: msg({ context: "a guest of a thread is waiting for its owner" })`Guest`,
  decision: msg({ context: "an Orchestrate thread's lead waits on the user's decision" })`Decision`,
};

const STATE_WORD: Record<MatterState, string | Msg> = {
  needs: msg({ context: "chat state" })`Needs you`,
  failed: msg({ context: "thread status" })`Failed`,
  running: msg({ context: "a thread's agent is running now" })`Working`,
  background: msg({
    context: "a thread's agent resumes by itself once its background work ends",
  })`Waiting`,
  quiet: msg({ context: "thread status, the agent has sent nothing" })`No activity`,
  unread: msg({ context: "thread status" })`Unread`,
};

/**
 * The one list of state words, for a row's line two, a pill or VoiceOver. A chat that needs you
 * names what it waits on when that is known.
 */
export function matterStateWord(
  state: MatterState,
  resolve: MessageResolver,
  needsKind: MatterTimelineNeedsKind | null = null,
): string {
  return resolve(
    state === "needs" && needsKind !== null ? NEEDS_WORD[needsKind] : STATE_WORD[state],
  );
}
