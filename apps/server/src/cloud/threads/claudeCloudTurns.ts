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

const wordsOf = (text: string): Array<string> => [
  ...(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []),
];

/** Whether two prompts are one: most words of the longer are shared. */
const saysTheSame = (left: string, right: string): boolean => {
  const rest = wordsOf(right);
  const length = Math.max(wordsOf(left).length, rest.length);
  let shared = 0;
  for (const word of wordsOf(left)) {
    const at = rest.indexOf(word);
    if (at === -1) continue;
    rest.splice(at, 1);
    shared += 1;
  }
  return length === 0 ? left === right : shared / length >= 0.8;
};

/** Enough of a prompt to know it by, should the CLI have changed some of its text. */
const opening = (text: string): string => text.slice(0, 2_000);

interface UnreadPrompt {
  readonly offered: string;
  logged: boolean;
  /** Set for a prompt the CLI sent, whose uuid only the log tells. */
  readonly text?: string;
  remote?: string;
  /** Its turn was stopped before the session started it, so the turn still to come isn't shown. */
  stopped?: boolean;
}

/**
 * A session names the prompt a turn answers by the uuid the CLI gave it, and not at all when it was
 * posted. Those a turn doesn't name are read from the log's order, and all are named as the thread
 * knows them. It also hides the cloud CLI's WrapUp step, and a closing message said again word for
 * word after it.
 */
export const makeClaudeCloudTurns = (left?: ClaudeCloudThreadBinding["turn"]) => {
  /** Posted prompts the log hasn't shown being read, oldest first, by the uuid the thread knows. */
  const unread = new Map<string, UnreadPrompt>(
    left?.unread.map(({ uuid, ...prompt }) => [uuid, prompt]),
  );
  let answering: ReadonlyArray<string> = left?.answering ?? [];
  let sawToolResult = false;
  const wrapUps = new Set<string>();
  const handbacks = new Set<unknown>();
  let lastText: string | null = null;
  let wrappedUp = false;
  /** The turn's newest reply so far, and whether it was read before this was reopened. */
  let reply = left?.reply ?? null;
  let readBefore = reply !== null;

  const promptOf = (event: ClaudeCloudEvent, uuid: string): UnreadPrompt | undefined => {
    const posted = unread.get(uuid);
    const text = sentText(event);
    if (posted !== undefined || text === null) return posted;
    const sent = [...unread.values()].filter(
      (prompt) => prompt.text !== undefined && (!prompt.logged || prompt.remote === uuid),
    );
    return (
      sent.find((prompt) => prompt.remote === uuid) ??
      sent.find((prompt) => prompt.text === text) ??
      sent.find((prompt) => saysTheSame(opening(prompt.text!), opening(text)))
    );
  };

  const live = () => [...unread].filter(([, prompt]) => prompt.stopped !== true);

  /** A turn that names prompts took just those the CLI sent; posted ones it never names. */
  const takeLogged = (names: ReadonlyArray<string> = []) => {
    const taken = live().filter(
      ([, prompt]) =>
        prompt.logged &&
        (names.length === 0 || prompt.remote === undefined || names.includes(prompt.remote)),
    );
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
    const repeated = wrappedUp && said.trim() === lastText?.trim();
    lastText = said;
    return repeated;
  };

  return {
    /** `offered` is the prompt the thread knows it by. */
    posted: (uuid: string, offered = uuid) => {
      unread.set(uuid, { offered, logged: false });
    },
    sent: (offered: string, text: string) => {
      unread.set(offered, { offered, logged: false, text: text.trim() });
    },
    /** Sent, and not in the session's log so far. */
    unseen: (uuid: string) => unread.get(uuid)?.logged === false,
    withdrawn: (uuid: string) => {
      unread.delete(uuid);
    },
    /** Whether the thread itself sent this prompt, whichever uuid the session gave it. */
    knows: (event: ClaudeCloudEvent) =>
      typeof event.uuid === "string" && promptOf(event, event.uuid) !== undefined,
    waiting: () => live().map(([, prompt]) => prompt.offered),
    abandon: () => {
      const abandoned = live().map(([, prompt]) => prompt.offered);
      unread.clear();
      return abandoned;
    },
    /** The turn under way was stopped before it ended here, with every prompt sent so far. */
    stop: () => {
      for (const prompt of unread.values()) prompt.stopped = true;
      answering = [];
    },
    /**
     * Whether this event of a stopped session belongs to what the thread sent after the Stop. The
     * session may have the stopped turn still to start, so a later prompt alone doesn't tell.
     */
    resumes: (event: ClaudeCloudEvent): boolean => {
      const names = echoedUuids(event);
      if (names.length > 0) {
        // One typed on claude.ai is kept under the session's own uuid.
        return live().some(([uuid, { remote }]) => names.includes(remote ?? uuid));
      }
      if (event.type !== "system" || event.subtype !== "init") return false;
      const unnamed = [...unread].filter(
        ([, prompt]) => prompt.logged && prompt.stopped === true && prompt.text === undefined,
      );
      for (const [uuid] of unnamed) unread.delete(uuid);
      return unnamed.length === 0 && live().some(([, prompt]) => prompt.logged);
    },
    /** The stopped turn is over. */
    stopped: () => {
      for (const [uuid, prompt] of unread) if (prompt.stopped === true) unread.delete(uuid);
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
      for (const [uuid, prompt] of live()) unread.set(uuid, { ...prompt, offered });
      if (unread.size === 0 || answering.length > 0) answering = [offered];
    },
    state: () => ({
      answering,
      unread: [...unread].map(([uuid, prompt]) => ({ uuid, ...prompt })),
      reply,
    }),
    /** The event of a reply read before this was reopened, if the turn has said nothing since. */
    replyBefore: () => (readBefore ? reply : null),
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
        if (prompt.text !== undefined) prompt.remote = event.uuid as string;
        sawToolResult = false;
        return null;
      }
      const root = event.parent_tool_use_id == null;
      const hidden = root && isWrapUp(event);
      if (event.type === "system" && event.subtype === "init") {
        answering = [];
        lastText = null;
        wrappedUp = false;
        reply = null;
        readBefore = false;
        const taken = takeLogged(echoedUuids(event));
        return message === null ? null : echoing(message, taken);
      }
      if (event.type === "result") {
        const echoed = message === null ? answering : [...echoedUuids(message), ...answering];
        answering = [];
        reply = null;
        readBefore = false;
        return message === null ? null : echoing(message, echoed);
      }
      if (!root) {
        // The report itself shows as the subagent's last message.
        for (const block of blocksOf(event)) {
          if (block.name === "SubagentHandback") handbacks.add(block.id);
          else if (handbacks.has(block.tool_use_id)) return null;
        }
      }
      if (!root || message === null) return message;
      if (event.type === "assistant" && blocksOf(event).some(({ type }) => type === "text")) {
        reply = typeof event.uuid === "string" ? event.uuid : null;
        readBefore = false;
      }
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
