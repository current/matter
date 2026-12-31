import type {
  MatterBotEmailAttachment,
  MatterBotEmailDraft,
  MatterBotEmailMessage,
  MatterBotEmailMessageSummary,
} from "@t3tools/contracts/matterBotEmail";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

/** Points the REST API at a local fake for dev runs and tests. */
const apiUrl = Config.String("MATTER_AGENTMAIL_API_URL").pipe(
  Config.withDefault("https://api.agentmail.to/v0"),
);
export const agentMailWsUrl = Config.String("MATTER_AGENTMAIL_WS_URL").pipe(
  Config.withDefault("wss://ws.agentmail.to/v0"),
);

export class MatterBotEmailError extends Schema.TaggedError<MatterBotEmailError>()(
  "MatterBotEmailError",
  {
    reason: Schema.Literals([
      "disabled",
      "unconfigured",
      "unauthorized",
      "inbox_limit",
      "taken",
      "no_inbox",
      "not_found",
      "invalid_request",
      "upstream",
      "storage",
    ]),
    /** Safe to show: AgentMail's own message, never the key. */
    detail: Schema.optional(Schema.String),
  },
) {}

export interface AgentMailInbox {
  readonly inbox_id: string;
  readonly email: string;
  readonly display_name?: string | null;
  readonly client_id?: string | null;
  readonly created_at: string;
}
interface RawAttachment {
  readonly attachment_id: string;
  readonly filename?: string | null;
  readonly size: number;
  readonly content_type?: string | null;
}
export interface AgentMailMessage {
  readonly inbox_id: string;
  readonly thread_id: string;
  readonly message_id: string;
  readonly labels: readonly string[];
  readonly timestamp: string;
  readonly from: string;
  readonly to?: readonly string[] | null;
  readonly cc?: readonly string[] | null;
  readonly subject?: string | null;
  readonly preview?: string | null;
  readonly text?: string | null;
  readonly extracted_text?: string | null;
  readonly html?: string | null;
  readonly attachments?: readonly RawAttachment[] | null;
}
export interface AgentMailDraft {
  readonly draft_id: string;
  readonly to?: readonly string[] | null;
  readonly cc?: readonly string[] | null;
  readonly subject?: string | null;
  readonly text?: string | null;
  readonly preview?: string | null;
  readonly in_reply_to?: string | null;
  readonly updated_at: string;
}
export interface DraftFields {
  readonly to?: readonly string[];
  readonly cc?: readonly string[];
  readonly bcc?: readonly string[];
  readonly subject?: string;
  readonly text?: string;
  readonly in_reply_to?: string;
  /** Base64 `content`; the whole request stays under AgentMail's 6 MB. */
  readonly attachments?: readonly {
    readonly filename: string;
    readonly content_type: string;
    readonly content: string;
  }[];
}

/** AgentMail's REST API, keyed per call so a changed key takes effect at once. */
export interface AgentMailApiShape {
  readonly listInboxes: (
    key: string,
  ) => Effect.Effect<readonly AgentMailInbox[], MatterBotEmailError>;
  readonly getInbox: (
    key: string,
    inboxId: string,
  ) => Effect.Effect<AgentMailInbox, MatterBotEmailError>;
  readonly createInbox: (
    key: string,
    input: { username: string; displayName: string; clientId: string },
  ) => Effect.Effect<AgentMailInbox, MatterBotEmailError>;
  readonly deleteInbox: (key: string, inboxId: string) => Effect.Effect<void, MatterBotEmailError>;
  readonly listMessages: (
    key: string,
    inboxId: string,
    query: {
      limit: number;
      after?: string;
      ascending?: boolean;
      labels?: readonly string[];
      pageToken?: string;
    },
  ) => Effect.Effect<
    { messages: readonly AgentMailMessage[]; nextPageToken: string | null },
    MatterBotEmailError
  >;
  readonly getMessage: (
    key: string,
    inboxId: string,
    messageId: string,
  ) => Effect.Effect<AgentMailMessage, MatterBotEmailError>;
  readonly listDrafts: (
    key: string,
    inboxId: string,
  ) => Effect.Effect<readonly AgentMailDraft[], MatterBotEmailError>;
  readonly getDraft: (
    key: string,
    inboxId: string,
    draftId: string,
  ) => Effect.Effect<AgentMailDraft, MatterBotEmailError>;
  readonly createDraft: (
    key: string,
    inboxId: string,
    fields: DraftFields,
  ) => Effect.Effect<AgentMailDraft, MatterBotEmailError>;
  readonly updateDraft: (
    key: string,
    inboxId: string,
    draftId: string,
    fields: DraftFields,
  ) => Effect.Effect<AgentMailDraft, MatterBotEmailError>;
  readonly deleteDraft: (
    key: string,
    inboxId: string,
    draftId: string,
  ) => Effect.Effect<void, MatterBotEmailError>;
  readonly sendDraft: (
    key: string,
    inboxId: string,
    draftId: string,
  ) => Effect.Effect<{ message_id: string; thread_id: string }, MatterBotEmailError>;
}

export class AgentMailApi extends Context.Service<AgentMailApi, AgentMailApiShape>()(
  "t3/matter/bots/email/AgentMailApi",
) {}

const reasonFor = (status: number, text: string): MatterBotEmailError["reason"] => {
  if (status === 401) return "unauthorized";
  if (status === 404) return "not_found";
  if (
    /limit|quota|maximum|exceed/i.test(text) &&
    (status === 403 || status === 429 || status === 400)
  )
    return "inbox_limit";
  if (status === 409 || /already exists|taken|in use/i.test(text)) return "taken";
  if (status === 400 || status === 422) return "invalid_request";
  return "upstream";
};
const detailOf = (text: string) => {
  try {
    const body = JSON.parse(text) as { message?: unknown; name?: unknown };
    if (typeof body.message === "string") return body.message.slice(0, 300);
  } catch {}
  return text.slice(0, 300) || undefined;
};

const INVALID = Symbol("invalid");
function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return INVALID;
  }
}

const make = Effect.gen(function* () {
  const http = yield* HttpClient.HttpClient;
  const base = yield* apiUrl;
  const call = Effect.fn("AgentMailApi.call")(function* (
    key: string,
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    params?: Record<string, string | readonly string[] | undefined>,
  ) {
    const url = new URL(base + path);
    for (const [name, value] of Object.entries(params ?? {}))
      for (const v of typeof value === "string" ? [value] : (value ?? []))
        url.searchParams.append(name, v);
    let request = HttpClientRequest.make(method)(url.toString()).pipe(
      HttpClientRequest.bearerToken(Redacted.make(key)),
    );
    if (body !== undefined) request = request.pipe(HttpClientRequest.bodyJsonUnsafe(body));
    const response = yield* http.execute(request).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("30 seconds"),
      Effect.mapError(
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; the detail is what the client shows
        () => new MatterBotEmailError({ reason: "upstream", detail: "AgentMail did not answer." }),
      ),
    );
    const text = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (response.status < 200 || response.status >= 300)
      return yield* new MatterBotEmailError({
        reason: reasonFor(response.status, text),
        detail: detailOf(text),
      });
    const parsed = parseJson(text);
    if (parsed === INVALID)
      return yield* new MatterBotEmailError({
        reason: "upstream",
        detail: "AgentMail sent an unreadable answer.",
      });
    return parsed;
  });
  const inbox = (id: string) => `/inboxes/${encodeURIComponent(id)}`;
  const draft = (id: string, draftId: string) =>
    `${inbox(id)}/drafts/${encodeURIComponent(draftId)}`;
  return AgentMailApi.of({
    listInboxes: Effect.fn("AgentMailApi.listInboxes")(function* (key: string) {
      return (
        (yield* call(key, "GET", "/inboxes", undefined, { limit: "100" })) as {
          inboxes: AgentMailInbox[];
        }
      ).inboxes;
    }),
    getInbox: Effect.fn("AgentMailApi.getInbox")(function* (key: string, id: string) {
      return (yield* call(key, "GET", inbox(id))) as AgentMailInbox;
    }),
    createInbox: Effect.fn("AgentMailApi.createInbox")(function* (
      key: string,
      input: { username: string; displayName: string; clientId: string },
    ) {
      return (yield* call(key, "POST", "/inboxes", {
        username: input.username,
        display_name: input.displayName,
        client_id: input.clientId,
      })) as AgentMailInbox;
    }),
    deleteInbox: Effect.fn("AgentMailApi.deleteInbox")(function* (key: string, id: string) {
      yield* call(key, "DELETE", inbox(id));
    }),
    listMessages: Effect.fn("AgentMailApi.listMessages")(function* (
      key: string,
      id: string,
      q: Parameters<AgentMailApiShape["listMessages"]>[2],
    ) {
      const r = (yield* call(key, "GET", `${inbox(id)}/messages`, undefined, {
        limit: String(q.limit),
        after: q.after,
        ascending: q.ascending ? "true" : undefined,
        labels: q.labels,
        page_token: q.pageToken,
      })) as { messages: AgentMailMessage[]; next_page_token?: string | null };
      return { messages: r.messages, nextPageToken: r.next_page_token ?? null };
    }),
    getMessage: Effect.fn("AgentMailApi.getMessage")(function* (
      key: string,
      id: string,
      messageId: string,
    ) {
      return (yield* call(
        key,
        "GET",
        `${inbox(id)}/messages/${encodeURIComponent(messageId)}`,
      )) as AgentMailMessage;
    }),
    listDrafts: Effect.fn("AgentMailApi.listDrafts")(function* (key: string, id: string) {
      return (
        (yield* call(key, "GET", `${inbox(id)}/drafts`, undefined, { limit: "50" })) as {
          drafts: AgentMailDraft[];
        }
      ).drafts;
    }),
    getDraft: Effect.fn("AgentMailApi.getDraft")(function* (
      key: string,
      id: string,
      draftId: string,
    ) {
      return (yield* call(key, "GET", draft(id, draftId))) as AgentMailDraft;
    }),
    createDraft: Effect.fn("AgentMailApi.createDraft")(function* (
      key: string,
      id: string,
      fields: DraftFields,
    ) {
      return (yield* call(key, "POST", `${inbox(id)}/drafts`, fields)) as AgentMailDraft;
    }),
    updateDraft: Effect.fn("AgentMailApi.updateDraft")(function* (
      key: string,
      id: string,
      draftId: string,
      fields: DraftFields,
    ) {
      return (yield* call(key, "PATCH", draft(id, draftId), fields)) as AgentMailDraft;
    }),
    deleteDraft: Effect.fn("AgentMailApi.deleteDraft")(function* (
      key: string,
      id: string,
      draftId: string,
    ) {
      yield* call(key, "DELETE", draft(id, draftId));
    }),
    sendDraft: Effect.fn("AgentMailApi.sendDraft")(function* (
      key: string,
      id: string,
      draftId: string,
    ) {
      return (yield* call(key, "POST", `${draft(id, draftId)}/send`, {})) as {
        message_id: string;
        thread_id: string;
      };
    }),
  });
});
export const layer = Layer.effect(AgentMailApi, make);

const attachment = (a: RawAttachment): MatterBotEmailAttachment => ({
  attachmentId: a.attachment_id,
  filename: a.filename ?? null,
  size: a.size,
  contentType: a.content_type ?? null,
});
export const summaryOf = (m: AgentMailMessage): MatterBotEmailMessageSummary => ({
  messageId: m.message_id,
  threadId: m.thread_id,
  from: m.from,
  to: [...(m.to ?? [])],
  subject: m.subject ?? "",
  preview: m.preview ?? "",
  timestamp: m.timestamp,
  direction: m.labels.includes("sent") && !m.labels.includes("received") ? "sent" : "received",
  attachments: (m.attachments ?? []).map(attachment),
});
const stripHtml = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
export const messageOf = (m: AgentMailMessage): MatterBotEmailMessage => ({
  ...summaryOf(m),
  cc: [...(m.cc ?? [])],
  text: m.text ?? (m.html ? stripHtml(m.html) : (m.extracted_text ?? m.preview ?? "")),
});
export const draftOf = (d: AgentMailDraft): MatterBotEmailDraft => ({
  draftId: d.draft_id,
  to: [...(d.to ?? [])],
  cc: [...(d.cc ?? [])],
  subject: d.subject ?? "",
  text: d.text ?? d.preview ?? "",
  inReplyTo: d.in_reply_to ?? null,
  updatedAt: d.updated_at,
});
