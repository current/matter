import type { MatterVoiceChatRequest, MatterVoiceChatResult } from "@t3tools/contracts/matterVoice";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { VoiceRuntimeWorkspaceHooks } from "../../voiceAssistant/VoiceAssistantService.ts";
import type { makeThreadAction } from "./threadAction.ts";
import { voiceLaunchWords, voiceNamedDestination } from "./voiceChatWords.ts";
import { requestedVoiceDriver } from "./voiceDelegationGuard.ts";

/** "Start a new thread" alone. The next words would go to this chat, so it asks for both at once. */
export const VOICE_LAUNCH_NEEDS_TASK = "Say it in one go: start a thread to, then the task.";

/** What is said before a thread starts, while "stop" can still keep it from starting. */
export function voiceLaunchLine(label: string, task: string): string {
  // "to Add dark mode" reads wrong; a leading capital only stays on a name or acronym ("API").
  const clause = task.replace(/[.!?]+$/, "").replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
  return `Starting a ${label} thread to ${clause}. Say stop to cancel.`;
}

/**
 * Words said in a chat, from a client that listens by itself (the browser). They go to the chat's
 * agent as they were said, unless they ask for a new thread or name another chat or bot: the same
 * rules the native session follows.
 */
export const sendVoiceChatMessage = Effect.fn("VoiceAssistant.sendVoiceChatMessage")(function* (
  runtime: Pick<
    VoiceRuntimeWorkspaceHooks,
    "scopedAction" | "sendToNamed" | "delegationTarget" | "launchThread"
  >,
  environmentId: Effect.Effect<string>,
  input: MatterVoiceChatRequest,
  linked: Parameters<ReturnType<typeof makeThreadAction>>[1],
): Effect.fn.Return<MatterVoiceChatResult> {
  const { threadId, sessionId, turnId, actionId } = input;
  const text = input.text.trim();
  const launch = voiceLaunchWords(text);
  if (launch) {
    if (!launch.task) return { outcome: "said", spoken: VOICE_LAUNCH_NEEDS_TASK };
    const requestedDriver = requestedVoiceDriver(text);
    if (input.launch) {
      const started = yield* runtime.launchThread({
        ...launch,
        requestedDriver,
        activeThreadId: threadId,
      });
      return { outcome: started.ok ? "said" : "unsent", spoken: started.spoken };
    }
    const target = yield* runtime.delegationTarget(requestedDriver, threadId);
    return target.ok
      ? { outcome: "launch", spoken: voiceLaunchLine(target.label, launch.task) }
      : {
          outcome: "unsent",
          spoken: target.reason ?? "No agent account can take that right now.",
        };
  }
  const ids = { sessionId, turnId, actionId };
  const named = voiceNamedDestination(text);
  const elsewhere =
    named && runtime.sendToNamed
      ? yield* runtime.sendToNamed({ ...named, ...ids, activeThreadId: threadId }, linked)
      : null;
  if (elsewhere)
    return {
      outcome: elsewhere.sent === false ? "unsent" : "said",
      spoken: elsewhere.spoken,
    };
  if (!runtime.scopedAction)
    return { outcome: "unsent", spoken: "This chat can't take spoken messages here." };
  const result = yield* runtime.scopedAction({ botId: null, queue: false, source: "web" })(
    {
      ...ids,
      type: "global-action",
      operation: "send_to_thread",
      phase: "execute",
      target: { kind: "general" },
      deadlineMs: (yield* Clock.currentTimeMillis) + 5000,
      destination: {
        threadId,
        environmentId: yield* environmentId,
        displayName: "Selected chat",
      },
      text,
    },
    linked,
  );
  if (result.outcome === "failed") return { outcome: "unsent", spoken: result.summary };
  return result.outcome === "ok" && result.receipt?.messageId
    ? { outcome: "sent", messageId: result.receipt.messageId }
    : { outcome: "said", spoken: "I couldn't verify delivery. Check the chat." };
});
