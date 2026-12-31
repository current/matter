import type {
  MatterBotEmailAccountInbox,
  MatterBotEmailDraft,
  MatterBotEmailDraftInput,
  MatterBotEmailInbox,
  MatterBotEmailMessage,
  MatterBotEmailMessageSummary,
  MatterBotEmailStatus,
} from "@t3tools/contracts/matterBotEmail";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const bot = (id: string, suffix = "") =>
  `/api/mattr/native-bots/${encodeURIComponent(id)}/email${suffix}`;
const ACCOUNT = "/api/mattr/bot-email";

/** Bot Email on the bot's host. The AgentMail key is write-only: no route returns it. */
export const matterBotEmailApi = {
  status: (config: MatterApiConfig, id: string) =>
    matterApiRequest<MatterBotEmailStatus>(config, bot(id)),
  createInbox: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ inbox: MatterBotEmailInbox }>(config, bot(id, "/inbox"), {
      method: "POST",
      body: {},
    }).then((r) => r.inbox),
  removeInbox: (config: MatterApiConfig, id: string, deleteRemote: boolean) =>
    matterApiRequest<{ ok: true }>(config, bot(id, `/inbox${deleteRemote ? "?delete=true" : ""}`), {
      method: "DELETE",
    }),
  messages: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ messages: MatterBotEmailMessageSummary[]; nextPageToken: string | null }>(
      config,
      bot(id, "/messages?limit=50"),
    ),
  message: (config: MatterApiConfig, id: string, messageId: string) =>
    matterApiRequest<{ message: MatterBotEmailMessage }>(
      config,
      bot(id, `/messages/${encodeURIComponent(messageId)}`),
    ).then((r) => r.message),
  drafts: (config: MatterApiConfig, id: string) =>
    matterApiRequest<{ drafts: MatterBotEmailDraft[] }>(config, bot(id, "/drafts")).then(
      (r) => r.drafts,
    ),
  draft: (config: MatterApiConfig, id: string, draftId: string) =>
    matterApiRequest<{ draft: MatterBotEmailDraft }>(
      config,
      bot(id, `/drafts/${encodeURIComponent(draftId)}`),
    ).then((r) => r.draft),
  createDraft: (config: MatterApiConfig, id: string, input: MatterBotEmailDraftInput) =>
    matterApiRequest<{ draft: MatterBotEmailDraft }>(config, bot(id, "/drafts"), {
      method: "POST",
      body: input,
    }).then((r) => r.draft),
  updateDraft: (
    config: MatterApiConfig,
    id: string,
    draftId: string,
    input: MatterBotEmailDraftInput,
  ) =>
    matterApiRequest<{ draft: MatterBotEmailDraft }>(
      config,
      bot(id, `/drafts/${encodeURIComponent(draftId)}`),
      { method: "PATCH", body: input },
    ).then((r) => r.draft),
  deleteDraft: (config: MatterApiConfig, id: string, draftId: string) =>
    matterApiRequest<{ ok: true }>(config, bot(id, `/drafts/${encodeURIComponent(draftId)}`), {
      method: "DELETE",
    }),
  sendDraft: (config: MatterApiConfig, id: string, draftId: string) =>
    matterApiRequest<{ message_id: string }>(
      config,
      bot(id, `/drafts/${encodeURIComponent(draftId)}/send`),
      { method: "POST", body: {} },
    ),
  account: (config: MatterApiConfig) => matterApiRequest<{ configured: boolean }>(config, ACCOUNT),
  saveKey: (config: MatterApiConfig, apiKey: string) =>
    matterApiRequest<{ configured: boolean }>(config, `${ACCOUNT}/key`, {
      method: "PUT",
      body: { apiKey },
    }),
  accountInboxes: (config: MatterApiConfig) =>
    matterApiRequest<{ inboxes: MatterBotEmailAccountInbox[] }>(config, `${ACCOUNT}/inboxes`).then(
      (r) => r.inboxes,
    ),
  deleteAccountInbox: (config: MatterApiConfig, inboxId: string) =>
    matterApiRequest<{ ok: true }>(config, `${ACCOUNT}/inboxes/${encodeURIComponent(inboxId)}`, {
      method: "DELETE",
    }),
};

/** "Ada Lovelace <ada@x.org>" → "Ada Lovelace"; a bare address stays as it is. */
export function senderName(from: string): string {
  const match = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(from);
  return match?.[1]?.trim() || from.trim();
}

/** Comma- or space-separated addresses from an input. */
export function splitAddresses(value: string): string[] {
  return value
    .split(/[,;\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}
