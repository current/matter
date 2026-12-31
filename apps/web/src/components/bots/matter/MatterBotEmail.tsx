/* oxlint-disable shadcn/no-unknown-classes -- the `mbp-*` and `mk-*` classes come from the fork stylesheets matter/bots.css and matter/kit.css, which load outside Tailwind. */
import type {
  MatterBotEmailDraft,
  MatterBotEmailMessageSummary,
} from "@t3tools/contracts/matterBotEmail";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { Link } from "@tanstack/react-router";
import {
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  MailIcon,
  PaperclipIcon,
  PenLineIcon,
  ReplyIcon,
  RotateCwIcon,
} from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { cn } from "../../../lib/utils";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Button } from "../../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Input } from "../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { matterBotEmailApi, senderName, splitAddresses } from "./matterBotEmailApi";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
} from "./matterBotsApi";

type Selection =
  | { kind: "message"; id: string }
  | { kind: "draft"; id: string }
  | { kind: "new"; replyTo?: MatterBotEmailMessageSummary };

interface DraftForm {
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly text: string;
}

const kb = (bytes: number) =>
  bytes < 1024
    ? `${bytes} B`
    : bytes < 1048576
      ? `${Math.round(bytes / 1024)} KB`
      : `${(bytes / 1048576).toFixed(1)} MB`;

function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * The bot's mailbox: drafts and mail in a source list beside the open message or draft. Mail
 * leaves only when the user presses Send here, or approves the bot's own request in its chat.
 */
export function MatterBotEmail({
  config,
  bot,
}: {
  config: MatterApiConfig;
  bot: MatterBotWithActivity;
}) {
  const gt = useGT();
  const [reloads, setReloads] = useState(0);
  const refresh = () => setReloads((count) => count + 1);
  const [polls, setPolls] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- new mail shows without a click: re-read the lists every minute while the page is visible
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") setPolls((count) => count + 1);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const status = useMatterBotsQuery(`${bot.id}:status:${reloads}`, () =>
    matterBotEmailApi.status(config, bot.id),
  );
  const inbox = status.data?.inbox ?? null;
  const messages = useMatterBotsQuery(inbox ? `${bot.id}:messages:${reloads}:${polls}` : null, () =>
    matterBotEmailApi.messages(config, bot.id),
  );
  const drafts = useMatterBotsQuery(inbox ? `${bot.id}:drafts:${reloads}:${polls}` : null, () =>
    matterBotEmailApi.drafts(config, bot.id),
  );
  const [selected, setSelected] = useState<Selection | null>(null);
  // The open draft editor sets this while it has edits it hasn't saved.
  const unsaved = useRef(false);
  const setUnsaved = (value: boolean) => {
    unsaved.current = value;
  };
  const select = async (next: Selection | null) => {
    if (unsaved.current) {
      const message = gt`Discard your changes to this draft?`;
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" })) ??
        window.confirm(message);
      if (!confirmed) return;
    }
    unsaved.current = false;
    setSelected(next);
  };
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [allowing, setAllowing] = useState(false);
  // Without the email grant mail still arrives, but the bot can't draft a reply.
  const allowEmail = async () => {
    if (bot.grants.email) return;
    setAllowing(true);
    try {
      await matterBotsApi.update(config, bot.id, {
        grants: { ...bot.grants, email: true },
        expectedGrants: bot.grants,
      });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not let ${{ name: bot.name }} draft email`,
        description: matterBotErrorMessage(error),
      });
    }
    bumpMatterBots();
    setAllowing(false);
  };

  if (status.error && !status.data)
    return <EmailMessage warning title={matterBotErrorMessage(status.error)} />;
  if (!status.data)
    return (
      <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
        <Spinner />
      </div>
    );
  if (!status.data.configured)
    return (
      <EmailMessage
        title={gt`Add an AgentMail key to give bots email`}
        description={gt`Bot Email uses AgentMail for each bot's inbox. Paste your API key in Settings, then come back here.`}
        action={
          <Button size="sm" render={<Link to="/settings/addons" hash="addon-matter-email" />}>
            <T>Open Settings</T>
          </Button>
        }
      />
    );
  if (!inbox) {
    const create = async () => {
      setCreating(true);
      try {
        await matterBotEmailApi.createInbox(config, bot.id);
        await allowEmail();
        refresh();
      } catch (error) {
        toastManager.add({
          type: "error",
          title: gt`Could not create the inbox`,
          description: matterBotErrorMessage(error),
        });
      }
      setCreating(false);
    };
    return (
      <EmailMessage
        title={gt`Give ${{ name: bot.name }} an inbox`}
        description={gt`${{ name: bot.name }} gets its own email address. Mail sent there arrives in its chat; it drafts replies, and nothing is sent until you approve.`}
        action={
          <Button size="sm" disabled={creating} onClick={() => void create()}>
            {creating ? <Spinner className="size-3.5" /> : <MailIcon />}
            <T>Create inbox</T>
          </Button>
        }
      />
    );
  }

  const mail = messages.data?.messages ?? [];
  const draftList = drafts.data ?? [];
  const current: Selection | null =
    selected ?? (mail[0] ? { kind: "message", id: mail[0].messageId } : null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inbox.address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toastManager.add({ type: "error", title: gt`Could not copy the address` });
    }
  };
  const removeInbox = async (deleteRemote: boolean) => {
    const message = deleteRemote
      ? gt`Delete ${{ address: inbox.address }}? Its mail is deleted on AgentMail and the address can't be used again.`
      : gt`Remove ${{ address: inbox.address }} from ${{ name: bot.name }}? The inbox and its mail stay on AgentMail.`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    try {
      await matterBotEmailApi.removeInbox(config, bot.id, deleteRemote);
      setSelected(null);
      refresh();
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not remove the inbox`,
        description: matterBotErrorMessage(error),
      });
    }
  };

  return (
    <div className="mbp-memory flex min-h-0 flex-1" data-matter-bot-email="">
      <nav
        className="mbp-files mbp-mailbox flex w-72 shrink-0 flex-col overflow-y-auto"
        aria-label={gt`Mailbox`}
      >
        <div className="mbp-files-head flex items-center justify-between gap-1">
          <span className="min-w-0 truncate">
            <T>Mailbox</T>
          </span>
          <span className="flex items-center">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`New email`}
              onClick={() => void select({ kind: "new" })}
            >
              <PenLineIcon />
            </Button>
            <Button size="icon-xs" variant="ghost" aria-label={gt`Refresh`} onClick={refresh}>
              <RotateCwIcon className={cn(messages.loading && "animate-spin")} />
            </Button>
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost" aria-label={gt`Inbox options`} />}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => void removeInbox(false)}>
                  <T>Remove from bot…</T>
                </MenuItem>
                <MenuItem variant="destructive" onClick={() => void removeInbox(true)}>
                  <T>Delete inbox…</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </span>
        </div>
        <div className="mbp-mail-address flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate">{inbox.address}</span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={copied ? gt`Copied` : gt`Copy address`}
            onClick={() => void copy()}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </div>
        {bot.grants.email ? null : (
          <div className="mbp-mail-grant flex flex-col items-start gap-1.5 px-3 pb-2 text-muted-foreground text-xs">
            <p>{gt`${{ name: bot.name }} can read this mail but can't draft replies.`}</p>
            <Button
              size="xs"
              variant="outline"
              disabled={allowing}
              onClick={() => void allowEmail()}
            >
              {allowing ? <Spinner className="size-3" /> : null}
              <T>Allow email drafts</T>
            </Button>
          </div>
        )}
        {draftList.length || (drafts.error && !drafts.data) ? (
          <div className="mbp-files-group">
            <h3>
              <T>Drafts</T>
            </h3>
            {drafts.error && !drafts.data ? (
              <p className="mbp-mail-empty">{matterBotErrorMessage(drafts.error)}</p>
            ) : null}
            <ul>
              {draftList.map((draft) => (
                <li key={draft.draftId}>
                  <button
                    type="button"
                    className="mbp-mail"
                    aria-current={
                      current?.kind === "draft" && current.id === draft.draftId ? "true" : undefined
                    }
                    onClick={() => void select({ kind: "draft", id: draft.draftId })}
                  >
                    <span className="mbp-mail-top">
                      <span className="mbp-mail-who" data-draft="">
                        {draft.to.length
                          ? gt`To ${{ to: draft.to.map(senderName).join(", ") }}`
                          : gt`No recipient`}
                      </span>
                      <span className="mbp-mail-time">{shortTime(draft.updatedAt)}</span>
                    </span>
                    <span className="mbp-mail-subject">{draft.subject || gt`(no subject)`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="mbp-files-group">
          <h3>
            <T>Mail</T>
          </h3>
          {messages.loading && !messages.data ? (
            <div className="grid place-items-center py-6">
              <Spinner />
            </div>
          ) : messages.error && !messages.data ? (
            <p className="mbp-mail-empty">{matterBotErrorMessage(messages.error)}</p>
          ) : mail.length === 0 ? (
            <p className="mbp-mail-empty">
              <T>No mail yet. Send something to the address above.</T>
            </p>
          ) : (
            <ul>
              {mail.map((message) => (
                <li key={message.messageId}>
                  <button
                    type="button"
                    className="mbp-mail"
                    aria-current={
                      current?.kind === "message" && current.id === message.messageId
                        ? "true"
                        : undefined
                    }
                    onClick={() => void select({ kind: "message", id: message.messageId })}
                  >
                    <span className="mbp-mail-top">
                      <span className="mbp-mail-who">
                        {message.direction === "sent"
                          ? gt`To ${{ to: message.to.map(senderName).join(", ") }}`
                          : senderName(message.from)}
                      </span>
                      {message.attachments.length ? (
                        <PaperclipIcon
                          className="mbp-mail-clip"
                          role="img"
                          aria-label={gt`Attachments`}
                        />
                      ) : null}
                      <span className="mbp-mail-time">{shortTime(message.timestamp)}</span>
                    </span>
                    <span className="mbp-mail-subject">{message.subject || gt`(no subject)`}</span>
                    {message.preview ? (
                      <span className="mbp-mail-preview">{message.preview}</span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </nav>
      <section className="mbp-editor flex min-w-0 flex-1 flex-col">
        {current?.kind === "message" ? (
          <MessageView
            key={current.id}
            config={config}
            botId={bot.id}
            messageId={current.id}
            onReply={(summary) => setSelected({ kind: "new", replyTo: summary })}
          />
        ) : current?.kind === "draft" ? (
          <DraftLoader
            key={current.id}
            config={config}
            botId={bot.id}
            draftId={current.id}
            onUnsaved={setUnsaved}
            onDone={(next) => {
              unsaved.current = false;
              setSelected(next);
              refresh();
            }}
          />
        ) : current?.kind === "new" ? (
          <DraftEditor
            key={current.replyTo?.messageId ?? "new"}
            config={config}
            botId={bot.id}
            draft={null}
            replyTo={current.replyTo ?? null}
            initial={{
              to: current.replyTo ? current.replyTo.from : "",
              cc: "",
              subject: current.replyTo
                ? /^re:/i.test(current.replyTo.subject)
                  ? current.replyTo.subject
                  : `Re: ${current.replyTo.subject}`
                : "",
              text: "",
            }}
            onUnsaved={setUnsaved}
            onDone={(next) => {
              unsaved.current = false;
              setSelected(next);
              refresh();
            }}
          />
        ) : (
          <div className="grid flex-1 place-items-center text-muted-foreground text-sm">
            <T>No message selected</T>
          </div>
        )}
      </section>
    </div>
  );
}

function MessageView({
  config,
  botId,
  messageId,
  onReply,
}: {
  config: MatterApiConfig;
  botId: string;
  messageId: string;
  onReply: (summary: MatterBotEmailMessageSummary) => void;
}) {
  const gt = useGT();
  const query = useMatterBotsQuery(`${botId}:${messageId}`, () =>
    matterBotEmailApi.message(config, botId, messageId),
  );
  const message = query.data;
  if (!message)
    return (
      <div className="grid flex-1 place-items-center text-muted-foreground text-sm">
        {query.error ? matterBotErrorMessage(query.error) : <Spinner />}
      </div>
    );
  const date = new Date(message.timestamp);
  return (
    <>
      <header className="mbp-editor-head flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {message.subject || gt`(no subject)`}
        </span>
        {message.direction === "received" ? (
          <Button size="xs" variant="outline" onClick={() => onReply(message)}>
            <ReplyIcon />
            <T>Reply</T>
          </Button>
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <dl className="mbp-mail-meta">
          <dt>
            <T>From</T>
          </dt>
          <dd>{message.from}</dd>
          <dt>
            <T>To</T>
          </dt>
          <dd>{message.to.join(", ")}</dd>
          {message.cc.length ? (
            <>
              <dt>
                <T>Cc</T>
              </dt>
              <dd>{message.cc.join(", ")}</dd>
            </>
          ) : null}
          <dt>
            <T>Date</T>
          </dt>
          <dd>
            {Number.isNaN(date.getTime())
              ? message.timestamp
              : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
          </dd>
        </dl>
        {message.attachments.length ? (
          <div className="mbp-mail-attachments flex flex-wrap gap-1.5">
            {message.attachments.map((attachment) => (
              <span key={attachment.attachmentId} className="mk-chip">
                <PaperclipIcon className="size-3" aria-hidden />
                {attachment.filename ?? gt`Unnamed`}
                <span className="text-muted-foreground">{kb(attachment.size)}</span>
              </span>
            ))}
          </div>
        ) : null}
        <div className="mbp-mail-body">{message.text || gt`(empty message)`}</div>
      </div>
    </>
  );
}

function DraftLoader({
  config,
  botId,
  draftId,
  onUnsaved,
  onDone,
}: {
  config: MatterApiConfig;
  botId: string;
  draftId: string;
  onUnsaved: (unsaved: boolean) => void;
  onDone: (next: Selection | null) => void;
}) {
  const query = useMatterBotsQuery(`${botId}:draft:${draftId}`, () =>
    matterBotEmailApi.draft(config, botId, draftId),
  );
  const draft = query.data;
  if (!draft)
    return (
      <div className="grid flex-1 place-items-center text-muted-foreground text-sm">
        {query.error ? matterBotErrorMessage(query.error) : <Spinner />}
      </div>
    );
  return (
    <DraftEditor
      config={config}
      botId={botId}
      draft={draft}
      replyTo={null}
      onUnsaved={onUnsaved}
      initial={{
        to: draft.to.join(", "),
        cc: draft.cc.join(", "),
        subject: draft.subject,
        text: draft.text,
      }}
      onDone={onDone}
    />
  );
}

/** An editable draft. Send saves the edits first, then sends exactly what was saved. */
function DraftEditor({
  config,
  botId,
  draft,
  replyTo,
  initial,
  onUnsaved,
  onDone,
}: {
  config: MatterApiConfig;
  botId: string;
  draft: MatterBotEmailDraft | null;
  replyTo: MatterBotEmailMessageSummary | null;
  initial: DraftForm;
  onUnsaved: (unsaved: boolean) => void;
  onDone: (next: Selection | null) => void;
}) {
  const gt = useGT();
  const [form, setForm] = useState<DraftForm>(initial);
  const [saved, setSaved] = useState<DraftForm>(initial);
  const [draftId, setDraftId] = useState(draft?.draftId ?? null);
  const [busy, setBusy] = useState<"save" | "send" | "delete" | null>(null);
  const dirty =
    form.to !== saved.to ||
    form.cc !== saved.cc ||
    form.subject !== saved.subject ||
    form.text !== saved.text;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the mailbox to ask before switching away from unsaved edits
  useEffect(() => {
    onUnsaved(dirty);
    return () => onUnsaved(false);
  }, [dirty, onUnsaved]);
  const input = () => ({
    to: splitAddresses(form.to),
    cc: splitAddresses(form.cc),
    subject: form.subject,
    text: form.text,
    ...(replyTo && draftId === null ? { replyToMessageId: replyTo.messageId } : {}),
  });
  const persist = async () => {
    const next = draftId
      ? await matterBotEmailApi.updateDraft(config, botId, draftId, input())
      : await matterBotEmailApi.createDraft(config, botId, input());
    setDraftId(next.draftId);
    setSaved(form);
    return next.draftId;
  };
  const fail = (title: string, error: unknown) =>
    toastManager.add({ type: "error", title, description: matterBotErrorMessage(error) });
  const save = async () => {
    setBusy("save");
    try {
      const id = await persist();
      onDone({ kind: "draft", id });
    } catch (error) {
      fail(gt`Could not save the draft`, error);
    }
    setBusy(null);
  };
  const send = async () => {
    if (!splitAddresses(form.to).length) {
      toastManager.add({ type: "error", title: gt`Add a recipient first` });
      return;
    }
    setBusy("send");
    try {
      const id = dirty || draftId === null ? await persist() : draftId;
      await matterBotEmailApi.sendDraft(config, botId, id);
      toastManager.add({ type: "success", title: gt`Sent` });
      onDone(null);
    } catch (error) {
      fail(gt`Could not send the email`, error);
    }
    setBusy(null);
  };
  const discard = async () => {
    if (draftId === null && !dirty) return onDone(null);
    const message = draftId === null ? gt`Discard this email?` : gt`Delete this draft?`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    if (draftId === null) {
      onUnsaved(false);
      return onDone(null);
    }
    setBusy("delete");
    try {
      await matterBotEmailApi.deleteDraft(config, botId, draftId);
      onDone(null);
    } catch (error) {
      fail(gt`Could not delete the draft`, error);
    }
    setBusy(null);
  };
  const field = (key: "to" | "cc" | "subject", label: string, placeholder?: string) => (
    <label className="mbp-mail-field flex items-center gap-2">
      <span className="w-14 shrink-0 text-muted-foreground text-xs">{label}</span>
      <Input
        size="sm"
        value={form[key]}
        placeholder={placeholder}
        aria-label={label}
        onChange={(event) => setForm({ ...form, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === "s" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (dirty && busy === null) void save();
        }
      }}
    >
      <header className="mbp-editor-head flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {draftId === null ? (replyTo ? gt`Reply` : gt`New email`) : gt`Draft`}
        </span>
        <span className="text-muted-foreground text-xs" role="status">
          {busy === "save"
            ? gt`Saving…`
            : busy === "send"
              ? gt`Sending…`
              : dirty
                ? gt`Edited`
                : draftId === null
                  ? null
                  : gt`Saved`}
        </span>
        <Button size="xs" variant="ghost" disabled={busy !== null} onClick={() => void discard()}>
          {draftId === null ? <T>Discard</T> : <T>Delete</T>}
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!dirty || busy !== null}
          onClick={() => void save()}
        >
          <T>Save</T>
        </Button>
        <Button size="xs" disabled={busy !== null} onClick={() => void send()}>
          <T>Send</T>
        </Button>
      </header>
      <div className="mbp-mail-fields flex flex-col">
        {field("to", gt`To`, gt`name@example.com`)}
        {field("cc", gt`Cc`)}
        {field("subject", gt`Subject`)}
      </div>
      <textarea
        value={form.text}
        aria-label={gt`Message`}
        placeholder={gt`Write your message`}
        className={cn("mbp-text mbp-mail-text min-h-0 flex-1 resize-none")}
        onChange={(event) => setForm({ ...form, text: event.target.value })}
      />
    </div>
  );
}

function EmailMessage({
  title,
  description,
  action,
  warning = false,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  warning?: boolean;
}) {
  return (
    <Empty className="flex-1" data-matter-content-unavailable={warning ? "warning" : ""}>
      <EmptyHeader>
        {warning ? <MatterContentUnavailableGlyph kind="warning" /> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
