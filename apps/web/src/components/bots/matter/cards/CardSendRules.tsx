import { AuthAccessWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotCardRuleOffers,
  type MatterBotCardOf,
  type MatterBotRuleRef,
} from "@t3tools/contracts/matterBotCards";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentScope } from "../../../../state/session";
import { Checkbox } from "../../../ui/checkbox";

type DraftCard = MatterBotCardOf<"email_draft"> | MatterBotCardOf<"message_draft">;

export interface SendRuleChoice {
  readonly alwaysAllow: boolean;
  readonly autoReply: boolean;
}

/** The rules a draft's Send may save, ticked by the user; only an access manager sees them. */
export function useSendRules(card: DraftCard, environmentId: EnvironmentId) {
  const canManage = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const offers = matterBotCardRuleOffers(card);
  const [choice, setChoice] = useState<SendRuleChoice>({ alwaysAllow: false, autoReply: false });
  const shown = {
    alwaysAllow: canManage && offers.alwaysAllow,
    autoReply: canManage && offers.autoReply,
  };
  return {
    shown,
    choice,
    setChoice,
    /** The flags a Send carries: only what is both offered and ticked. */
    flags: {
      ...(shown.alwaysAllow && choice.alwaysAllow ? { alwaysAllow: true } : {}),
      ...(shown.autoReply && choice.autoReply ? { autoReply: true } : {}),
    },
  };
}

/** "Always allow" and "Auto-send replies" ticks above a draft's Send, as an alert's suppression box. */
export function CardSendRules({
  card,
  rules,
  disabled,
}: {
  readonly card: DraftCard;
  readonly rules: ReturnType<typeof useSendRules>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { shown, choice, setChoice } = rules;
  if (!shown.alwaysAllow && !shown.autoReply) return null;
  const recipients =
    card.kind === "email_draft"
      ? [...card.payload.to, ...card.payload.cc]
      : [card.payload.channel === "imessage" ? (card.payload.handle ?? "") : card.payload.where];
  const [first] = recipients;
  const count = recipients.length;
  const allowLabel =
    card.kind === "message_draft" && card.payload.channel !== "imessage"
      ? gt`From now on, send messages to ${{ where: first }} without asking`
      : count > 1
        ? gt`From now on, send to these ${{ count }} addresses without asking`
        : gt`From now on, send to ${{ recipient: first }} without asking`;
  const autoLabel =
    card.kind === "message_draft" && card.payload.channel === "slack" && card.payload.threadTs
      ? gt`From now on, answer new messages in this thread without asking`
      : gt`From now on, answer new messages from ${{ where: card.kind === "message_draft" ? card.payload.where : "" }} without asking`;
  return (
    <div data-mbc-rules="">
      {shown.alwaysAllow ? (
        <label data-mbc-check-row="" data-mbc-rule="">
          <Checkbox
            checked={choice.alwaysAllow}
            disabled={disabled}
            onCheckedChange={(checked) =>
              setChoice((current) => ({ ...current, alwaysAllow: checked === true }))
            }
          />
          <span dir="auto">{allowLabel}</span>
        </label>
      ) : null}
      {shown.autoReply ? (
        <label data-mbc-check-row="" data-mbc-rule="">
          <Checkbox
            checked={choice.autoReply}
            disabled={disabled}
            onCheckedChange={(checked) =>
              setChoice((current) => ({ ...current, autoReply: checked === true }))
            }
          />
          <span dir="auto">{autoLabel}</span>
        </label>
      ) : null}
      {choice.alwaysAllow || choice.autoReply ? (
        <p data-mbc-meta="" data-mbc-rule-note="">
          {gt`You can revoke this in the bot's Settings, under Sends without asking.`}
        </p>
      ) : null}
    </div>
  );
}

/** Opens the bot's Settings, where its rules are listed and revoked. */
function ManageRules({
  card,
  environmentId,
}: {
  readonly card: DraftCard;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  return (
    <Link
      to="/bots/matter/$botId"
      params={{ botId: card.botId }}
      search={{ environmentId, tab: "settings" }}
      hash="bot-sends"
      data-mbc-inline-link=""
    >
      {gt({ context: "link that opens a bot's sending rules" })`Manage…`}
    </Link>
  );
}

/** Under a sent draft: the rule that let it go without a click, or the rules its Send saved. */
export function CardRuleNote({
  card,
  environmentId,
}: {
  readonly card: DraftCard;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const result = card.result;
  const names = (refs: ReadonlyArray<MatterBotRuleRef>) =>
    refs.map((rule) => rule.label).join(", ");
  if (result?.allowedBy?.length)
    return (
      <p data-mbc-meta="" dir="auto">
        {gt`Sent without asking to ${{ labels: names(result.allowedBy) }}`}{" "}
        <ManageRules card={card} environmentId={environmentId} />
      </p>
    );
  if (!result?.savedRules?.length) return null;
  const allowed = result.savedRules.filter((rule) => rule.kind === "send_to");
  const replies = result.savedRules.filter((rule) => rule.kind === "auto_reply");
  return (
    <>
      {allowed.length ? (
        <p data-mbc-meta="" dir="auto">
          {gt`From now on, sends to ${{ labels: names(allowed) }} go without asking`}{" "}
          <ManageRules card={card} environmentId={environmentId} />
        </p>
      ) : null}
      {replies.length ? (
        <p data-mbc-meta="" dir="auto">
          {card.kind === "message_draft" &&
          card.payload.channel === "slack" &&
          card.payload.threadTs
            ? gt`From now on, answers in this thread post without asking`
            : gt`From now on, answers to ${{ labels: names(replies) }} post without asking`}{" "}
          {allowed.length ? null : <ManageRules card={card} environmentId={environmentId} />}
        </p>
      ) : null}
    </>
  );
}
