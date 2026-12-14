import { matterBotCardActions } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Maximize2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useMatterApiConfig } from "../../../../addons/matterApi";
import { Textarea } from "../../../ui/textarea";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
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
import { actOnBotCard } from "./useBotCard";

const CHANNEL_NAMES = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  imessage: "iMessage",
} as const;

interface Notice {
  readonly revision: number;
  readonly tone: "warning" | "danger";
  readonly text: string;
}

/** A chat message (Slack, Telegram, Discord, iMessage) the user reads, edits and sends. */
export function MessageDraftCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"message_draft">) {
  const gt = useGT();
  const config = useMatterApiConfig(environmentId);
  const [editing, setEditing] = useState<string | null>(null);
  const rules = useSendRules(card, environmentId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dialogFocus = useRef<FieldFocus>({ field: "text", caret: "end" });
  const returnFocus = useRef<FieldFocus | null>(null);
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null || sending;
  const editable = can("edit") && !waiting;
  const channel = CHANNEL_NAMES[card.payload.channel];
  const where = card.payload.where;
  const shownNotice = notice && notice.revision >= card.revision ? notice : null;
  const sendLabel =
    card.state === "failed"
      ? gt({ context: "button that sends a message again" })`Send again`
      : gt({ context: "verb, button that sends a message" })`Send`;

  const begin = (focus: FieldFocus) => {
    if (!editable) return;
    setNotice(null);
    if (isNarrowCard(bodyRef.current)) {
      dialogFocus.current = focus;
      setEditing(card.payload.text);
      setDialogOpen(true);
      return;
    }
    flushSync(() => setEditing(card.payload.text));
    focusField(bodyRef.current, focus);
    revealCardFooter(bodyRef.current);
  };

  const end = () => {
    flushSync(() => {
      setEditing(null);
      setDialogOpen(false);
    });
    focusEditStart(bodyRef.current);
  };

  /** Esc and closing the narrow sheet ask before an unsaved change is lost. */
  const cancel = async () => {
    if (
      editing !== null &&
      editing !== card.payload.text &&
      !(await confirmDiscardEdit(
        gt`Discard your changes to this message?`,
        gt({ context: "button that drops unsaved changes" })`Discard`,
      ))
    )
      return;
    end();
  };

  if (editing !== null) {
    const ready = editing.trim().length > 0 && !waiting;
    const canSend = can("send");
    const save = async (then: "keep" | "send") => {
      if (!ready) return;
      if (then === "send") setSending(true);
      const outcome = await act({ action: "edit", draft: { text: editing } });
      // A newer revision from the bot ends the edit: the user reviews it before writing over it.
      if (outcome.kind === "ok" || outcome.kind === "conflict") end();
      if (
        then === "send" &&
        outcome.kind === "ok" &&
        config &&
        matterBotCardActions(outcome.card).includes("send")
      ) {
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
      setSending(false);
    };
    const field = (layout: "inline" | "dialog") => (
      <Textarea
        aria-label={gt`Message`}
        data-mbc-edit-field="text"
        value={editing}
        onChange={(event) => setEditing(event.target.value)}
        readOnly={waiting}
        rows={layout === "dialog" ? 14 : 4}
        dir="auto"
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
          {field("inline")}
          <p data-mbc-meta="" dir="auto">{gt`To ${{ where }} on ${{ channel }}`}</p>
        </div>
        <CardFooter
          leading={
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
          title={gt`Message draft`}
          description={gt`To ${{ where }} on ${{ channel }}`}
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
          problem={editing.trim().length === 0 ? gt`Write a message.` : null}
          canSave={ready}
          busy={sending ? "send" : busy === "edit" ? "save" : null}
          sendLabel={sendLabel}
        >
          {field("dialog")}
        </DraftEditorDialog>
      </>
    );
  }

  const anyAction = can("discard") || can("edit") || can("send") || can("reopen");
  return (
    <>
      <div data-mbc-body="" ref={bodyRef}>
        {shownNotice ? (
          <p data-mbc-notice={shownNotice.tone} role="status">
            {shownNotice.text}
          </p>
        ) : null}
        <div
          data-mbc-text=""
          dir="auto"
          data-thread-find-text="true"
          data-mbc-editable={editable || undefined}
          onClick={(event) => {
            if (isEditClick(event)) begin({ field: "text", caret: caretOffsetAt(event) });
          }}
        >
          {card.payload.text}
        </div>
        <p data-mbc-meta="" dir="auto">{gt`To ${{ where }} on ${{ channel }}`}</p>
        <CardRuleNote card={card} environmentId={environmentId} />
      </div>
      {can("send") ? <CardSendRules card={card} rules={rules} disabled={waiting} /> : null}
      {anyAction ? (
        <CardFooter
          leading={
            can("discard") ? (
              <CardButton
                variant="quiet"
                disabled={waiting}
                busy={busy === "discard"}
                onClick={() => void act({ action: "discard" })}
              >
                {gt({ context: "button that drops a draft" })`Discard`}
              </CardButton>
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
              {sendLabel}
            </CardButton>
          ) : null}
        </CardFooter>
      ) : null}
    </>
  );
}
