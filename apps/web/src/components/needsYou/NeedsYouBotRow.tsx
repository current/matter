import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import { Link, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { BotAvatar } from "../bots/BotAvatarRenderer";
import { CardFooterExtra, kindLabel } from "../bots/matter/cards/botCardParts";
import { LiveCard } from "../bots/matter/cards/MatterBotCard";
import type { BotInboxItem } from "../bots/matter/inbox/botInbox";
import { botInboxChatLink, botInboxItemTitle } from "../bots/matter/inbox/botInboxMeta";
import { matterBotLink } from "../bots/matter/matterBotHosts";
import { Button } from "../ui/button";
import { NeedsYouActions, NeedsYouItem, SnoozeButton, snoozeLabel } from "./NeedsYouItem";
import { NeedsYouApproval, NeedsYouQuestion } from "./NeedsYouRequest";

type Gt = ReturnType<typeof useGT>;

function itemKind(item: BotInboxItem, gt: Gt): string {
  switch (item.kind) {
    case "card":
      return item.card.state === "failed" ? gt`Not sent` : kindLabel(item.card.kind, gt);
    case "approval":
      return gt`Approval`;
    case "question":
      return gt`Question`;
    case "signin":
      return gt`Sign-in`;
  }
}

function itemDetail(item: BotInboxItem): string | null {
  if (item.kind === "approval") return item.approval.detail ?? item.approval.reason ?? null;
  // Main's title is the bot's own name, already on the row.
  if (item.kind === "question" && item.chatTitle !== item.bot.name) return item.chatTitle || null;
  return null;
}

/** A bot's card, approval, question or browser sign-in. */
export function NeedsYouBotRow({
  item,
  nowMs,
  selected,
  canOperate,
  config,
  onSelect,
  onSnooze,
}: {
  readonly item: BotInboxItem;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly canOperate: boolean;
  readonly config: Parameters<typeof LiveCard>[0]["config"] | null;
  readonly onSelect: () => void;
  readonly onSnooze: (until: string | null) => void;
}) {
  const gt = useGT();
  const failed = item.kind === "card" && item.card.state === "failed";
  return (
    <NeedsYouItem
      id={item.id}
      lead={<BotAvatar bot={item.bot} size={28} activity={item.bot.status} />}
      name={item.bot.name}
      host={item.bot.hostLabel ?? null}
      age={
        item.snoozedUntil
          ? gt`Until ${{ time: snoozeLabel(item.snoozedUntil, nowMs) }}`
          : item.kind === "signin"
            ? ""
            : compactAge(item.createdAt, nowMs)
      }
      title={botInboxItemTitle(item, gt)}
      kind={itemKind(item, gt)}
      tone={failed ? "danger" : item.kind === "signin" ? "warning" : undefined}
      detail={itemDetail(item)}
      mono={item.kind === "approval" && item.approval.detail !== undefined}
      selected={selected}
      parked={item.snoozedUntil !== null}
      onSelect={onSelect}
    >
      <BotDetail item={item} canOperate={canOperate} config={config} onSnooze={onSnooze} />
    </NeedsYouItem>
  );
}

function BotDetail({
  item,
  canOperate,
  config,
  onSnooze,
}: Pick<Parameters<typeof NeedsYouBotRow>[0], "item" | "canOperate" | "config" | "onSnooze">) {
  const gt = useGT();
  const navigate = useNavigate();
  const utilities = <Utilities item={item} onSnooze={onSnooze} />;
  switch (item.kind) {
    case "card":
      return (
        <>
          {/* A card's own footer takes Open in chat and Snooze, so the row keeps one bar. */}
          <CardFooterExtra value={<Utilities item={item} onSnooze={onSnooze} card />}>
            {config ? (
              <div data-mbi-card="">
                <LiveCard
                  card={item.card}
                  config={config}
                  botId={item.botId}
                  environmentId={item.environmentId}
                  canOperate={canOperate}
                />
              </div>
            ) : null}
          </CardFooterExtra>
          <NeedsYouActions>{utilities}</NeedsYouActions>
        </>
      );
    case "approval":
      return (
        <NeedsYouApproval
          key={item.key}
          environmentId={item.environmentId}
          threadId={item.threadId}
          approval={item.approval}
          canOperate={canOperate}
          note={
            item.chatTitle !== item.bot.name
              ? gt`Asked in ${{ chat: item.chatTitle || gt`a chat` }}`
              : null
          }
          utilities={utilities}
        />
      );
    case "question":
      return (
        <NeedsYouQuestion
          key={item.key}
          environmentId={item.environmentId}
          threadId={item.threadId}
          input={item.input}
          titled
          canOperate={canOperate}
          utilities={utilities}
        />
      );
    case "signin":
      return (
        <>
          <div data-mbi-body="">
            <p data-mbi-reason="">
              {gt`${{ name: item.bot.name }}'s browser waits for you to sign in to ${{ site: item.site }}. Its work is paused until then.`}
            </p>
          </div>
          <NeedsYouActions>
            {utilities}
            <Button
              variant="default"
              size="sm"
              data-mbi-primary=""
              onClick={() => void navigate(matterBotLink(item.bot, "computer"))}
            >
              {gt`Sign in…`}
            </Button>
          </NeedsYouActions>
        </>
      );
  }
}

/** Open in chat and Snooze (or Wake), as push buttons or, inside a card's footer, as its buttons. */
function Utilities({
  item,
  onSnooze,
  card = false,
}: {
  readonly item: BotInboxItem;
  readonly onSnooze: (until: string | null) => void;
  readonly card?: boolean;
}) {
  const gt = useGT();
  const link = botInboxChatLink(item);
  return (
    <>
      {card ? (
        <Link {...link} data-mbc-button="secondary">
          {gt`Open in chat`}
        </Link>
      ) : (
        <Button variant="outline" size="sm" render={<Link {...link} />}>
          {gt`Open in chat`}
        </Button>
      )}
      <SnoozeButton snoozed={item.snoozedUntil !== null} onSnooze={onSnooze} card={card} />
    </>
  );
}
