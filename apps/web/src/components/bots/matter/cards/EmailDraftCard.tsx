/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` and `mk-pill` come from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import { useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { useState } from "react";

import { Input } from "../../../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../../ui/menu";
import { Textarea } from "../../../ui/textarea";
import { CardButton, CardField, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardRuleNote, CardSendRules, useSendRules } from "./CardSendRules";

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

/** Addresses typed into one field, split on commas, semicolons and spaces. */
function parseAddressList(text: string): readonly string[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/** An email the user reads, edits in place and sends; Send approves the revision on screen. */
export function EmailDraftCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"email_draft">) {
  const gt = useGT();
  const rules = useSendRules(card, environmentId);
  const { payload } = card;
  const gmail = payload.from.kind === "gmail";
  const [editing, setEditing] = useState<{
    readonly to: string;
    readonly cc: string;
    readonly subject: string;
    readonly text: string;
  } | null>(null);
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null;

  if (editing) {
    const to = parseAddressList(editing.to);
    const cc = gmail ? [] : parseAddressList(editing.cc);
    const problem =
      to.length === 0
        ? gt`Add a recipient.`
        : gmail && to.length > 1
          ? gt`Gmail sends to one recipient.`
          : [...to, ...cc].some((address) => !ADDRESS.test(address))
            ? gt`Check the addresses.`
            : editing.text.trim().length === 0
              ? gt`Write a message.`
              : null;
    const save = async () => {
      const outcome = await act({
        action: "edit",
        draft: { to, cc, subject: editing.subject, text: editing.text },
      });
      // A newer revision from the bot ends the edit: the user reviews it before writing over it.
      if (outcome.kind === "ok" || outcome.kind === "conflict") setEditing(null);
    };
    return (
      <>
        <div data-mbc-body="" data-mbc-form="">
          <label data-mbc-input-row="">
            <span data-mbc-field-label="">{gt({ context: "email recipients" })`To`}</span>
            <Input
              nativeInput
              size="sm"
              value={editing.to}
              onChange={(event) => setEditing({ ...editing, to: event.target.value })}
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
            />
          </label>
          {gmail ? null : (
            <label data-mbc-input-row="">
              <span data-mbc-field-label="">{gt({ context: "email copy recipients" })`Cc`}</span>
              <Input
                nativeInput
                size="sm"
                value={editing.cc}
                onChange={(event) => setEditing({ ...editing, cc: event.target.value })}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
              />
            </label>
          )}
          <label data-mbc-input-row="">
            <span data-mbc-field-label="">{gt`Subject`}</span>
            <Input
              nativeInput
              size="sm"
              value={editing.subject}
              onChange={(event) => setEditing({ ...editing, subject: event.target.value })}
              dir="auto"
            />
          </label>
          <Textarea
            aria-label={gt`Message`}
            value={editing.text}
            onChange={(event) => setEditing({ ...editing, text: event.target.value })}
            rows={6}
            dir="auto"
          />
        </div>
        <CardFooter leading={problem ? <span data-mbc-hint="">{problem}</span> : null}>
          <CardButton disabled={waiting} onClick={() => setEditing(null)}>
            {gt({ context: "button that stops editing a draft" })`Cancel`}
          </CardButton>
          <CardButton
            variant="primary"
            disabled={waiting || problem !== null}
            busy={busy === "edit"}
            onClick={() => void save()}
          >
            {gt({ context: "button that saves an edited draft" })`Save`}
          </CardButton>
        </CardFooter>
      </>
    );
  }

  const menu = can("save_draft") || can("discard");
  const anyAction = menu || can("edit") || can("send") || can("reopen");
  return (
    <>
      <div data-mbc-body="">
        <CardField label={gt({ context: "email recipients" })`To`}>
          <span data-mbc-chips="">
            {payload.to.map((address) => (
              <span key={address} className="mk-chip" dir="ltr">
                {address}
              </span>
            ))}
          </span>
        </CardField>
        {payload.cc.length > 0 ? (
          <CardField label={gt({ context: "email copy recipients" })`Cc`}>
            <span data-mbc-chips="">
              {payload.cc.map((address) => (
                <span key={address} className="mk-chip" dir="ltr">
                  {address}
                </span>
              ))}
            </span>
          </CardField>
        ) : null}
        <CardField label={gt`Subject`}>
          <span dir="auto">{payload.subject || gt`(no subject)`}</span>
        </CardField>
        <div data-mbc-text="" dir="auto" data-thread-find-text="true">
          {payload.text}
        </div>
        <CardRuleNote card={card} environmentId={environmentId} />
      </div>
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
              disabled={waiting}
              onClick={() =>
                setEditing({
                  to: payload.to.join(", "),
                  cc: payload.cc.join(", "),
                  subject: payload.subject,
                  text: payload.text,
                })
              }
            >
              {gt({ context: "verb, button that edits a draft" })`Edit`}
            </CardButton>
          ) : null}
          {can("send") ? (
            <CardButton
              variant="primary"
              disabled={waiting}
              busy={busy === "send"}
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
