import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotCard,
  MatterBotCardActionName,
  MatterBotCardKind,
  MatterBotCardOf,
} from "@t3tools/contracts/matterBotCards";
import type { useGT } from "gt-react";
import {
  CalendarClockIcon,
  CalendarIcon,
  ChartColumnIcon,
  CloudSunIcon,
  Columns3Icon,
  ContactRoundIcon,
  CookingPotIcon,
  FileTextIcon,
  BrainIcon,
  ImagesIcon,
  LightbulbIcon,
  LinkIcon,
  ListChecksIcon,
  ListIcon,
  MailIcon,
  MapPinIcon,
  MessageCircleQuestionIcon,
  MessageSquareTextIcon,
  PackageIcon,
  PlaneIcon,
  PlugIcon,
  ShieldQuestionIcon,
  ShoppingBagIcon,
  TableIcon,
  TicketIcon,
  TrendingUpIcon,
  TrophyIcon,
  type LucideIcon,
} from "lucide-react";
import { createContext, use, type ButtonHTMLAttributes, type ReactNode } from "react";

import { ChatCardActions } from "../rakazo/ChatCard";
import type { BotCardAction, BotCardActOutcome } from "./useBotCard";

type Gt = ReturnType<typeof useGT>;

/** What every kind's view gets from the card shell. */
export interface BotCardViewProps<K extends MatterBotCardKind> {
  readonly card: MatterBotCardOf<K>;
  /** What the user may do now: the card's own actions, none without operate access. */
  readonly actions: readonly MatterBotCardActionName[];
  /** The action whose request is out; every button waits for it. */
  readonly busy: MatterBotCardActionName | null;
  readonly act: (action: BotCardAction) => Promise<BotCardActOutcome>;
  readonly botId: string;
  readonly environmentId: EnvironmentId;
}

export const KIND_GLYPH: Record<MatterBotCardKind, LucideIcon> = {
  email_draft: MailIcon,
  message_draft: MessageSquareTextIcon,
  choice: MessageCircleQuestionIcon,
  form: ListIcon,
  confirm: ShieldQuestionIcon,
  event: CalendarIcon,
  table: TableIcon,
  link: LinkIcon,
  file: FileTextIcon,
  checklist: ListChecksIcon,
  connect: PlugIcon,
  weather: CloudSunIcon,
  place: MapPinIcon,
  product: ShoppingBagIcon,
  shipment: PackageIcon,
  flight: PlaneIcon,
  contact: ContactRoundIcon,
  time_slots: CalendarClockIcon,
  metrics: ChartColumnIcon,
  chart: ChartColumnIcon,
  plot: ChartColumnIcon,
  comparison: Columns3Icon,
  places: MapPinIcon,
  quote: TrendingUpIcon,
  game: TrophyIcon,
  images: ImagesIcon,
  recipe: CookingPotIcon,
  reservation: TicketIcon,
  learned: LightbulbIcon,
  memory: BrainIcon,
};

export function kindLabel(kind: MatterBotCardKind, gt: Gt): string {
  switch (kind) {
    case "email_draft":
      return gt`Email draft`;
    case "message_draft":
      return gt`Message draft`;
    case "choice":
      return gt({ context: "a card where the user picks an option" })`Question`;
    case "form":
      return gt`Form`;
    case "confirm":
      return gt({ context: "a card that asks the user to confirm something" })`Confirm`;
    case "event":
      return gt({ context: "a calendar event" })`Event`;
    case "table":
      return gt`Table`;
    case "link":
      return gt({ context: "noun, a web link" })`Link`;
    case "file":
      return gt({ context: "noun" })`File`;
    case "checklist":
      return gt`Checklist`;
    case "connect":
      return gt`Connect a server`;
    case "weather":
      return gt`Weather`;
    case "place":
      return gt({ context: "a business or point of interest on a map" })`Place`;
    case "product":
      return gt({ context: "an item for sale" })`Product`;
    case "shipment":
      return gt({ context: "a package being delivered" })`Shipment`;
    case "flight":
      return gt({ context: "an airline flight" })`Flight`;
    case "contact":
      return gt({ context: "noun, a person or business to reach" })`Contact`;
    case "time_slots":
      return gt`Pick a time`;
    case "chart":
    case "plot":
      return gt`Chart`;
    case "metrics":
      return gt({ context: "numbers the bot reports" })`Metrics`;
    case "comparison":
      return gt`Comparison`;
    case "places":
      return gt({ context: "noun, a list of businesses or points of interest" })`Places`;
    case "quote":
      return gt({ context: "noun, a stock or coin price" })`Quote`;
    case "game":
      return gt({ context: "noun, a sports game or match" })`Game`;
    case "images":
      return gt({ context: "noun, pictures" })`Images`;
    case "recipe":
      return gt({ context: "noun, a cooking recipe" })`Recipe`;
    case "reservation":
      return gt({ context: "noun, a booking the user has" })`Reservation`;
    case "learned":
      return gt({ context: "card title: lines the bot newly saved to its memory" })`New in memory`;
    case "memory":
      return gt({ context: "card title: passages the bot found in its memory" })`From memory`;
  }
}

const ASKS = new Set<MatterBotCardKind>([
  "email_draft",
  "message_draft",
  "choice",
  "form",
  "confirm",
  "event",
  "connect",
  "time_slots",
]);

export type CardTone = "warning" | "success" | "danger" | "neutral" | "accent";

/** The status pill: what the card waits for, or what became of it. Null shows none. */
export function cardStatus(
  card: MatterBotCard,
  gt: Gt,
): { readonly label: string; readonly tone: CardTone } | null {
  const action = card.result?.action;
  switch (card.state) {
    case "open":
      return ASKS.has(card.kind) ? { label: gt`Needs you`, tone: "warning" } : null;
    case "sending":
      return card.kind === "event"
        ? {
            label: gt({ context: "status of a calendar event being created" })`Adding…`,
            tone: "accent",
          }
        : { label: gt`Sending…`, tone: "accent" };
    case "failed":
      return {
        label: gt({ context: "status of a send that did not work" })`Failed`,
        tone: "danger",
      };
    case "expired":
      return { label: gt({ context: "status of a card" })`Expired`, tone: "neutral" };
    case "superseded":
      return { label: gt({ context: "status of a card" })`Replaced`, tone: "neutral" };
    case "dismissed":
      return action === "discard"
        ? { label: gt({ context: "status of a draft" })`Discarded`, tone: "neutral" }
        : action === "cancel"
          ? { label: gt({ context: "status of a request" })`Cancelled`, tone: "neutral" }
          : { label: gt({ context: "status of a card" })`Dismissed`, tone: "neutral" };
    case "done":
      switch (action) {
        case "send":
          return { label: gt({ context: "status of a message" })`Sent`, tone: "success" };
        case "save_draft":
          return { label: gt`Saved as draft`, tone: "success" };
        case "submit":
          if (card.kind === "time_slots" && (card.result?.ids ?? []).length === 0)
            return { label: gt`None of these`, tone: "neutral" };
          if (
            card.kind === "product" ||
            card.kind === "places" ||
            card.kind === "comparison" ||
            card.kind === "time_slots"
          )
            return {
              label: gt({ context: "status of a card the user picked from" })`Picked`,
              tone: "success",
            };
          return { label: gt({ context: "status of a question" })`Answered`, tone: "success" };
        case "confirm":
          return card.kind === "connect"
            ? {
                label: gt({ context: "status of a connection request" })`Connected`,
                tone: "success",
              }
            : { label: gt({ context: "status of a request" })`Confirmed`, tone: "success" };
        case "cancel":
          return { label: gt({ context: "status of a request" })`Cancelled`, tone: "neutral" };
        case "add":
          return { label: gt({ context: "status of a calendar event" })`Added`, tone: "success" };
        case "suggest_time":
          return { label: gt`Other time suggested`, tone: "neutral" };
        case "discard":
          return { label: gt({ context: "status of a draft" })`Discarded`, tone: "neutral" };
        case "dismiss":
          return { label: gt({ context: "status of a card" })`Dismissed`, tone: "neutral" };
        case "keep":
        case "forget":
          return {
            label: gt({
              context: "status of the lines a bot learned, once the user went through them",
            })`Reviewed`,
            tone: "neutral",
          };
        default:
          return { label: gt({ context: "status of a card" })`Done`, tone: "success" };
      }
  }
}

export function CardButton({
  variant = "secondary",
  busy = false,
  children,
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
  readonly variant?: "primary" | "secondary" | "danger" | "quiet";
  readonly busy?: boolean;
}) {
  return (
    <button type="button" data-mbc-button={variant} aria-busy={busy || undefined} {...props}>
      {children}
    </button>
  );
}

/** Actions a host page adds ahead of a card's own (the bots' inbox: Open in chat, Snooze). */
export const CardFooterExtra = createContext<ReactNode>(null);

export function CardFooter({
  children,
  leading,
}: {
  readonly children: ReactNode;
  readonly leading?: ReactNode;
}) {
  const extra = use(CardFooterExtra);
  return (
    <footer data-mbc-footer="">
      {leading ? <div data-mbc-footer-leading="">{leading}</div> : null}
      <ChatCardActions className="mt-0">
        {extra ? <span data-mbc-footer-extra="">{extra}</span> : null}
        {children}
      </ChatCardActions>
    </footer>
  );
}

/** A labelled line of a card (To, Subject, When). */
export function CardField({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div data-mbc-field="">
      <span data-mbc-field-label="">{label}</span>
      <span data-mbc-field-value="">{children}</span>
    </div>
  );
}

const OPTION_LETTERS = "ABCDEFGHIJKL";

/** The Questions card's lettered keycap. */
export function OptionKey({ index }: { readonly index: number }) {
  return (
    <span data-matter-qp-key="" aria-hidden>
      {OPTION_LETTERS[index] ?? index + 1}
    </span>
  );
}

/** The option a letter key picks, when focus is not in a field. */
export function optionIndexForKey(key: string, count: number): number | null {
  if (key.length !== 1) return null;
  const index = OPTION_LETTERS.indexOf(key.toUpperCase());
  return index >= 0 && index < count ? index : null;
}
