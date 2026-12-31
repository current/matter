// Adapted from Rakazo for Matter. Apache-2.0, see matter/NOTICE.
import Animated, { ZoomIn } from "react-native-reanimated";
import { ChartCard } from "./ChartCard";
import {
  matterBotCardStatus,
  type BotCardAction,
  type BotCardActOutcome,
} from "@t3tools/client-runtime/matter/bot-cards";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotCardActions,
  type MatterBotCard as Card,
  type MatterBotCardActionName,
  type MatterBotCardKind,
  type MatterBotCardRef,
} from "@t3tools/contracts/matterBotCards";
import { connectCardTarget } from "@t3tools/shared/matterBotConnections";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { actOnBotCard, useBotCard } from "../../../api/matterBotCards";
import { errorHaptic, successHaptic } from "../../../ui/haptics";
import { DisclosureChevron, useAccessibilityLines } from "../../DisclosureChevron";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import { MatterColors } from "../../../ui/tokens";
import { useBotChat } from "../../bot/BotChatContext";
import { CardHeader, CardSurface } from "../cardSurface";
import { useOperateAccess } from "../operateAccess";
import {
  CardButtons,
  cardActNotice,
  CardNotice,
  KIND_SYMBOL,
  kindLabel,
  kindTone,
  StatusPill,
  statusLabel,
  type BotCardViewProps,
  type CardActNotice as Notice,
  keepPhrases,
  keepTogether,
  META_SEPARATOR,
} from "./botCardParts";
import {
  ChecklistCard,
  ConfirmCard,
  ConnectCard,
  EventCard,
  FormCard,
  ChoiceCard,
  TimeSlotsCard,
} from "./AskCards";
import { EmailDraftCard, MessageDraftCard } from "./DraftCards";
import { ComparisonCard, PlaceCard, PlacesCard, ProductCard } from "./PickCards";
import {
  ContactCard,
  FileCard,
  FlightCard,
  GameCard,
  ImagesCard,
  LinkCard,
  MetricsCard,
  QuoteCard,
  RecipeCard,
  ReservationCard,
  ShipmentCard,
  TableCard,
  WeatherCard,
} from "./ResultCards";

type Gt = ReturnType<typeof useGT>;

/** A card a bot's tool placed in its chat, live from the bot's machine. */
export function BotCard(props: {
  readonly cardRef: MatterBotCardRef;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const bot = useBotChat();
  const { card, load } = useBotCard(props.environmentId, bot?.id ?? null, props.cardRef.cardId);
  if (card) return <LiveCard card={card} environmentId={props.environmentId} />;
  if (load === "missing") return null;
  const note = load === "error" || bot === null ? gt`Couldn’t load this card.` : null;
  return (
    <CardSurface style={styles.card} accessibilityLabel={kindLabel(props.cardRef.kind, gt)}>
      <CardHeader
        symbol={KIND_SYMBOL[props.cardRef.kind]}
        tone={kindTone(props.cardRef.kind)}
        title={kindLabel(props.cardRef.kind, gt)}
      />
      {note ? (
        <MText variant="footnote" color="secondaryInk">
          {note}
        </MText>
      ) : (
        <View style={styles.loading}>
          <ActivityIndicator />
        </View>
      )}
    </CardSurface>
  );
}

function LiveCard({
  card,
  environmentId,
}: {
  readonly card: Card;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const access = useOperateAccess(environmentId);
  const [busy, setBusy] = useState<MatterBotCardActionName | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const actions =
    access === "granted" && card.state !== "sending" ? matterBotCardActions(card) : [];
  const act = async (action: BotCardAction): Promise<BotCardActOutcome> => {
    setBusy(action.action);
    setNotice(null);
    const outcome = await actOnBotCard(environmentId, card, action);
    setBusy(null);
    if (outcome.kind === "ok" && outcome.card.state !== "failed") {
      if (action.action === "send" || action.action === "submit" || action.action === "confirm")
        successHaptic();
    } else errorHaptic();
    const next = cardActNotice(outcome, card.revision, gt);
    if (next) setNotice(next);
    return outcome;
  };
  const status = matterBotCardStatus(card);
  const title = card.title?.trim() || defaultTitle(card, gt) || kindLabel(card.kind, gt);
  const error = card.state === "failed" ? card.result?.error : undefined;
  // A notice belongs to the revision it was about; a newer one from the bot replaces it.
  const shownNotice = notice && notice.revision >= card.revision ? notice : null;
  const props = { actions, busy, act, environmentId };
  const frame = (
    <CardSurface style={styles.card} accessibilityLabel={`${kindLabel(card.kind, gt)}: ${title}`}>
      <CardHeader
        symbol={
          card.kind === "message_draft"
            ? CHANNEL_SYMBOL[card.payload.channel]
            : KIND_SYMBOL[card.kind]
        }
        tone={kindTone(card.kind)}
        title={title}
        caption={subtitle(card, gt)}
        trailing={
          // A pick of a product, place or column is marked on the item itself.
          status &&
          status.tone !== "success" &&
          !(status.key === "picked" && ITEM_PICKED.has(card.kind)) ? (
            <StatusPill label={statusLabel(status.key, gt)} tone={status.tone} />
          ) : null
        }
      />
      {error ? (
        <CardNotice tone="danger">
          {card.kind === "confirm"
            ? error.message
            : card.kind === "event"
              ? error.uncertain
                ? gt`The calendar may already have it. Check before you add it again.`
                : gt`Couldn’t add: ${{ reason: error.message }}`
              : card.result?.action === "save_draft"
                ? error.uncertain
                  ? gt`The draft may already be in the mailbox. Check before you save it again.`
                  : gt`Couldn’t save the draft: ${{ reason: error.message }}`
                : error.uncertain
                  ? gt`This may have gone out. Check before you send it again.`
                  : gt`Couldn’t send: ${{ reason: error.message }}`}
        </CardNotice>
      ) : null}
      {shownNotice ? <CardNotice tone={shownNotice.tone}>{shownNotice.text}</CardNotice> : null}
      <CardBody card={card} {...props} />
      {status?.tone === "success" &&
      card.kind !== "confirm" &&
      card.kind !== "choice" &&
      !ITEM_PICKED.has(card.kind) ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SuccessPop />
          <MText variant="subheadline" weight="500">
            {card.kind === "connect" && status.key === "confirmed"
              ? gt`Connected`
              : statusLabel(status.key, gt)}
          </MText>
        </View>
      ) : null}
    </CardSurface>
  );
  if (
    (card.kind !== "confirm" && card.kind !== "choice") ||
    (card.state !== "done" && card.state !== "dismissed" && card.state !== "expired")
  )
    return frame;
  return (
    <SettledReceipt
      key={card.revision}
      card={card}
      fallback={status ? statusLabel(status.key, gt) : title}
    >
      {frame}
    </SettledReceipt>
  );
}

const popIn = ZoomIn.duration(300);
function SuccessPop() {
  return (
    <Animated.View entering={popIn}>
      <MSymbol name="checkmark.circle.fill" size={22} tintColor={MatterColors.green} />
    </Animated.View>
  );
}

function SettledReceipt({
  card,
  fallback,
  children,
}: {
  readonly card: Extract<Card, { kind: "confirm" | "choice" }>;
  readonly fallback: string;
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const lines = useAccessibilityLines();
  const { result } = card;
  const expired = card.state === "expired";
  const denied = result?.action === "cancel" || card.state === "dismissed";
  let label = fallback;
  if (card.kind === "confirm" && !expired) {
    if (result?.action === "cancel")
      label = gt({ context: "a settled approval the user denied" })`Denied`;
    else if (result?.action === "confirm") label = gt`Allowed`;
  } else if (card.kind === "choice" && card.state === "done" && result?.action === "submit") {
    const answers = card.payload.options
      .filter((option) => result.ids?.includes(option.id))
      .map((option) => option.label);
    if (result.other) answers.push(result.other);
    label = answers.join(", ") || fallback;
  }
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={({ pressed }) => [styles.receipt, { opacity: pressed ? 0.55 : 1 }]}
      >
        {!expired && !denied ? (
          <SuccessPop />
        ) : (
          <MSymbol
            name={expired ? "clock" : "xmark"}
            size={14}
            weight="semibold"
            color="secondaryInk"
          />
        )}
        <MText
          variant="subheadline"
          weight="500"
          numberOfLines={lines}
          color="secondaryInk"
          style={styles.answer}
        >
          {label}
        </MText>
        <DisclosureChevron open={expanded} />
      </Pressable>
      {expanded ? children : null}
    </View>
  );
}

function defaultTitle(card: Card, gt: Gt): string | null {
  switch (card.kind) {
    case "link":
      return card.payload.title ?? card.payload.siteName ?? null;
    case "connect": {
      const { server } = card.payload;
      return connectCardTarget(server).kind === "calendar"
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

/** A message draft wears its channel's glyph. */
const CHANNEL_SYMBOL: Record<
  Extract<Card, { kind: "message_draft" }>["payload"]["channel"],
  SFSymbol
> = {
  slack: "number",
  telegram: "paperplane",
  discord: "bubble.left.and.bubble.right",
  imessage: "message",
};

const ITEM_PICKED: ReadonlySet<MatterBotCardKind> = new Set(["product", "places", "comparison"]);

function subtitle(card: Card, gt: Gt): string | null {
  switch (card.kind) {
    case "email_draft": {
      const from = card.payload.from;
      return gt`From ${{ address: from.kind === "agentmail" ? from.address : from.email }}`;
    }
    case "message_draft":
      return card.payload.where;
    case "weather": {
      const { source, observedAt } = card.payload;
      const at = observedAt ? new Date(observedAt) : null;
      const time =
        at && !Number.isNaN(at.getTime())
          ? at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
          : null;
      return (
        [source, time ? gt({ context: "when weather was observed" })`as of ${{ time }}` : null]
          .filter(Boolean)
          .map(keepTogether)
          .join(META_SEPARATOR) || null
      );
    }
    case "contact":
      return (
        [card.payload.role, card.payload.company ?? card.payload.org]
          .filter(Boolean)
          .map(keepTogether)
          .join(META_SEPARATOR) || null
      );
    case "flight":
      return card.payload.passenger ?? null;
    case "chart":
    case "plot":
    case "metrics":
      return card.payload.caption ? keepPhrases(card.payload.caption) : null;
    case "quote":
      return (
        [card.payload.name ? card.payload.symbol : null, card.payload.exchange]
          .filter(Boolean)
          .map(keepTogether)
          .join(META_SEPARATOR) || null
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
  gt: Gt,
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
    case "learned":
    case "memory":
      return <MemoryLines card={card} {...props} />;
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
  }
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 0.5,
    borderColor: MatterColors.separator,
    paddingVertical: 16,
    paddingHorizontal: 16,
    boxShadow: "0px 3px 10px rgba(0, 0, 0, 0.05)",
  },
  receipt: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    minHeight: 44,
    maxWidth: "100%",
    gap: 8,
    paddingHorizontal: 8,
  },
  answer: { flexShrink: 1 },
  loading: { minHeight: 44, alignItems: "flex-start", justifyContent: "center" },
});

function MemoryLines({ card, actions, busy, act }: BotCardViewProps<"memory" | "learned">) {
  const gt = useGT();
  const [pending, setPending] = useState<string | null>(null);
  const more = card.kind === "learned" ? card.payload.more : undefined;
  const dismiss = actions.includes("dismiss") && {
    key: "dismiss",
    title: gt`Dismiss`,
    variant: "plain" as const,
    disabled: busy !== null,
    loading: busy === "dismiss",
    onPress: () => void act({ action: "dismiss" }),
  };
  const single = card.payload.items.length === 1;
  return (
    <View style={{ gap: 16 }}>
      {card.payload.items.map((item) => {
        const open = item.state === "open";
        const run = async (action: "keep" | "forget" | "undo") => {
          setPending(item.id);
          await act({ action, ids: [item.id] });
          setPending(null);
        };
        const label = open
          ? null
          : item.state === "kept"
            ? gt({ context: "a memory line the user kept" })`Kept`
            : item.state === "forgotten"
              ? gt({ context: "a memory line the user removed" })`Forgotten`
              : gt({
                  context: "a memory line that was edited or removed elsewhere",
                })`No longer there`;
        return (
          <View key={item.id} style={{ gap: 6 }}>
            <MText selectable>{item.line}</MText>
            {item.previous ? (
              <MText variant="footnote" color="secondaryInk">
                {gt`Previous`} · {item.previous}
              </MText>
            ) : null}
            <MText variant="footnote" color="secondaryInk">
              {[item.path.startsWith("message/") ? gt`Chat message` : item.path, label]
                .filter(Boolean)
                .join(META_SEPARATOR)}
            </MText>
            <CardButtons
              buttons={[
                single && dismiss,
                open &&
                  actions.includes("forget") && {
                    key: "forget",
                    title: gt`Forget`,
                    destructive: true,
                    disabled: busy !== null,
                    loading: busy === "forget" && pending === item.id,
                    onPress: () => void run("forget"),
                  },
                open &&
                  actions.includes("keep") && {
                    key: "keep",
                    title: gt`Keep`,
                    disabled: busy !== null,
                    loading: busy === "keep" && pending === item.id,
                    onPress: () => void run("keep"),
                  },
                (item.state === "kept" || item.state === "forgotten") &&
                  actions.includes("undo") && {
                    key: "undo",
                    title: gt`Undo`,
                    disabled: busy !== null,
                    loading: busy === "undo" && pending === item.id,
                    onPress: () => void run("undo"),
                  },
              ]}
            />
          </View>
        );
      })}
      {more ? (
        <MText
          variant="footnote"
          color="secondaryInk"
        >{gt`${{ count: more }} more in memory`}</MText>
      ) : null}
      {!single && dismiss ? <CardButtons buttons={[dismiss]} /> : null}
    </View>
  );
}
