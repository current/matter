// Voice Mode turns said in a chat land in its timeline as ordinary user and assistant messages, as
// ChatGPT's in-chat voice does. The chat's own machine keeps them per thread; this keeps the ones a
// client shows: the live turns mirrored in and the saved ones it loaded. They never reach the
// thread's agent. The web app and the phone share it, each feeding it its own session.

import * as DateTime from "effect/DateTime";

export const VOICE_TRANSCRIPT_PATH = "/api/mattr/voice-assistant/thread-transcript";

/** The bubble that grows while you speak, for a client that gives it no id of its own. */
export const VOICE_LIVE_ID = "voice:live";

/** A turn as the chat's machine keeps it. */
export interface VoiceTranscriptMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: string;
  /** A reply you cut off, holding only what had been said. */
  readonly cut?: true;
  /** Words that reached nobody; kept on this device only, marked unsent. */
  readonly lost?: true;
}

/** A message as a chat draws it. */
export interface VoiceThreadMessage extends VoiceTranscriptMessage {
  /** Its row's key, which a message keeps from the bubble it grew in. */
  readonly rowId: string;
  /** Still being said. */
  readonly streaming: boolean;
}

export interface VoiceTranscriptTurn {
  /** The id its message is saved under. */
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly at: number;
  readonly cut?: true | undefined;
  readonly lost?: true | undefined;
}

/** What the session holds now. */
export interface VoiceTranscriptSession {
  /** The chat it runs in; turns said with none stay out of every timeline, even one opened later. */
  readonly threadId: string | null;
  readonly turns: ReadonlyArray<VoiceTranscriptTurn>;
  /** The last turn is a reply still being thought or spoken. */
  readonly replying: boolean;
  /** That reply is audible. */
  readonly speaking: boolean;
  /** You spoke over the newest reply. */
  readonly interrupted: boolean;
  /** Your words while you are still saying them. */
  readonly liveText: string;
  /** Voice Mode stopped on an error, so words still being heard were lost. */
  readonly failed: boolean;
}

const EMPTY: ReadonlyArray<VoiceThreadMessage> = [];

// A reply's text arrives well before it is spoken, so the bubble shows it at a speaking pace
// from when playback starts, as ChatGPT's does; a cut then ends where the voice stopped.
const REVEAL_CHARS_PER_MS = 0.016;
const REVEAL_LEAD_CHARS = 8;
const REVEAL_TICK_MS = 100;
/** How long a reply that stops playing keeps its shown length, for an interruption to land. */
const REVEAL_SETTLE_MS = 300;

/** The prefix of a reply played so far, ending on a whole word. */
function pacedLength(text: string, startedAt: number, now: number): number {
  const target = REVEAL_LEAD_CHARS + (now - startedAt) * REVEAL_CHARS_PER_MS;
  if (target >= text.length) return text.length;
  const space = text.lastIndexOf(" ", Math.floor(target));
  return space > 0 ? space : 0;
}

/** A cut reply or lost words end where they stopped, with a note saying so. */
export function voiceCutText(text: string, note: string): string {
  const words = text.trim();
  const shown = /[.!?]$/u.test(words) ? words : `${words.replace(/[\s,;:…]+$/u, "")}…`;
  return `${shown}\n\n*${note}*`;
}

export interface VoiceTranscriptOptions {
  /** Milliseconds on a clock that only runs forward. */
  readonly now: () => number;
  /** A live turn's message came or changed. */
  readonly onMessage?: (threadId: string, message: VoiceTranscriptMessage) => void;
  /**
   * Your words keep one row from the first heard to the message they become, so the row neither
   * leaves nor comes in again. Without it the live bubble is `VOICE_LIVE_ID`.
   */
  readonly keepsLiveRow?: boolean;
}

export type VoiceTranscriptStore = ReturnType<typeof createVoiceTranscriptStore>;

export function createVoiceTranscriptStore(options: VoiceTranscriptOptions) {
  const byThread = new Map<string, ReadonlyArray<VoiceTranscriptMessage>>();
  const viewByThread = new Map<string, ReadonlyArray<VoiceThreadMessage>>();
  const listeners = new Set<() => void>();
  /** Which thread each turn was said in, fixed when it first appears. */
  const turnThread = new Map<string, string>();
  const rowIds = new Map<string, string>();
  /** Replies the user cut off, and how much of each had been shown when they did. */
  const cutAt = new Map<string, number>();
  const spokenFrom = new Map<string, number>();
  const shownChars = new Map<string, number>();
  const settlingUntil = new Map<string, number>();
  let session: VoiceTranscriptSession | null = null;
  let streaming: VoiceTranscriptTurn | null = null;
  let wasInterrupted = false;
  let revealTimer: ReturnType<typeof setInterval> | null = null;
  let live: {
    readonly threadId: string;
    readonly rowId: string;
    readonly text: string;
    readonly at: string;
  } | null = null;
  let liveCount = 0;

  function replyText(turn: VoiceTranscriptTurn, now: number): string {
    const { id, text } = turn;
    const cut = cutAt.get(id);
    if (cut !== undefined) return text.slice(0, cut);
    if (id === streaming?.id) {
      const startedAt = spokenFrom.get(id);
      // Not spoken yet: the bubble waits for the voice.
      if (startedAt === undefined) return "";
      const length = pacedLength(text, startedAt, now);
      shownChars.set(id, length);
      return text.slice(0, length);
    }
    const settle = settlingUntil.get(id);
    if (settle !== undefined && now < settle) return text.slice(0, shownChars.get(id) ?? 0);
    return text;
  }

  function syncRevealTimer(needed: boolean) {
    if (needed && revealTimer === null) {
      // oxlint-disable-next-line effecttsgo/global-timers -- a UI store, outside an Effect runtime.
      revealTimer = setInterval(refresh, REVEAL_TICK_MS);
    } else if (!needed && revealTimer !== null) {
      clearInterval(revealTimer);
      revealTimer = null;
    }
  }

  function put(threadId: string, message: VoiceTranscriptMessage): boolean {
    const previous = byThread.get(threadId) ?? [];
    const index = previous.findIndex((item) => item.id === message.id);
    const before = previous[index];
    if (
      before !== undefined &&
      before.text === message.text &&
      before.cut === message.cut &&
      before.lost === message.lost
    )
      return false;
    byThread.set(
      threadId,
      before === undefined
        ? [...previous, message].sort((left, right) => left.at.localeCompare(right.at))
        : previous.map((item, position) => (position === index ? message : item)),
    );
    viewByThread.delete(threadId);
    return true;
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  function putTurn(turn: VoiceTranscriptTurn, text: string): boolean {
    if (!text.trim()) return false;
    let threadId = turnThread.get(turn.id);
    if (threadId === undefined) {
      threadId = session?.threadId ?? "";
      turnThread.set(turn.id, threadId);
    }
    if (threadId === "") return false;
    const message: VoiceTranscriptMessage = {
      id: turn.id,
      role: turn.role,
      text,
      at: DateTime.formatIso(DateTime.makeUnsafe(turn.at)),
      ...(cutAt.has(turn.id) ? { cut: true as const } : {}),
      ...(turn.lost ? { lost: true as const } : {}),
    };
    if (!put(threadId, message)) return false;
    options.onMessage?.(threadId, message);
    return true;
  }

  function syncLive(current: VoiceTranscriptSession): boolean {
    const text = current.liveText.trim();
    const { threadId } = current;
    const before = live;
    const same = before !== null && before.threadId === threadId;
    if (text && threadId !== null) {
      if (same && before.text === text) return false;
      live = {
        threadId,
        text,
        at: same ? before.at : DateTime.formatIso(DateTime.nowUnsafe()),
        rowId: same
          ? before.rowId
          : options.keepsLiveRow
            ? `${VOICE_LIVE_ID}:${(liveCount += 1)}`
            : VOICE_LIVE_ID,
      };
      viewByThread.delete(threadId);
    } else {
      if (before === null) return false;
      live = null;
    }
    if (before === null) return true;
    viewByThread.delete(before.threadId);
    if (live !== null) return true;
    if (options.keepsLiveRow) {
      const said = current.turns.findLast((turn) => turn.role === "user");
      if (said && !turnThread.has(said.id)) rowIds.set(said.id, before.rowId);
    }
    // Voice failing mid-sentence keeps what was heard, so the words don't vanish unexplained.
    if (current.failed) {
      const id = `voice:lost:${before.at}`;
      if (options.keepsLiveRow) rowIds.set(id, before.rowId);
      put(before.threadId, { id, role: "user", text: before.text, at: before.at, lost: true });
    }
    return true;
  }

  function refresh() {
    if (session === null) return;
    const current = session;
    const now = options.now();
    const last = current.turns.at(-1);
    const next = last?.role === "assistant" && current.replying ? last : null;
    let changed = next?.id !== streaming?.id;
    const ended = changed ? streaming : null;
    if (ended && spokenFrom.has(ended.id) && current.turns.some((turn) => turn.id === ended.id)) {
      settlingUntil.set(ended.id, now + REVEAL_SETTLE_MS);
      // oxlint-disable-next-line effecttsgo/global-timers -- a UI store, outside an Effect runtime.
      setTimeout(refresh, REVEAL_SETTLE_MS + 10);
    }
    streaming = next;
    // Voice Mode ended on it, so no turn is left to bring the rest.
    if (ended && !current.turns.some((turn) => turn.id === ended.id) && !cutAt.has(ended.id))
      changed = putTurn(ended, ended.text) || changed;
    if (next !== null && !spokenFrom.has(next.id) && current.speaking) spokenFrom.set(next.id, now);
    const cut = (id: string) => {
      if (!cutAt.has(id)) cutAt.set(id, spokenFrom.has(id) ? (shownChars.get(id) ?? 0) : 0);
    };
    if (current.interrupted && !wasInterrupted) {
      const reply = current.turns.findLast((turn) => turn.role === "assistant");
      if (reply) cut(reply.id);
    }
    wasInterrupted = current.interrupted;
    changed = syncLive(current) || changed;
    let revealing = false;
    for (const turn of current.turns) {
      if (turn.cut) cut(turn.id);
      const text = turn.role === "assistant" ? replyText(turn, now) : turn.text;
      if (turn.role === "assistant" && text.length < turn.text.length && !cutAt.has(turn.id))
        revealing = true;
      changed = putTurn(turn, text) || changed;
    }
    syncRevealTimer(revealing && streaming !== null);
    if (changed) {
      viewByThread.clear();
      notify();
    }
  }

  return {
    /** The session changed. */
    update(next: VoiceTranscriptSession) {
      session = next;
      refresh();
    },
    /** Adds a chat's saved messages; the ones already here are newer. */
    add(threadId: string, messages: ReadonlyArray<VoiceTranscriptMessage>) {
      const known = new Set(byThread.get(threadId)?.map((message) => message.id));
      let changed = false;
      for (const message of messages) {
        if (!known.has(message.id)) changed = put(threadId, message) || changed;
      }
      if (changed) notify();
    },
    /** The message as it stands now, to save it whole after its last change. */
    message(threadId: string, id: string): VoiceTranscriptMessage | undefined {
      return byThread.get(threadId)?.find((message) => message.id === id);
    },
    /** A chat's voice messages in order; the same array until one of them changes. */
    messages(threadId: string): ReadonlyArray<VoiceThreadMessage> {
      const cached = viewByThread.get(threadId);
      if (cached) return cached;
      const said = (byThread.get(threadId) ?? []).map((message): VoiceThreadMessage => ({
        ...message,
        rowId: rowIds.get(message.id) ?? message.id,
        streaming: message.id === streaming?.id,
      }));
      if (live?.threadId === threadId)
        said.push({
          id: live.rowId,
          rowId: live.rowId,
          role: "user",
          text: live.text,
          at: live.at,
          streaming: false,
        });
      const view = said.length === 0 ? EMPTY : said;
      viewByThread.set(threadId, view);
      return view;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
