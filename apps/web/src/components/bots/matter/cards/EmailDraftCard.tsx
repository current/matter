/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` and `mk-pill` come from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import {
  emailDraftProblem,
  attachmentProblem,
  attachmentBytesLeft,
  parseAddressList,
  type EmailDraftProblem,
} from "@t3tools/client-runtime/matter/bot-cards";
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT,
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  matterBotCardActions,
  matterBotEmailDraftSupports,
  type MatterBotCardDraftEdit,
  type MatterBotEmailDraftAttachment,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { EllipsisIcon, Maximize2Icon, PaperclipIcon } from "lucide-react";
import { useId, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";

import { useMatterApiConfig } from "../../../../addons/matterApi";
import { formatBytes } from "../../../../lib/formatBytes";
import { randomUUID } from "../../../../lib/utils";
import { Input } from "../../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { Textarea } from "../../../ui/textarea";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardRuleNote, CardSendRules, useSendRules } from "./CardSendRules";
import {
  caretOffsetAt,
  confirmDiscardEdit,
  DraftEditorDialog,
  revealCardFooter,
  onDraftEditKey,
  focusEditStart,
  focusField,
  focusedField,
  isEditClick,
  isNarrowCard,
  type FieldFocus,
} from "./draftEditing";
import {
  DraftAttachmentList,
  downloadDraftAttachment,
  uploadDraftAttachment,
  type PendingUpload,
} from "./emailDraftAttachments";
import { actOnBotCard } from "./useBotCard";

type Gt = ReturnType<typeof useGT>;
type EmailField = "to" | "cc" | "bcc" | "subject" | "text";

interface EmailEdit {
  /** Uploads that finish after this edit ended belong to no edit. */
  readonly session: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly attachments: readonly MatterBotEmailDraftAttachment[];
  readonly showCc: boolean;
  readonly showBcc: boolean;
}

interface Notice {
  readonly revision: number;
  readonly tone: "warning" | "danger";
  readonly text: string;
}

const editKey = (edit: EmailEdit) =>
  JSON.stringify([
    edit.to,
    edit.cc,
    edit.bcc,
    edit.subject,
    edit.text,
    edit.attachments.map((file) => file.id),
  ]);

function problemText(problem: EmailDraftProblem, gt: Gt): string {
  switch (problem.kind) {
    case "no_recipient":
      return gt`Add a recipient.`;
    case "one_recipient":
      return gt`Gmail sends to one recipient.`;
    case "bad_address":
      return gt`Check ${{ address: problem.address }}.`;
    case "too_many_files":
      return gt`An email can carry up to ${{ count: MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT }} files.`;
    case "too_large":
      return gt`Files can add up to ${{ size: formatBytes(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES) }}.`;
    case "no_text":
      return gt`Write a message.`;
  }
}

/** An email the user reads, edits in place and sends; Send approves the revision on screen. */
export function EmailDraftCard({
  card,
  actions,
  busy,
  act,
  botId,
  environmentId,
}: BotCardViewProps<"email_draft">) {
  const gt = useGT();
  const config = useMatterApiConfig(environmentId);
  const rules = useSendRules(card, environmentId);
  const { payload } = card;
  const supports = matterBotEmailDraftSupports(payload.from);
  const files = supports.attachments ? (payload.attachments ?? []) : [];
  const bcc = payload.bcc ?? [];
  const [editing, setEditing] = useState<EmailEdit | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [uploads, setUploads] = useState<readonly PendingUpload[]>([]);
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dialogFocus = useRef<FieldFocus>({ field: "text", caret: "end" });
  const returnFocus = useRef<FieldFocus | null>(null);
  const startedFrom = useRef("");
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null || sending;
  const editable = can("edit") && !waiting;
  const shownNotice = notice && notice.revision >= card.revision ? notice : null;

  const begin = (focus: FieldFocus<EmailField>) => {
    if (!editable) return;
    const next: EmailEdit = {
      session: randomUUID(),
      to: payload.to.join(", "),
      cc: payload.cc.join(", "),
      bcc: bcc.join(", "),
      subject: payload.subject,
      text: payload.text,
      attachments: files,
      showCc: payload.cc.length > 0,
      showBcc: bcc.length > 0,
    };
    setNotice(null);
    setFileNote(null);
    setUploads([]);
    startedFrom.current = editKey(next);
    if (isNarrowCard(bodyRef.current)) {
      dialogFocus.current = focus;
      setEditing(next);
      setDialogOpen(true);
      return;
    }
    flushSync(() => setEditing(next));
    focusField(bodyRef.current, focus);
    revealCardFooter(bodyRef.current);
  };

  const startFrom = (field: EmailField, event: MouseEvent<HTMLElement>) => {
    if (!isEditClick(event)) return;
    // Recipients are chips with no separators to point between: the caret goes to the end.
    const caret =
      field === "text" || (field === "subject" && payload.subject) ? caretOffsetAt(event) : "end";
    begin({ field, caret });
  };

  const end = () => {
    flushSync(() => {
      setEditing(null);
      setDialogOpen(false);
      setUploads([]);
      setFileNote(null);
    });
    focusEditStart(bodyRef.current);
  };

  /** Esc and closing the narrow sheet ask before an unsaved change is lost. */
  const cancel = async () => {
    if (
      editing &&
      editKey(editing) !== startedFrom.current &&
      !(await confirmDiscardEdit(
        gt`Discard your changes to this email?`,
        gt({ context: "button that drops unsaved changes" })`Discard`,
      ))
    )
      return;
    end();
  };

  const update = (change: Partial<Omit<EmailEdit, "session">>) =>
    setEditing((prev) => (prev ? { ...prev, ...change } : prev));

  const addFiles = (session: string, picked: readonly File[]) => {
    if (!editing || !config || picked.length === 0) return;
    const pending = uploads.filter((upload) => !upload.failed);
    const all = [...editing.attachments, ...pending, ...picked];
    const tooMuch = attachmentProblem(all);
    if (tooMuch) {
      const left = attachmentBytesLeft([...editing.attachments, ...pending]);
      setFileNote(
        tooMuch.kind === "too_many_files"
          ? gt`An email can carry up to ${{ count: MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT }} files.`
          : gt`Too large for this email: ${{ left: formatBytes(left) }} of ${{ size: formatBytes(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES) }} left.`,
      );
      return;
    }
    setFileNote(null);
    const started = picked.map((file) => ({ file, key: randomUUID() }));
    setUploads((prev) => [
      ...prev,
      ...started.map(({ file, key }) => ({ key, name: file.name, size: file.size, failed: false })),
    ]);
    for (const { file, key } of started) {
      void uploadDraftAttachment(config, botId, card.id, file).then((attachment) => {
        setEditing((prev) => {
          if (!prev || prev.session !== session || !attachment) return prev;
          if (prev.attachments.some((known) => known.id === attachment.id)) return prev;
          return { ...prev, attachments: [...prev.attachments, attachment] };
        });
        setUploads((prev) =>
          attachment
            ? prev.filter((upload) => upload.key !== key)
            : prev.map((upload) => (upload.key === key ? { ...upload, failed: true } : upload)),
        );
      });
    }
  };

  const openFile = async (file: MatterBotEmailDraftAttachment) => {
    if (!config || opening) return;
    setOpening(file.id);
    const saved = await downloadDraftAttachment(config, botId, card.id, file);
    setOpening(null);
    if (!saved)
      setNotice({
        revision: card.revision,
        tone: "danger",
        text: gt`Couldn't get ${{ name: file.name }} from the bot's computer.`,
      });
  };

  const view = (
    <div data-mbc-body="" ref={bodyRef}>
      {shownNotice ? (
        <p data-mbc-notice={shownNotice.tone} role="status">
          {shownNotice.text}
        </p>
      ) : null}
      <CardField label={gt({ context: "email recipients" })`To`}>
        <span
          data-mbc-chips=""
          data-mbc-editable={editable || undefined}
          onClick={(event) => startFrom("to", event)}
        >
          {payload.to.map((address) => (
            <span key={address} className="mk-chip" dir="ltr">
              {address}
            </span>
          ))}
        </span>
      </CardField>
      {payload.cc.length > 0 ? (
        <CardField label={gt({ context: "email copy recipients" })`Cc`}>
          <span
            data-mbc-chips=""
            data-mbc-editable={editable || undefined}
            onClick={(event) => startFrom("cc", event)}
          >
            {payload.cc.map((address) => (
              <span key={address} className="mk-chip" dir="ltr">
                {address}
              </span>
            ))}
          </span>
        </CardField>
      ) : null}
      {supports.bcc && bcc.length > 0 ? (
        <CardField label={gt({ context: "email blind copy recipients" })`Bcc`}>
          <span
            data-mbc-chips=""
            data-mbc-editable={editable || undefined}
            onClick={(event) => startFrom("bcc", event)}
          >
            {bcc.map((address) => (
              <span key={address} className="mk-chip" dir="ltr">
                {address}
              </span>
            ))}
          </span>
        </CardField>
      ) : null}
      <CardField label={gt({ context: "email subject" })`Subject`}>
        <span
          dir="auto"
          data-mbc-editable={editable || undefined}
          onClick={(event) => startFrom("subject", event)}
        >
          {payload.subject || gt`(no subject)`}
        </span>
      </CardField>
      <div
        data-mbc-text=""
        dir="auto"
        data-thread-find-text="true"
        data-mbc-editable={editable || undefined}
        onClick={(event) => startFrom("text", event)}
      >
        {payload.text}
      </div>
      <DraftAttachmentList files={files} opening={opening} onOpen={(file) => void openFile(file)} />
      <CardRuleNote card={card} environmentId={environmentId} />
    </div>
  );

  if (editing) {
    const problem = emailDraftProblem(payload.from, editing);
    const uploading = uploads.some((upload) => !upload.failed);
    const blocker = problem
      ? problemText(problem, gt)
      : uploading
        ? gt`Waiting for files to upload…`
        : null;
    const ready = blocker === null && !waiting;
    const draft: MatterBotCardDraftEdit = {
      to: parseAddressList(editing.to),
      cc: supports.cc ? parseAddressList(editing.cc) : [],
      ...(supports.bcc ? { bcc: parseAddressList(editing.bcc) } : {}),
      subject: editing.subject,
      ...(supports.attachments ? { attachments: editing.attachments } : {}),
      text: editing.text,
    };
    const sendLabel =
      card.state === "failed"
        ? gt({ context: "button that sends a message again" })`Send again`
        : gt({ context: "verb, button that sends a message" })`Send`;

    const save = async (then: "keep" | "send") => {
      if (!ready) return;
      if (then === "send") setSending(true);
      const outcome = await act({ action: "edit", draft });
      // A newer revision from the bot ends the edit: the user reviews it before writing over it.
      if (outcome.kind === "ok" || outcome.kind === "conflict") end();
      if (then === "send" && outcome.kind === "ok" && config) {
        if (matterBotCardActions(outcome.card).includes("send")) {
          const sent = await actOnBotCard(config, outcome.card, { action: "send" });
          if (sent.kind === "conflict")
            setNotice({
              revision: sent.card.revision,
              tone: "warning",
              text: gt`This changed. Check it before you act.`,
            });
          else if (sent.kind === "refused")
            setNotice({
              revision: outcome.card.revision,
              tone: "danger",
              text: sent.detail ?? gt`This can't be done now.`,
            });
          else if (sent.kind === "failed")
            setNotice({
              revision: outcome.card.revision,
              tone: "danger",
              text: gt`Couldn't reach the bot's computer. Check the card before you try again.`,
            });
        }
      }
      setSending(false);
    };
    const canSend = can("send");

    const fields = (layout: "inline" | "dialog") => (
      <EmailEditFields
        layout={layout}
        edit={editing}
        update={update}
        supports={supports}
        uploads={uploads}
        fileNote={fileNote}
        disabled={waiting}
        onAddFiles={(picked) => addFiles(editing.session, picked)}
        onRemoveFile={(id) =>
          update({ attachments: editing.attachments.filter((file) => file.id !== id) })
        }
        onDropUpload={(key) => setUploads((prev) => prev.filter((upload) => upload.key !== key))}
      />
    );

    return (
      <>
        <div
          data-mbc-body=""
          data-mbc-form=""
          data-mbc-editor="inline"
          ref={bodyRef}
          onKeyDown={(event) =>
            onDraftEditKey(
              event,
              () => void save("keep"),
              () => void cancel(),
            )
          }
        >
          {fields("inline")}
        </div>
        <CardFooter
          leading={
            <>
              <CardButton
                data-mbc-icon=""
                aria-label={gt`Open in editor`}
                title={gt`Open in editor`}
                disabled={waiting}
                onClick={() => {
                  dialogFocus.current = focusedField(bodyRef.current) ?? {
                    field: "text",
                    caret: "end",
                  };
                  setDialogOpen(true);
                }}
              >
                <Maximize2Icon aria-hidden />
              </CardButton>
              {blocker ? <span data-mbc-hint="">{blocker}</span> : null}
            </>
          }
        >
          <CardButton disabled={waiting} onClick={end}>
            {gt({ context: "button that stops editing a draft" })`Cancel`}
          </CardButton>
          <CardButton
            variant={canSend ? "secondary" : "primary"}
            disabled={!ready}
            busy={busy === "edit" && !sending}
            onClick={() => void save("keep")}
          >
            {gt({ context: "button that saves an edited draft" })`Save`}
          </CardButton>
          {canSend ? (
            <CardButton
              variant="primary"
              disabled={!ready}
              busy={sending}
              onClick={() => void save("send")}
            >
              {sendLabel}
            </CardButton>
          ) : null}
        </CardFooter>
        <DraftEditorDialog
          open={dialogOpen}
          title={editing.subject.trim() || card.title?.trim() || gt`Email draft`}
          description={gt`from ${{ address: payload.from.kind === "agentmail" ? payload.from.address : payload.from.email }}`}
          focus={() => dialogFocus.current}
          onClose={(focus) => {
            // A narrow card edits only in the sheet: closing it ends the edit.
            if (isNarrowCard(bodyRef.current)) {
              void cancel();
              return;
            }
            returnFocus.current = focus;
            setDialogOpen(false);
          }}
          afterClose={() => {
            const back = returnFocus.current;
            returnFocus.current = null;
            const inline = bodyRef.current?.closest("[data-mbc-editor='inline']") ?? null;
            if (inline && focusField(inline, back ?? { field: "text", caret: "end" })) return true;
            return focusEditStart(bodyRef.current);
          }}
          onCancel={end}
          onSave={() => void save("keep")}
          onSend={canSend ? () => void save("send") : null}
          problem={blocker}
          canSave={ready}
          busy={sending ? "send" : busy === "edit" ? "save" : null}
          sendLabel={sendLabel}
        >
          {fields("dialog")}
        </DraftEditorDialog>
      </>
    );
  }

  const menu = can("save_draft") || can("discard");
  const anyAction = menu || can("edit") || can("send") || can("reopen");
  return (
    <>
      {view}
      {can("send") ? <CardSendRules card={card} rules={rules} disabled={waiting} /> : null}
      {anyAction ? (
        <CardFooter
          leading={
            menu ? (
              <Menu>
                <MenuTrigger
                  render={
                    <CardButton data-mbc-icon="" aria-label={gt`More actions`} disabled={waiting} />
                  }
                >
                  <EllipsisIcon aria-hidden />
                </MenuTrigger>
                <MenuPopup align="start">
                  {can("save_draft") ? (
                    <MenuItem onClick={() => void act({ action: "save_draft" })}>
                      {gt`Save as draft in the mailbox`}
                    </MenuItem>
                  ) : null}
                  {can("discard") ? (
                    <MenuItem variant="destructive" onClick={() => void act({ action: "discard" })}>
                      {gt({ context: "button that drops a draft" })`Discard`}
                    </MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            ) : null
          }
        >
          {can("reopen") ? (
            <CardButton
              disabled={waiting}
              busy={busy === "reopen"}
              onClick={() => void act({ action: "reopen" })}
            >
              {gt({ context: "button that opens an expired draft again" })`Reopen`}
            </CardButton>
          ) : null}
          {can("edit") ? (
            <CardButton
              data-mbc-edit-start=""
              disabled={waiting}
              onClick={() => begin({ field: "text", caret: "end" })}
            >
              {gt({ context: "verb, button that edits a draft" })`Edit`}
            </CardButton>
          ) : null}
          {can("send") ? (
            <CardButton
              variant="primary"
              disabled={waiting}
              busy={busy === "send" || sending}
              onClick={() => void act({ action: "send", ...rules.flags })}
            >
              {card.state === "failed"
                ? gt({ context: "button that sends a message again" })`Send again`
                : gt({ context: "verb, button that sends a message" })`Send`}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}

function EmailEditFields({
  layout,
  edit,
  update,
  supports,
  uploads,
  fileNote,
  disabled,
  onAddFiles,
  onRemoveFile,
  onDropUpload,
}: {
  readonly layout: "inline" | "dialog";
  readonly edit: EmailEdit;
  readonly update: (change: Partial<Omit<EmailEdit, "session">>) => void;
  readonly supports: ReturnType<typeof matterBotEmailDraftSupports>;
  readonly uploads: readonly PendingUpload[];
  readonly fileNote: string | null;
  readonly disabled: boolean;
  readonly onAddFiles: (files: readonly File[]) => void;
  readonly onRemoveFile: (id: string) => void;
  readonly onDropUpload: (key: string) => void;
}) {
  const gt = useGT();
  const id = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const fieldId = (field: EmailField) => `${id}-${field}`;
  const reveal = (field: "cc" | "bcc", button: Element) => {
    // The button leaves with the render that shows the field, so find the editor first.
    const editor = button.closest("[data-mbc-editor]");
    flushSync(() => update(field === "cc" ? { showCc: true } : { showBcc: true }));
    focusField(editor, { field, caret: "end" });
  };
  const row = (field: Exclude<EmailField, "text">, label: string, trailing?: ReactNode) => (
    <div data-mbc-input-row="" data-mbc-edit-row={field}>
      <label data-mbc-field-label="" htmlFor={fieldId(field)}>
        {label}
      </label>
      <Input
        nativeInput
        size="sm"
        id={fieldId(field)}
        data-mbc-edit-field={field}
        value={edit[field]}
        onChange={(event) => update({ [field]: event.target.value })}
        readOnly={disabled}
        {...(field === "subject"
          ? { dir: "auto" }
          : { autoComplete: "off", spellCheck: false, dir: "ltr", inputMode: "email" as const })}
      />
      {trailing}
    </div>
  );
  const showCcButton = supports.cc && !edit.showCc;
  const showBccButton = supports.bcc && !edit.showBcc;
  return (
    <>
      <div data-mbc-edit-rows="" data-mns-form={layout === "dialog" ? "" : undefined}>
        {row(
          "to",
          gt({ context: "email recipients" })`To`,
          showCcButton || showBccButton ? (
            <span data-mbc-reveal="">
              {showCcButton ? (
                <button
                  type="button"
                  aria-label={gt`Add Cc recipients`}
                  onClick={(event) => reveal("cc", event.currentTarget)}
                >
                  {gt({ context: "email copy recipients" })`Cc`}
                </button>
              ) : null}
              {showBccButton ? (
                <button
                  type="button"
                  aria-label={gt`Add Bcc recipients`}
                  onClick={(event) => reveal("bcc", event.currentTarget)}
                >
                  {gt({ context: "email blind copy recipients" })`Bcc`}
                </button>
              ) : null}
            </span>
          ) : undefined,
        )}
        {supports.cc && edit.showCc
          ? row("cc", gt({ context: "email copy recipients" })`Cc`)
          : null}
        {supports.bcc && edit.showBcc
          ? row("bcc", gt({ context: "email blind copy recipients" })`Bcc`)
          : null}
        {row("subject", gt({ context: "email subject" })`Subject`)}
      </div>
      <Textarea
        aria-label={gt`Message`}
        data-mbc-edit-field="text"
        value={edit.text}
        onChange={(event) => update({ text: event.target.value })}
        readOnly={disabled}
        rows={layout === "dialog" ? 14 : 6}
        dir="auto"
      />
      {supports.attachments ? (
        <div data-mbc-edit-files="">
          <DraftAttachmentList
            files={edit.attachments}
            uploads={uploads}
            onRemove={onRemoveFile}
            onDropUpload={onDropUpload}
          />
          <div data-mbc-edit-files-bar="">
            <CardButton disabled={disabled} onClick={() => fileInput.current?.click()}>
              <PaperclipIcon aria-hidden />
              {gt`Add files…`}
            </CardButton>
            {fileNote ? (
              <span data-mbc-hint="" role="status">
                {fileNote}
              </span>
            ) : null}
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              tabIndex={-1}
              onChange={(event) => {
                onAddFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
