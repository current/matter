import { EventId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ClaudeCloudPermissionMode,
  ClaudeCloudRemoteSession,
  TrackedClaudeCloudSession,
} from "@t3tools/contracts/matterClaudeCloud";
import { CLAUDE_CLOUD_DRIVER_KIND } from "@t3tools/contracts/matterClaudeCloudInstances";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import * as NodeCrypto from "node:crypto"; // oxlint-disable-line effecttsgo/node-builtin-import -- the id must be the same after every restart, which Effect's random ids are not

import { mapClaudeCloudEvents } from "../claudeCloudTranscript.ts";
import { eventUuid, typedPromptText, withHandedBackReport } from "./claudeCloudEvents.ts";
import type { ClaudeCloudEvent } from "./claudeCloudThreadBackend.ts";

/** A thread's native id has to be a UUID, and the same one each time its session is opened. */
export const claudeCloudNativeThreadId = (sessionId: string): string => {
  const hex = NodeCrypto.createHash("sha256").update(`claude-cloud:${sessionId}`).digest("hex");
  const variant = "89ab"[Number.parseInt(hex[16]!, 16) % 4]!;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
};

export const claudeCloudSessionIsLive = (session: ClaudeCloudRemoteSession): boolean =>
  session.state === "running" || session.state === "needs_input";

/**
 * Splits a session's log into finished history and the turn it is in. The live turn starts at the
 * first message after the last result, which the thread then takes up as its own.
 */
export const splitClaudeCloudHistory = (
  events: ReadonlyArray<ClaudeCloudEvent>,
  live: boolean,
): {
  readonly history: ReadonlyArray<ClaudeCloudEvent>;
  readonly prompt: { readonly uuid: string; readonly text: string } | null;
} => {
  if (!live) return { history: events, prompt: null };
  const typed = (event: ClaudeCloudEvent) =>
    eventUuid(event) !== null && typedPromptText(event) !== null;
  const ended = events.findLastIndex((event) => event.type === "result");
  const next = events.findIndex((event, index) => index > ended && typed(event));
  // A turn woken by background work has no message of its own, so the one before it is read again.
  const index = next === -1 ? events.findLastIndex(typed) : next;
  if (index === -1) return { history: events, prompt: null };
  const event = events[index]!;
  return {
    history: events.slice(0, index),
    prompt: { uuid: eventUuid(event)!, text: typedPromptText(event)! },
  };
};

const UNFINISHED: ReadonlySet<OrchestrationV2TurnItem["status"]> = new Set([
  "idle",
  "pending",
  "running",
  "waiting",
]);

/** The run-less events that put a session's finished history into its thread. */
export const claudeCloudHistoryEvents = (input: {
  readonly sessionId: string;
  readonly threadId: ThreadId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly events: ReadonlyArray<ClaudeCloudEvent>;
}): ReadonlyArray<OrchestrationV2DomainEvent> =>
  mapClaudeCloudEvents({
    sessionId: input.sessionId,
    events: input.events.map(withHandedBackReport),
  }).flatMap((mapped, index) => {
    const at = mapped.updatedAt;
    const item = {
      ...mapped,
      threadId: input.threadId,
      runId: null,
      ordinal: index + 1,
      ...(UNFINISHED.has(mapped.status) ? { status: "interrupted", completedAt: at } : {}),
      ...("driver" in mapped
        ? { driver: CLAUDE_CLOUD_DRIVER_KIND, providerInstanceId: input.providerInstanceId }
        : {}),
    } as OrchestrationV2TurnItem;
    const event: OrchestrationV2DomainEvent = {
      id: EventId.make(`claude-cloud-import:${item.id}`),
      type: "turn-item.updated",
      threadId: input.threadId,
      occurredAt: at,
      payload: item,
    };
    if (item.type !== "user_message" && item.type !== "assistant_message") return [event];
    const user = item.type === "user_message";
    return [
      {
        id: EventId.make(`claude-cloud-import:message:${item.id}`),
        type: "message.updated",
        threadId: input.threadId,
        occurredAt: at,
        payload: {
          createdBy: user ? "user" : "agent",
          creationSource: "server",
          id: item.messageId,
          threadId: input.threadId,
          runId: null,
          nodeId: null,
          role: user ? "user" : "assistant",
          text: item.text,
          attachments: [],
          streaming: false,
          createdAt: at,
          updatedAt: at,
        },
      },
      event,
    ];
  });

/** Matter's word for the session's permissions. Unknown reads as Auto, which changes nothing. */
export const claudeCloudRuntimeMode = (
  mode: ClaudeCloudPermissionMode | null | undefined,
  fullAccess: boolean,
): RuntimeMode => {
  if (fullAccess) return "full-access";
  switch (mode) {
    case "default":
    case "plan":
      return "approval-required";
    case "acceptEdits":
      return "auto-accept-edits";
    default:
      return "auto";
  }
};

const REPORTED: ReadonlySet<TrackedClaudeCloudSession["reportedState"]> = new Set([
  "idle",
  "failed",
  "archived",
]);
const RUN_WINDOW_MS = 3 * 24 * 60 * 60_000;

/** Sessions an older Matter launched and had not yet seen end. */
export const unreportedRuns = (
  sessions: ReadonlyArray<TrackedClaudeCloudSession>,
  now: number,
): ReadonlyArray<TrackedClaudeCloudSession> =>
  sessions.filter(
    (session) =>
      session.teleportedThreadId === null &&
      !REPORTED.has(session.reportedState) &&
      now - Date.parse(session.lastMessageAt ?? session.createdAt) < RUN_WINDOW_MS,
  );

export const finalReplyText = (items: ReadonlyArray<OrchestrationV2TurnItem>): string | null =>
  items
    .flatMap((item) =>
      item.type === "assistant_message" && item.parentItemId === null && item.text.trim() !== ""
        ? [item.text.trim()]
        : [],
    )
    .at(-1) ?? null;
