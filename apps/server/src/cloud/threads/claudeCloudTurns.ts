import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import type { ClaudeCloudEvent, ClaudeCloudThreadBinding } from "./claudeCloudThreadBackend.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const blocksOf = (event: ClaudeCloudEvent): ReadonlyArray<Record<string, unknown>> => {
  const content = isRecord(event.message) ? event.message.content : undefined;
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

const echoedUuids = (message: object): ReadonlyArray<string> => {
  const uuids: unknown = Reflect.get(message, "user_message_uuids");
  if (Array.isArray(uuids)) return uuids.filter((uuid) => typeof uuid === "string");
  const uuid: unknown = Reflect.get(message, "user_message_uuid");
  return typeof uuid === "string" ? [uuid] : [];
};

const echoing = (message: SDKMessage, uuids: ReadonlyArray<string>): SDKMessage =>
  uuids.length === 0
    ? message
    : ({
        ...message,
        user_message_uuids: [...new Set([...echoedUuids(message), ...uuids])],
        ...(message.type === "result" ? { origin: { kind: "human" } } : {}),
      } as unknown as SDKMessage);

const sentText = (event: ClaudeCloudEvent): string | null => {
  const content = isRecord(event.message) ? event.message.content : undefined;
  return event.type === "user" && typeof content === "string" && event.client_platform != null
    ? content.trim()
    : null;
};

/** The thread's own tool calls that wait for a result, each as the message that made the call. */
export const makeOpenToolCalls = (left: ReadonlyArray<ClaudeCloudEvent> = []) => {
  const calls = new Map<string, ClaudeCloudEvent>();
  const follow = (event: ClaudeCloudEvent) => {
    if (event.type === "result") calls.clear();
    if (event.parent_tool_use_id != null) return;
    for (const block of blocksOf(event)) {
      if (block.type === "tool_result") calls.delete(String(block.tool_use_id));
      else if (block.type === "tool_use" && block.name !== "WrapUp")
        calls.set(String(block.id), {
          ...event,
          message: { ...(event.message as object), content: [block] },
        });
    }
  };
  for (const event of left) follow(event);
  return { follow, events: () => [...calls.values()] };
};

interface UnreadPrompt {
  readonly offered: string;
  logged: boolean;
  /** Set for a prompt the CLI sent, whose uuid only the log tells. */
  readonly text?: string;
}

/**
 * A session names the prompt a turn answers by the uuid the CLI gave it, and not at all when it was
 * posted. This reads from the log's order which prompts a turn took, and names them as the thread
 * knows them. It also hides the cloud CLI's WrapUp step, after which
 * the model says its closing message a second time.
 */
export const makeClaudeCloudTurns = (left?: ClaudeCloudThreadBinding["turn"]) => {
  /** Posted prompts the log hasn't shown being read, oldest first, by the uuid the thread knows. */
  const unread = new Map<string, UnreadPrompt>(
    left?.unread.map(({ uuid, ...prompt }) => [uuid, prompt]),
  );
  let answering: ReadonlyArray<string> = left?.answering ?? [];
  let sawToolResult = false;
  const wrapUps = new Set<string>();
  let lastText: string | null = null;
  let wrappedUp = false;

  const promptOf = (event: ClaudeCloudEvent, uuid: string): UnreadPrompt | undefined => {
    const posted = unread.get(uuid);
    const text = sentText(event);
    if (posted !== undefined || text === null) return posted;
    const sent = [...unread.values()].filter(
      (prompt) => !prompt.logged && prompt.text !== undefined,
    );
    return (
      sent.find((prompt) => prompt.text === text) ??
      (String(event.client_platform).startsWith("claude_code") ? sent[0] : undefined)
    );
  };

  const takeLogged = () => {
    const taken = [...unread].filter(([, prompt]) => prompt.logged);
    for (const [uuid] of taken) unread.delete(uuid);
    const offered = taken.map(([, prompt]) => prompt.offered);
    answering = [...answering, ...offered];
    return offered;
  };

  const isWrapUp = (event: ClaudeCloudEvent): boolean => {
    const blocks = blocksOf(event);
    if (event.type === "user") {
      return (
        blocks.length > 0 &&
        blocks.every(
          (block) => typeof block.tool_use_id === "string" && wrapUps.has(block.tool_use_id),
        )
      );
    }
    if (event.type !== "assistant") return false;
    const calls = blocks.filter((block) => block.type === "tool_use" && block.name === "WrapUp");
    for (const call of calls) if (typeof call.id === "string") wrapUps.add(call.id);
    if (calls.length > 0) {
      wrappedUp = true;
      return calls.length === blocks.length;
    }
    const said = blocks.every((block) => block.type === "text")
      ? blocks.map((block) => block.text).join("")
      : null;
    if (said === null || said.length === 0) return false;
    const repeated = wrappedUp && said === lastText;
    lastText = said;
    return repeated;
  };

  return {
    /** `offered` is the prompt the thread sent; files a launch couldn't carry follow under it. */
    posted: (uuid: string, offered = uuid) => {
      unread.set(uuid, { offered, logged: false });
    },
    sent: (offered: string, text: string) => {
      unread.set(offered, { offered, logged: false, text: text.trim() });
    },
    withdrawn: (uuid: string) => {
      unread.delete(uuid);
    },
    /** Whether the thread itself sent this prompt, whichever uuid the session gave it. */
    knows: (event: ClaudeCloudEvent) =>
      typeof event.uuid === "string" && promptOf(event, event.uuid) !== undefined,
    waiting: () => [...unread.values()].map((prompt) => prompt.offered),
    abandon: () => {
      const abandoned = [...unread.values()].map((prompt) => prompt.offered);
      unread.clear();
      return abandoned;
    },
    /** The prompts a turn that ends without a result was on, read but unanswered ones included. */
    cutOff: () => {
      takeLogged();
      const cut = [...answering];
      answering = [];
      return cut;
    },
    /** Whatever the session is still answering now answers this prompt instead. */
    adopt: (offered: string) => {
      for (const [uuid, prompt] of unread) unread.set(uuid, { ...prompt, offered });
      if (unread.size === 0 || answering.length > 0) answering = [offered];
    },
    state: () => ({
      answering,
      unread: [...unread].map(([uuid, prompt]) => ({ uuid, ...prompt })),
    }),
    /** The message as the thread's adapter should see it, or null when it shouldn't. */
    read: (
      event: ClaudeCloudEvent,
      message: SDKMessage | null,
      isLaunchPrompt = false,
    ): SDKMessage | null => {
      const prompt =
        typeof event.uuid === "string" && !isLaunchPrompt ? promptOf(event, event.uuid) : undefined;
      if (prompt !== undefined) {
        prompt.logged = true;
        sawToolResult = false;
        return null;
      }
      const root = event.parent_tool_use_id == null;
      const hidden = root && isWrapUp(event);
      if (event.type === "system" && event.subtype === "init") {
        answering = [];
        lastText = null;
        wrappedUp = false;
        const taken = takeLogged();
        return message === null ? null : echoing(message, taken);
      }
      if (event.type === "result") {
        const echoed = message === null ? answering : [...echoedUuids(message), ...answering];
        answering = [];
        // The launch prompt's files come as their own turn, which answers the same message.
        if ([...unread.values()].some((waiting) => echoed.includes(waiting.offered))) return null;
        return message === null ? null : echoing(message, echoed);
      }
      if (!root || message === null) return message;
      if (event.type === "user" && blocksOf(event).some((block) => block.type === "tool_result")) {
        sawToolResult = true;
      } else if (event.type === "assistant" && sawToolResult) {
        // The CLI reads a steer with the tool results it hands back to the model.
        sawToolResult = false;
        const taken = takeLogged();
        if (!hidden) return echoing(message, taken);
      }
      return hidden ? null : message;
    },
  };
};
