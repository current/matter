import {
  GUEST_ROUTE_PREFIX,
  GUEST_SHARE_PARAM,
  ThreadGuestShareAccess,
} from "@t3tools/contracts/guestShare";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.Struct({
    message: Schema.String,
    reason: Schema.optional(Schema.String),
    link: Schema.optional(
      Schema.Struct({ access: ThreadGuestShareAccess, hidesEarlier: Schema.Boolean }),
    ),
  }),
);

/** The guest server's own words for a refusal, or null when something else answered. */
export async function readGuestError(response: Response) {
  return Option.getOrNull(decodeErrorBody(await response.json().catch(() => null)));
}

/**
 * Only the owner's server can say a link has ended. The tunnel in front of it answers with pages
 * of its own while the computer is away, some of them with the same status.
 */
export const isGuestLinkEnded = (reason: string | undefined) =>
  reason === "invalid" || reason === "inactive";

const REQUEST_TIMEOUT_MS = 10_000;
/** The server sends a beat every five seconds; two missed ones mean the line is dead. */
const SILENCE_MS = 12_000;
/** The first snapshot holds the beats back while it downloads, which a slow phone takes a while for. */
const OPENING_MS = 60_000;
const RETRY_MS = [1_000, 2_000, 4_000, 8_000, 15_000] as const;

/**
 * Waits before try `attempt` (from 0), or less when the browser comes back online. Up to half as
 * long again, so the guests one stall dropped don't all return at once.
 */
export function waitBeforeGuestRetry(attempt: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const wait = RETRY_MS[Math.min(attempt, RETRY_MS.length - 1)]!;
    const timer = setTimeout(done, wait * (1 + Math.random() / 2));
    window.addEventListener("online", done);
    signal.addEventListener("abort", done);
  });
}

/** A guest request that gives up on a server that never answers. */
export const guestFetch = (path: string, init?: RequestInit) =>
  fetch(`${GUEST_ROUTE_PREFIX}/${path}`, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

/** Whether this browser's session for the share still works, or that nobody could say. */
export async function checkGuestSession(shareId: string): Promise<"open" | "ended" | "away"> {
  try {
    const response = await guestFetch(
      `session?${GUEST_SHARE_PARAM}=${encodeURIComponent(shareId)}`,
    );
    if (response.ok) return "open";
    return isGuestLinkEnded((await readGuestError(response))?.reason) ? "ended" : "away";
  } catch {
    return "away";
  }
}

export interface GuestConnection {
  /** Asks again whether the server is there, after another request failed to reach it. */
  readonly recheck: () => void;
  readonly close: () => void;
}

/**
 * Keeps the share's event stream open. An EventSource gives up on any answer but 200 and never
 * notices a line that went silent, so this reopens it itself, and says "ended" only when the
 * owner's server does.
 */
export function connectGuestStream(input: {
  readonly shareId: string;
  readonly url: string;
  /** Says what the page has after the event: still opening, the chat, or a share that ended. */
  readonly onMessage: (data: string) => "opening" | "live" | "ended";
  readonly onState: (state: "live" | "lost" | "ended") => void;
}): GuestConnection {
  const closed = new AbortController();
  let source: EventSource | null = null;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let retrying = false;

  const close = () => {
    closed.abort();
    window.removeEventListener("offline", lost);
    drop();
  };
  const drop = () => {
    clearTimeout(silence);
    source?.close();
    source = null;
  };
  const loseAfter = (ms: number) => {
    clearTimeout(silence);
    silence = setTimeout(lost, ms);
  };
  const open = () => {
    const opened = new EventSource(input.url);
    let live = false;
    source = opened;
    loseAfter(OPENING_MS);
    opened.addEventListener("message", (message) => {
      if (source !== opened) return;
      const state = input.onMessage(message.data);
      if (state === "opening") return;
      if (state === "ended") return end();
      if (live) return;
      live = true;
      attempt = 0;
      loseAfter(SILENCE_MS);
      input.onState("live");
    });
    opened.addEventListener("beat", () => {
      if (source === opened && live) loseAfter(SILENCE_MS);
    });
    opened.addEventListener("error", () => {
      if (source === opened) lost();
    });
  };
  const retry = async () => {
    retrying = true;
    let session: Awaited<ReturnType<typeof checkGuestSession>> = "away";
    while (session === "away") {
      await waitBeforeGuestRetry(attempt++, closed.signal);
      if (closed.signal.aborted) return;
      session = await checkGuestSession(input.shareId);
      if (closed.signal.aborted) return;
    }
    retrying = false;
    if (session === "ended") end();
    else open();
  };
  /** Ended is final: nothing after it opens the chat again. */
  const end = () => {
    close();
    input.onState("ended");
  };
  const lost = () => {
    drop();
    if (closed.signal.aborted || retrying) return;
    input.onState("lost");
    void retry();
  };

  open();
  window.addEventListener("offline", lost);
  return {
    recheck: () => {
      if (source !== null) lost();
    },
    close,
  };
}
