// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import { ChatCard, ChatCardHeader } from "../rakazo/ChatCard";
import { ChatCardStatus } from "../rakazo/ChatCardStatus";
import { SuccessPop } from "../rakazo/primitives";
import { AppLogo } from "../rakazo/ConnectionCard";
import { ChartCard } from "./ChartCard";
/* oxlint-disable shadcn/no-unknown-classes -- `mk-chip` and `mk-pill` come from the Matter kit stylesheet (matter/kit.css), which loads outside Tailwind. */
import {
  MATTER_BOT_CALENDAR_CONNECT_SERVER,
  matterBotCardActions,
  type EnvironmentId,
  type MatterBotCard as Card,
  type MatterBotCardActionName,
  type MatterBotCardRef,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronRightIcon, ClockIcon, XIcon } from "lucide-react";
import { use, useState } from "react";

import { useMatterApiConfig, type MatterApiConfig } from "../../../../addons/matterApi";
import { endWithoutAnimation, useMatterPresence } from "../../../../lib/matterPresence";
import { observeResize } from "../../../../lib/observeResize";
import { useQuietThreadShell } from "../../../../state/entities";
import { TimelineRowCtx } from "../../../chat/timelineRowContext";
import { MatterLiveText } from "../../../matter/MatterLiveText";
import { cardStatus, KIND_GLYPH, kindLabel, type BotCardViewProps } from "./botCardParts";
import { ChecklistCard } from "./ChecklistCard";
import { ChoiceCard } from "./ChoiceCard";
import { ComparisonCard } from "./ComparisonCard";
import { ConfirmCard } from "./ConfirmCard";
import { ConnectCard } from "./ConnectCard";
import { ContactCard } from "./ContactCard";
import { EmailDraftCard } from "./EmailDraftCard";
import { EventCard } from "./EventCard";
import { FileCard } from "./FileCard";
import { FlightCard } from "./FlightCard";
import { FormCard } from "./FormCard";
import { GameCard } from "./GameCard";
import { ImagesCard } from "./ImagesCard";
import { LinkCard } from "./LinkCard";
import { matterBotCardOfItem, matterBotIdOfChat } from "./matterBotCardEntry";
import { LearnedCard, MemoryCard } from "./MemoryLinesCard";
import { MessageDraftCard } from "./MessageDraftCard";
import { MetricsCard } from "./MetricsCard";
import { PlaceCard } from "./PlaceCard";
import { PlacesCard } from "./PlacesCard";
import { ProductCard } from "./ProductCard";
import { QuoteCard } from "./QuoteCard";
import { RecipeCard } from "./RecipeCard";
import { ReservationCard } from "./ReservationCard";
import { ShipmentCard } from "./ShipmentCard";
import { TableCard } from "./TableCard";
import { TimeSlotsCard } from "./TimeSlotsCard";
import { WeatherCard } from "./WeatherCard";
import { actOnBotCard, useBotCard, type BotCardAction } from "./useBotCard";

/** The bot and host a card in this chat belongs to. */
export function useBotCardHost() {
  const ctx = use(TimelineRowCtx);
  const shell = useQuietThreadShell(ctx.threadRef);
  const environmentId = ctx.threadRef?.environmentId ?? ctx.activeThreadEnvironmentId;
  const config = useMatterApiConfig(environmentId);
  return {
    config,
    environmentId,
    botId: matterBotIdOfChat(ctx.threadRef, shell?.lineage.rootThreadId),
    canOperate: ctx.canOperateThread,
  };
}

/** A card tool's row in the timeline, drawn as its card. */
export function MatterBotCardRow({ item }: { readonly item: OrchestrationV2TurnItem }) {
  const ref = matterBotCardOfItem(item);
  return ref ? <MatterBotCard cardRef={ref} /> : null;
}

function MatterBotCard({ cardRef }: { readonly cardRef: MatterBotCardRef }) {
  const gt = useGT();
  const host = useBotCardHost();
  const { card, load } = useBotCard(host.config, host.botId, cardRef.cardId);
  if (card && host.config && host.botId)
    return (
      <LiveCard
        card={card}
        config={host.config}
        botId={host.botId}
        environmentId={host.environmentId}
        canOperate={host.canOperate}
      />
    );
  const Glyph = KIND_GLYPH[cardRef.kind];
  const note =
    load === "missing"
      ? gt`This card is no longer on the bot's computer.`
      : load === "error" || !host.config || !host.botId
        ? gt`Couldn't load this card.`
        : null;
  return (
    <ChatCard
      role="region"
      data-matter-bot-card=""
      data-kind={cardRef.kind}
      data-load={load}
      aria-label={kindLabel(cardRef.kind, gt)}
      aria-busy={note === null || undefined}
    >
      <ChatCardHeader
        icon={<Glyph className="size-4" aria-hidden />}
        label={kindLabel(cardRef.kind, gt)}
      />
      {note ? <p data-mbc-note="">{note}</p> : <div data-mbc-skeleton="" aria-hidden />}
    </ChatCard>
  );
}

function bindStatusTrackWidth(track: HTMLSpanElement | null) {
  const content = track?.firstElementChild;
  if (!track || !content) return;
  let raf: number | null = null;
  let measured = false;
  const stop = observeResize(content, (entries) => {
    const entry = entries.at(-1);
    const width = entry?.borderBoxSize[0]?.inlineSize ?? entry?.contentRect.width ?? 0;
    if (!(width > 0)) return;
    track.style.width = `${Math.ceil(width)}px`;
    if (!measured) {
      measured = true;
      raf = requestAnimationFrame(() => {
        raf = null;
        track.dataset.animated = "";
      });
    }
  });
  return () => {
    stop();
    if (raf !== null) cancelAnimationFrame(raf);
  };
}

export function LiveCard({
  card,
  config,
  botId,
  environmentId,
  canOperate,
}: {
  readonly card: Card;
  readonly config: MatterApiConfig;
  readonly botId: string;
  readonly environmentId: EnvironmentId;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState<MatterBotCardActionName | null>(null);
  const [notice, setNotice] = useState<{
    readonly revision: number;
    readonly text: string;
    readonly tone: "warning" | "danger";
  } | null>(null);
  const actions = canOperate && card.state !== "sending" ? matterBotCardActions(card) : [];
  const act = async (action: BotCardAction) => {
    setBusy(action.action);
    setNotice(null);
    const outcome = await actOnBotCard(config, card, action);
    setBusy(null);
    if (outcome.kind === "conflict")
      setNotice({
        revision: outcome.card.revision,
        tone: "warning",
        text: gt`This changed. Check it before you act.`,
      });
    else if (outcome.kind === "refused")
      setNotice({
        revision: card.revision,
        tone: "danger",
        text: outcome.detail ?? gt`This can't be done now.`,
      });
    else if (outcome.kind === "failed")
      setNotice({
        revision: card.revision,
        tone: "danger",
        text: gt`Couldn't reach the bot's computer. Check the card before you try again.`,
      });
    return outcome;
  };
  const status = cardStatus(card, gt);
  const success = status?.tone === "success";
  const statusPresence = useMatterPresence(status && !success ? [status] : [], () => "status");
  // A calendar request reads as the same family as the time and event cards that follow it.
  const calendar =
    card.kind === "connect" &&
    card.payload.server.trim().toLowerCase() === MATTER_BOT_CALENDAR_CONNECT_SERVER;
  const Glyph = calendar ? KIND_GLYPH.event : KIND_GLYPH[card.kind];
  const title = card.title?.trim() || defaultTitle(card, gt) || kindLabel(card.kind, gt);
  const error = card.state === "failed" ? card.result?.error : undefined;
  // A notice belongs to the revision it was about; a newer one from the bot replaces it.
  const shownNotice = notice && notice.revision >= card.revision ? notice : null;
  const props = { actions, busy, act, botId, environmentId };
  const frame = (
    <ChatCard
      role="region"
      data-matter-bot-card=""
      data-kind={card.kind}
      data-state={card.state}
      aria-label={`${kindLabel(card.kind, gt)}: ${title}`}
      aria-busy={busy !== null || card.state === "sending" || undefined}
    >
      <header data-mbc-header="">
        {card.kind === "connect" && !calendar ? (
          <AppLogo name={card.payload.server} />
        ) : (
          <span data-mbc-glyph="" aria-hidden>
            <Glyph />
          </span>
        )}
        <span data-mbc-heading="">
          <span data-mbc-title="" dir="auto">
            {title}
          </span>
          {subtitle(card, gt) ? (
            <span data-mbc-subtitle="" dir="auto">
              {subtitle(card, gt)}
            </span>
          ) : null}
        </span>
        {statusPresence.entries.map(({ key, item, phase }) => (
          <span
            key={key}
            className="mk-pill"
            data-dot=""
            data-mbc-status=""
            data-tone={item.tone}
            data-matter-status={card.state}
            data-presence={phase === "steady" ? undefined : phase}
            ref={(el) => {
              if (phase === "enter" || phase === "exit") {
                endWithoutAnimation(el, phase === "enter" ? "mbc-pill-in" : "mbc-pill-out", () =>
                  phase === "enter" ? statusPresence.entered(key) : statusPresence.exited(key),
                );
              }
            }}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (phase === "enter" && event.animationName === "mbc-pill-in")
                statusPresence.entered(key);
              else if (phase === "exit" && event.animationName === "mbc-pill-out")
                statusPresence.exited(key);
            }}
          >
            <span data-mbc-status-track="" ref={bindStatusTrackWidth}>
              <MatterLiveText
                data-mbc-status-text=""
                text={item.label}
                live={card.state === "sending" && phase !== "exit"}
                hold={phase === "exit"}
              />
            </span>
          </span>
        ))}
      </header>
      {error ? (
        <p data-mbc-notice="danger" role="status">
          {card.kind === "confirm"
            ? error.message
            : card.kind === "event"
              ? error.uncertain
                ? gt`The calendar may already have it. Check before you add it again.`
                : gt`Couldn't add: ${{ reason: error.message }}`
              : error.uncertain
                ? gt`This may have gone out. Check before you send it again.`
                : gt`Couldn't send: ${{ reason: error.message }}`}
        </p>
      ) : null}
      {shownNotice ? (
        <p data-mbc-notice={shownNotice.tone} role="status">
          {shownNotice.text}
        </p>
      ) : null}
      <CardBody card={card} {...props} />
      {success &&
      card.kind !== "confirm" &&
      card.kind !== "choice" &&
      !(
        card.result?.action === "submit" &&
        (card.kind === "places" || card.kind === "product" || card.kind === "comparison")
      ) ? (
        <ChatCardStatus className="mt-1">
          <SuccessPop label={status.label} />
        </ChatCardStatus>
      ) : null}
    </ChatCard>
  );
  if (
    (card.kind !== "confirm" && card.kind !== "choice") ||
    (card.state !== "done" && card.state !== "dismissed" && card.state !== "expired")
  )
    return frame;

  const { result } = card;
  const expired = card.state === "expired";
  const denied = result?.action === "cancel" || card.state === "dismissed";
  const Icon = expired ? ClockIcon : denied ? XIcon : CheckIcon;
  let label = status?.label ?? title;
  if (!expired && card.kind === "confirm") {
    if (result?.action === "cancel") label = gt({ context: "permission state" })`Denied`;
    else if (result?.action === "confirm") label = gt({ context: "permission state" })`Allowed`;
  } else if (card.kind === "choice" && card.state === "done" && result?.action === "submit") {
    const answers = card.payload.options
      .filter((option) => result.ids?.includes(option.id))
      .map((option) => option.label);
    if (result.other) answers.push(result.other);
    label = answers.join(", ") || label;
  }
  return (
    <details key={card.revision} data-mbc-settled="">
      <summary>
        {success ? (
          <SuccessPop label={label} />
        ) : (
          <>
            <Icon aria-hidden />
            <span dir="auto">{label}</span>
          </>
        )}
        <ChevronRightIcon aria-hidden />
      </summary>
      {frame}
    </details>
  );
}

function defaultTitle(card: Card, gt: ReturnType<typeof useGT>): string | null {
  switch (card.kind) {
    case "link":
      return card.payload.siteName ?? null;
    case "connect": {
      const server = card.payload.server;
      return server.trim().toLowerCase() === MATTER_BOT_CALENDAR_CONNECT_SERVER
        ? gt`Connect your calendar`
        : gt`Connect ${{ server }}`;
    }
    case "weather":
      return card.payload.place;
    case "place":
    case "contact":
    case "recipe":
    case "reservation":
      return card.payload.name;
    case "quote":
      return card.payload.name ?? card.payload.symbol;
    case "game": {
      const [away, home] = card.payload.teams;
      return away && home
        ? gt({
            context: "a game's two teams, the visitors first",
          })`${{ away: away.name }} at ${{ home: home.name }}`
        : null;
    }
    case "shipment":
      return card.payload.item ?? card.payload.carrier ?? null;
    case "flight": {
      const { legs } = card.payload;
      const [first] = legs;
      if (!first) return null;
      return legs.length === 1
        ? [first.airline, first.flightNumber].filter(Boolean).join(" ")
        : `${first.from.airport} → ${legs.at(-1)?.to.airport ?? first.to.airport}`;
    }
    default:
      return null;
  }
}

function subtitle(card: Card, gt: ReturnType<typeof useGT>): string | null {
  switch (card.kind) {
    case "email_draft": {
      const from = card.payload.from;
      return gt`from ${{ address: from.kind === "agentmail" ? from.address : from.email }}`;
    }
    case "message_draft":
      return card.payload.where;
    case "weather": {
      const { source, observedAt } = card.payload;
      const at = observedAt ? new Date(observedAt) : null;
      const time =
        at && !Number.isNaN(at.getTime())
          ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at)
          : null;
      return (
        [source, time ? gt({ context: "when weather was observed" })`as of ${{ time }}` : null]
          .filter(Boolean)
          .join(" · ") || null
      );
    }
    case "contact":
      return (
        [card.payload.role, card.payload.company ?? card.payload.org].filter(Boolean).join(" · ") ||
        null
      );
    case "flight":
      return card.payload.passenger ?? null;
    case "chart":
    case "plot":
    case "metrics":
      return card.payload.caption ?? null;
    case "quote":
      return (
        [card.payload.name ? card.payload.symbol : null, card.payload.exchange]
          .filter(Boolean)
          .join(" · ") || null
      );
    case "game":
      return card.payload.league ?? null;
    case "reservation":
      return reservationTypeLabel(card.payload.type, gt);
    case "learned": {
      const lines = card.payload.items.length + (card.payload.more ?? 0);
      const left = card.payload.items.filter((item) => item.state === "open").length;
      if (left > 0 && left < card.payload.items.length)
        return gt({ context: "memory lines the user has not kept or forgotten yet" })`${{
          count: left,
        }} left to review`;
      return lines === 1
        ? gt({ context: "what memory upkeep did" })`1 line from memory upkeep`
        : gt({ context: "what memory upkeep did" })`${{ count: lines }} lines from memory upkeep`;
    }
    case "memory":
      return card.payload.query.trim() ? `“${card.payload.query.trim()}”` : null;
    default:
      return null;
  }
}

function reservationTypeLabel(
  type: Extract<Card, { kind: "reservation" }>["payload"]["type"],
  gt: ReturnType<typeof useGT>,
): string | null {
  switch (type) {
    case "restaurant":
      return gt({ context: "a restaurant booking" })`Table reservation`;
    case "hotel":
      return gt({ context: "a hotel booking" })`Hotel stay`;
    case "car":
      return gt`Rental car`;
    case "event":
      return gt({ context: "a booking for a show or game" })`Tickets`;
    case "activity":
      return gt({ context: "a booked tour or class" })`Activity`;
    case "other":
      return null;
  }
}

type ShellProps = Omit<BotCardViewProps<Card["kind"]>, "card">;

function CardBody({ card, ...props }: { readonly card: Card } & ShellProps) {
  switch (card.kind) {
    case "email_draft":
      return <EmailDraftCard card={card} {...props} />;
    case "message_draft":
      return <MessageDraftCard card={card} {...props} />;
    case "choice":
      return <ChoiceCard card={card} {...props} />;
    case "form":
      return <FormCard card={card} {...props} />;
    case "confirm":
      return <ConfirmCard card={card} {...props} />;
    case "event":
      return <EventCard card={card} {...props} />;
    case "table":
      return <TableCard card={card} {...props} />;
    case "link":
      return <LinkCard card={card} {...props} />;
    case "file":
      return <FileCard card={card} {...props} />;
    case "checklist":
      return <ChecklistCard card={card} {...props} />;
    case "connect":
      return <ConnectCard card={card} {...props} />;
    case "weather":
      return <WeatherCard card={card} {...props} />;
    case "place":
      return <PlaceCard card={card} {...props} />;
    case "product":
      return <ProductCard card={card} {...props} />;
    case "shipment":
      return <ShipmentCard card={card} {...props} />;
    case "flight":
      return <FlightCard card={card} {...props} />;
    case "contact":
      return <ContactCard card={card} {...props} />;
    case "time_slots":
      return <TimeSlotsCard card={card} {...props} />;
    case "chart":
    case "plot":
      return <ChartCard card={card} {...props} />;
    case "metrics":
      return <MetricsCard card={card} {...props} />;
    case "comparison":
      return <ComparisonCard card={card} {...props} />;
    case "places":
      return <PlacesCard card={card} {...props} />;
    case "quote":
      return <QuoteCard card={card} {...props} />;
    case "game":
      return <GameCard card={card} {...props} />;
    case "images":
      return <ImagesCard card={card} {...props} />;
    case "recipe":
      return <RecipeCard card={card} {...props} />;
    case "reservation":
      return <ReservationCard card={card} {...props} />;
    case "learned":
      return <LearnedCard card={card} {...props} />;
    case "memory":
      return <MemoryCard card={card} {...props} />;
  }
}
