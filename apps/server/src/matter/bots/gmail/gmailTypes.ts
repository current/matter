import * as Schema from "effect/Schema";
export class MatterBotGmailError extends Schema.TaggedError<MatterBotGmailError>()(
  "MatterBotGmailError",
  {
    reason: Schema.Literals([
      "disabled",
      "forbidden",
      "not_found",
      "sign_in",
      "unavailable",
      "storage",
      "invalid_request",
      "delivery_unknown",
    ]),
  },
) {}
export interface GmailMessage {
  readonly email: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly replyToThreadId?: string;
}
export type GmailRequest =
  | { op: "search"; email: string; query: string; offset: number }
  | { op: "read"; email: string; threadId: string }
  | ({ op: "draft" | "send" } & GmailMessage);
