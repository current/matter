import { useGT } from "gt-react";
import { useState } from "react";

import { Textarea } from "../../../ui/textarea";
import { CardButton, CardFooter, type BotCardViewProps } from "./botCardParts";
import { CardRuleNote, CardSendRules, useSendRules } from "./CardSendRules";

const CHANNEL_NAMES = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
  imessage: "iMessage",
} as const;

/** A chat message (Slack, Telegram, Discord, iMessage) the user reads, edits and sends. */
export function MessageDraftCard({
  card,
  actions,
  busy,
  act,
  environmentId,
}: BotCardViewProps<"message_draft">) {
  const gt = useGT();
  const [editing, setEditing] = useState<string | null>(null);
  const rules = useSendRules(card, environmentId);
  const can = (action: (typeof actions)[number]) => actions.includes(action);
  const waiting = busy !== null;
  const channel = CHANNEL_NAMES[card.payload.channel];
  const where = card.payload.where;

  if (editing !== null) {
    const save = async () => {
      const outcome = await act({ action: "edit", draft: { text: editing } });
      if (outcome.kind === "ok" || outcome.kind === "conflict") setEditing(null);
    };
    return (
      <>
        <div data-mbc-body="" data-mbc-form="">
          <Textarea
            aria-label={gt`Message`}
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            rows={4}
            dir="auto"
          />
        </div>
        <CardFooter>
          <CardButton disabled={waiting} onClick={() => setEditing(null)}>
            {gt({ context: "button that stops editing a draft" })`Cancel`}
          </CardButton>
          <CardButton
            variant="primary"
            disabled={waiting || editing.trim().length === 0}
            busy={busy === "edit"}
            onClick={() => void save()}
          >
            {gt({ context: "button that saves an edited draft" })`Save`}
          </CardButton>
        </CardFooter>
      </>
    );
  }

  const anyAction = can("discard") || can("edit") || can("send") || can("reopen");
  return (
    <>
      <div data-mbc-body="">
        <div data-mbc-text="" dir="auto" data-thread-find-text="true">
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
            <CardButton disabled={waiting} onClick={() => setEditing(card.payload.text)}>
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
