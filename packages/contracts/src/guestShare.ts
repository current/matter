import * as Schema from "effect/Schema";

import { ChatAttachment } from "./chatAttachment.ts";
import {
  GuestMessageId,
  GuestShareId,
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";

/**
 * A guest share lets unauthenticated visitors watch or collaborate in a thread over Matter
 * Connect until its end date or the owner stops sharing. The thread projection holds this public state; invite
 * and per-visitor session tokens are derived with a server key and never stored.
 */
export const GUEST_SHARE_TTL_MS = 24 * 60 * 60 * 1000;
/** Lifetime for per-visitor guest session cookies; the server still enforces revocation/expiry. */
export const GUEST_SESSION_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export const GUEST_MESSAGE_MAX_LENGTH = 4_000;
export const GUEST_NAME_MAX_LENGTH = 40;
export const GUEST_PARTICIPANT_LIMIT = 50;
export const GUEST_PENDING_MESSAGE_LIMIT = 3;
/** Resolved messages kept so the guest can see what happened to what they sent. */
export const GUEST_RESOLVED_MESSAGE_LIMIT = 20;
/** Files a guest can attach to one message, and their total size. */
export const GUEST_MESSAGE_MAX_ATTACHMENTS = 4;
export const GUEST_MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Total size of the files in a share's waiting messages, so a guest cannot fill the disk. */
export const GUEST_PENDING_ATTACHMENT_BYTES_LIMIT = 20 * 1024 * 1024;

export const ThreadGuestMessageStatus = Schema.Literals(["pending", "sent", "dismissed"]);
export type ThreadGuestMessageStatus = typeof ThreadGuestMessageStatus.Type;

export const ThreadGuestMessage = Schema.Struct({
  id: GuestMessageId,
  text: Schema.String,
  status: ThreadGuestMessageStatus,
  submittedAt: IsoDateTime,
  /** The collaborator who sent this message. Absent on older single-guest messages. */
  guestName: Schema.optional(TrimmedNonEmptyString),
  /** The thread's attachments, deleted if the message is dismissed. Absent on older messages. */
  attachments: Schema.optional(Schema.Array(ChatAttachment)),
});
export type ThreadGuestMessage = typeof ThreadGuestMessage.Type;

/** What the owner lets a new link's guest do. */
export const GuestShareAccess = Schema.Literals(["view", "full"]);
export type GuestShareAccess = typeof GuestShareAccess.Type;

/**
 * `view` only watches. `full` sends messages straight to the agent, stops turns and answers the
 * agent's questions and approvals. `propose` is how links made before access levels work: each
 * message waits for the owner to send or dismiss it.
 */
export const ThreadGuestShareAccess = Schema.Literals(["view", "propose", "full"]);
export type ThreadGuestShareAccess = typeof ThreadGuestShareAccess.Type;

/**
 * Where a link that hides earlier messages starts, taken from the thread's own order as the link
 * was made, never from a clock. Its guests get only runs that came after it.
 */
export const GuestShareCutoff = Schema.Struct({
  /** The newest run there was. Every run up to it is earlier. */
  runOrdinal: NonNegativeInt,
  /** Runs still open then. One that waited in the queue takes a newer ordinal as it starts. */
  openRunIds: Schema.Array(RunId),
  /** Their messages. One a finished turn never read opens a run of its own. */
  openMessageIds: Schema.Array(MessageId),
});
export type GuestShareCutoff = typeof GuestShareCutoff.Type;

export const ThreadGuestShare = Schema.Struct({
  id: GuestShareId,
  /** Absent on links made before access levels, which work as `propose`. */
  access: Schema.optional(ThreadGuestShareAccess),
  /** Set on a link that hides earlier messages, for the life of the link. */
  hidesBefore: Schema.optional(GuestShareCutoff),
  /** The Matter Connect tunnel hostname the link points at. Guest routes require it to still serve. */
  host: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  /** Null when active until revoked. */
  expiresAt: Schema.NullOr(IsoDateTime),
  /** First named guest who joined this share, or null when no named guest has joined yet. */
  guestName: Schema.NullOr(TrimmedNonEmptyString),
  /** Named collaborators who joined this share. Absent on older single-guest shares. */
  guestNames: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  messages: Schema.Array(ThreadGuestMessage),
});
export type ThreadGuestShare = typeof ThreadGuestShare.Type;

export const guestShareAccess = (share: Pick<ThreadGuestShare, "access">): ThreadGuestShareAccess =>
  share.access ?? "propose";

export const isGuestShareExpired = (
  share: Pick<ThreadGuestShare, "expiresAt">,
  nowMs: number,
): boolean => share.expiresAt !== null && nowMs >= Date.parse(share.expiresAt);

export const guestShareParticipants = (
  share: Pick<ThreadGuestShare, "guestName" | "guestNames">,
): ReadonlyArray<string> => {
  if (share.guestNames !== undefined && share.guestNames.length > 0) return share.guestNames;
  return share.guestName === null ? [] : [share.guestName];
};

export const pendingGuestMessageCount = (share: ThreadGuestShare | null | undefined): number =>
  share?.messages.filter((message) => message.status === "pending").length ?? 0;

/** How long a new link can last. */
export const GuestShareDays = Schema.Literals([1, 7, 30]);
export type GuestShareDays = typeof GuestShareDays.Type;
export const GUEST_SHARE_DEFAULT_DAYS: GuestShareDays = 7;

export const GuestShareCreateInput = Schema.Struct({
  threadId: ThreadId,
  /**
   * Absent from clients older than access levels, which get the `propose` link they describe. A
   * server older than access levels ignores it and makes a `propose` link.
   */
  access: Schema.optional(GuestShareAccess),
  /**
   * Null lasts until revoked; absent is `GUEST_SHARE_DEFAULT_DAYS`. A server older than end dates
   * ignores it, so show the end from the created share.
   */
  expiresInDays: Schema.optional(Schema.NullOr(GuestShareDays)),
  /**
   * Guests see only what comes after the link is made. A server without the
   * `guestShareHideEarlier` capability ignores it and would share everything, so never send it one.
   */
  hideEarlier: Schema.optional(Schema.Boolean),
});
export type GuestShareCreateInput = typeof GuestShareCreateInput.Type;

export const GuestShareCreateResult = Schema.Struct({
  url: TrimmedNonEmptyString,
  share: ThreadGuestShare,
});
export type GuestShareCreateResult = typeof GuestShareCreateResult.Type;

/** Threads with a link that has not expired on the host's clock, used or not. */
export const GuestShareListResult = Schema.Struct({
  shares: Schema.Array(
    Schema.Struct({
      threadId: ThreadId,
      shareId: GuestShareId,
      title: Schema.String,
      guestName: ThreadGuestShare.fields.guestName,
      /** Absent on older servers. */
      expiresAt: Schema.optionalKey(ThreadGuestShare.fields.expiresAt),
    }),
  ),
});
export type GuestShareListResult = typeof GuestShareListResult.Type;

const GUEST_SHARE_CREATE_MESSAGES = {
  disabled: "Guest links are off. Turn them on in Settings > Labs.",
  connect_unavailable: "Guest links need a running Matter Connect tunnel.",
  thread_unavailable: "This thread cannot be shared.",
  read_failed: "Failed to read the shared thread.",
  changed: "The guest link changed while it was being created.",
} as const;

export class GuestShareCreateError extends Schema.TaggedError<GuestShareCreateError>()(
  "GuestShareCreateError",
  {
    reason: Schema.Literals([
      "disabled",
      "connect_unavailable",
      "thread_unavailable",
      "read_failed",
      "changed",
    ]),
  },
) {
  override get message(): string {
    return GUEST_SHARE_CREATE_MESSAGES[this.reason];
  }
}

// The name lands in the agent's attribution line, so it must stay one plain line, and the owner
// reads it, so direction overrides cannot make it look like another name.
const NAME_BREAKING_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;

export const GuestName = TrimmedNonEmptyString.check(
  Schema.isMaxLength(GUEST_NAME_MAX_LENGTH),
  Schema.makeFilter((name) => !NAME_BREAKING_CHARACTER.test(name), {
    description: "a single line of text",
  }),
);

export const GuestRedeemRequest = Schema.Struct({
  credential: TrimmedNonEmptyString,
  /** Optional for view-only links, which auto-redeem silently without asking for a name. */
  name: Schema.optional(GuestName),
});
export type GuestRedeemRequest = typeof GuestRedeemRequest.Type;

/**
 * The fields of a guest message. The page posts them as multipart form data, with each file as a
 * `file` part; text can be empty when files are attached.
 */
export const GuestSubmitRequest = Schema.Struct({
  /** The share the page shows, so a message from a page for a replaced link is refused instead
      of reaching the new one. */
  shareId: GuestShareId,
  text: TrimmedString.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH)),
});
export type GuestSubmitRequest = typeof GuestSubmitRequest.Type;

/** A full-access guest's answer to one of the agent's approvals or questions. */
export const GuestRespondRequest = Schema.Struct({
  shareId: GuestShareId,
  requestId: RuntimeRequestId,
  /** For an approval. Guests can approve once or decline; lasting rules stay the owner's. */
  decision: Schema.optional(Schema.Literals(["accept", "decline"])),
  /** For a question: each answered question's id to its text or chosen options. */
  answers: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.String.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH)),
        Schema.Array(Schema.String.check(Schema.isMaxLength(GUEST_MESSAGE_MAX_LENGTH))),
      ]),
    ),
  ),
});
export type GuestRespondRequest = typeof GuestRespondRequest.Type;

/** A full-access guest's Stop: names the share the page shows, as a message does. */
export const GuestStopRequest = Schema.Struct({ shareId: GuestShareId });
export type GuestStopRequest = typeof GuestStopRequest.Type;

export const GUEST_ROUTE_PREFIX = "/api/guest";
/** The guest page and guest routes name the share they mean with this query parameter. */
export const GUEST_SHARE_PARAM = "share";

/**
 * One session cookie per share, so a guest keeps every link they joined on a host, and a page
 * for one share never acts with another share's session.
 */
export const guestSessionCookieName = (shareId: string) => `t3_guest_${shareId}`;
/** Serves one HTML render in the shared thread: `?share=<share id>&item=<turn item id>`. */
export const GUEST_RENDER_ROUTE = `${GUEST_ROUTE_PREFIX}/render`;
/** One item of the shared thread, as an expanded row loads it: `?share=<share id>&item=<id>`. */
export const GUEST_ITEM_ROUTE = `${GUEST_ROUTE_PREFIX}/item`;
/**
 * Older turns of the shared thread, as the owner's "Load earlier turns" pages them:
 * `?share=<share id>&cursor=<history cursor>`.
 */
export const GUEST_HISTORY_ROUTE = `${GUEST_ROUTE_PREFIX}/history`;
/** Server-sent output frames of one command in the shared thread: `?share=<share id>&item=<id>`. */
export const GUEST_COMMAND_OUTPUT_ROUTE = `${GUEST_ROUTE_PREFIX}/command-output`;
/**
 * A file in the shared thread or a guest's waiting message: `?share=<share id>&id=<attachment id>`.
 * Images load inline; other files download.
 */
export const GUEST_ATTACHMENT_ROUTE = `${GUEST_ROUTE_PREFIX}/attachment`;
/**
 * An image file on the host that an agent message in the shared thread embeds:
 * `?share=<share id>&path=<absolute path>`.
 */
export const GUEST_MEDIA_ROUTE = `${GUEST_ROUTE_PREFIX}/media`;
/** Stops the shared thread's turn for a full-access guest: POST `?share=<share id>`. */
export const GUEST_STOP_ROUTE = `${GUEST_ROUTE_PREFIX}/stop`;
/** Answers an approval or question for a full-access guest: POST `?share=<share id>`. */
export const GUEST_RESPOND_ROUTE = `${GUEST_ROUTE_PREFIX}/respond`;
