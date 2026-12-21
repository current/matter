import type {
  BotCardAction,
  BotCardActOutcome,
  BotCardStatusKey,
  CardTone,
} from "@t3tools/client-runtime/matter/bot-cards";
import type {
  EnvironmentId,
  MatterBotCardActionName,
  MatterBotCardKind,
  MatterBotCardOf,
} from "@t3tools/contracts";
import { Image } from "expo-image";
import type { SFSymbol } from "expo-symbols";
import type { useGT } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import {
  DynamicColorIOS,
  PlatformColor,
  Pressable,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type TextLayoutEvent,
  type TextStyle,
} from "react-native";

import { MButton } from "../../../ui/MButton";
import { MSymbol } from "../../../ui/MSymbol";
import { MText } from "../../../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTintOnFill,
} from "../../../ui/tokens";

type Gt = ReturnType<typeof useGT>;

/** What every kind's view gets from the card shell. */
export interface BotCardViewProps<K extends MatterBotCardKind> {
  readonly card: MatterBotCardOf<K>;
  /** What the user may do now: the card's own actions, none without operate access. */
  readonly actions: readonly MatterBotCardActionName[];
  /** The action whose request is out; every button waits for it. */
  readonly busy: MatterBotCardActionName | null;
  readonly act: (action: BotCardAction) => Promise<BotCardActOutcome>;
  readonly environmentId: EnvironmentId;
}

export const KIND_SYMBOL: Record<MatterBotCardKind, SFSymbol> = {
  learned: "brain",
  memory: "magnifyingglass",
  email_draft: "envelope.fill",
  message_draft: "bubble.left.fill",
  choice: "questionmark.bubble.fill",
  form: "list.bullet.rectangle.fill",
  confirm: "checkmark.shield.fill",
  event: "calendar",
  table: "tablecells.fill",
  link: "link",
  file: "doc.text.fill",
  checklist: "checklist",
  connect: "powerplug.fill",
  weather: "cloud.sun.fill",
  place: "mappin.and.ellipse",
  product: "bag.fill",
  shipment: "shippingbox.fill",
  flight: "airplane",
  contact: "person.crop.circle.fill",
  time_slots: "calendar.badge.clock",
  metrics: "chart.bar.fill",
  chart: "chart.bar.fill",
  plot: "chart.bar.fill",
  comparison: "square.split.2x1.fill",
  places: "map.fill",
  quote: "chart.line.uptrend.xyaxis",
  game: "sportscourt.fill",
  images: "photo.on.rectangle.angled",
  recipe: "fork.knife",
  reservation: "ticket.fill",
};

/** A tile colour per family, as Settings colours its rows: what the card is about at a glance. */
export function kindTint(kind: MatterBotCardKind, accent: ColorValue): ColorValue {
  switch (kind) {
    case "email_draft":
      return MatterColors.blue;
    case "message_draft":
      return MatterColors.green;
    case "choice":
    case "form":
    case "confirm":
    case "time_slots":
    case "connect":
      return accent;
    case "event":
    case "reservation":
      return MatterColors.red;
    case "weather":
      return PlatformColor("systemCyan");
    case "place":
    case "places":
      return PlatformColor("systemPink");
    case "product":
    case "recipe":
      return MatterColors.orange;
    case "shipment":
      return PlatformColor("systemBrown");
    case "flight":
      return PlatformColor("systemTeal");
    case "metrics":
    case "quote":
    case "comparison":
    case "table":
      return MatterColors.indigo;
    case "game":
      return PlatformColor("systemPurple");
    default:
      return MatterColors.gray;
  }
}

export function kindLabel(kind: MatterBotCardKind, gt: Gt): string {
  switch (kind) {
    case "learned":
      return gt({ context: "card title: lines the bot newly saved to its memory" })`New in memory`;
    case "memory":
      return gt({ context: "card title: passages the bot found in its memory" })`From memory`;
    case "email_draft":
      return gt`Email Draft`;
    case "message_draft":
      return gt`Message Draft`;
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
      return gt`Connect a Server`;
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
      return gt`Pick a Time`;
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
  }
}

export function statusLabel(key: BotCardStatusKey, gt: Gt): string {
  switch (key) {
    case "needs_you":
      return gt`Needs You`;
    case "sending":
      return gt`Sending…`;
    case "failed":
      return gt({ context: "status of a send that did not work" })`Failed`;
    case "expired":
      return gt({ context: "status of a card" })`Expired`;
    case "replaced":
      return gt({ context: "status of a card" })`Replaced`;
    case "discarded":
      return gt({ context: "status of a draft" })`Discarded`;
    case "cancelled":
      return gt({ context: "status of a request" })`Cancelled`;
    case "dismissed":
      return gt({ context: "status of a card" })`Dismissed`;
    case "sent":
      return gt({ context: "status of a message" })`Sent`;
    case "saved_draft":
      return gt`Saved as Draft`;
    case "none_of_these":
      return gt`None of These`;
    case "picked":
      return gt({ context: "status of a card the user picked from" })`Picked`;
    case "answered":
      return gt({ context: "status of a question" })`Answered`;
    case "confirmed":
      return gt({ context: "status of a request" })`Confirmed`;
    case "added":
      return gt({ context: "status of a calendar event" })`Added`;
    case "other_time":
      return gt`Other Time Suggested`;
    case "done":
      return gt({ context: "status of a card" })`Done`;
  }
}

/** Words in a tone at 4.5:1 on a card, light and dark. */
export const TONE_INK: Record<CardTone, ColorValue> = {
  warning: DynamicColorIOS({ light: "#B25000", dark: "#FFB340" }),
  success: DynamicColorIOS({ light: "#1E7B34", dark: "#30D158" }),
  danger: MatterColors.errorInk,
  accent: MatterColors.blue,
  neutral: MatterColors.secondaryInk,
};

const TONE_DOT: Record<CardTone, ColorValue> = {
  warning: MatterColors.orange,
  success: MatterColors.green,
  danger: MatterColors.red,
  accent: MatterColors.blue,
  neutral: MatterColors.gray,
};

const TONE_FILL: Record<CardTone, ColorValue> = {
  warning: DynamicColorIOS({ light: "rgba(255,149,0,0.14)", dark: "rgba(255,159,10,0.18)" }),
  success: DynamicColorIOS({ light: "rgba(52,199,89,0.14)", dark: "rgba(48,209,88,0.18)" }),
  danger: DynamicColorIOS({ light: "rgba(255,59,48,0.12)", dark: "rgba(255,69,58,0.18)" }),
  accent: DynamicColorIOS({ light: "rgba(0,122,255,0.12)", dark: "rgba(10,132,255,0.2)" }),
  neutral: DynamicColorIOS({ light: "rgba(118,118,128,0.12)", dark: "rgba(118,118,128,0.24)" }),
};

/** A card's state as a dotted capsule beside its title, as the Mac card shows it. */
export function StatusPill(props: { readonly label: string; readonly tone: CardTone }) {
  const scale = Math.min(useMatterGlyphScale(), 2);
  const dot = Math.round(6 * scale);
  return (
    <View style={[styles.pill, { backgroundColor: TONE_FILL[props.tone], gap: 5 * scale }]}>
      <View
        style={{
          width: dot,
          height: dot,
          borderRadius: dot / 2,
          backgroundColor: TONE_DOT[props.tone],
        }}
      />
      <MText
        variant="caption1"
        weight="600"
        maxFontSizeMultiplier={2}
        style={{ color: TONE_INK[props.tone] }}
      >
        {props.label}
      </MText>
    </View>
  );
}

/** A line a card says about itself (a conflict, a failed send) in its tone's ink. */
export function CardNotice(props: {
  readonly tone: "warning" | "danger";
  readonly children: string;
}) {
  const scale = useMatterGlyphScale();
  return (
    <View accessibilityRole="alert" style={styles.notice}>
      <MSymbol
        name={
          props.tone === "danger" ? "exclamationmark.octagon.fill" : "exclamationmark.triangle.fill"
        }
        size={14 * Math.min(scale, 1.6)}
        tintColor={TONE_DOT[props.tone]}
      />
      <MText variant="footnote" style={[styles.noticeText, { color: TONE_INK[props.tone] }]}>
        {props.children}
      </MText>
    </View>
  );
}

export interface CardButtonSpec {
  readonly key: string;
  readonly title: string;
  readonly onPress: () => void;
  readonly variant?: "filled" | "tinted" | "plain";
  readonly destructive?: boolean;
  readonly loading?: boolean;
  readonly disabled?: boolean;
  readonly icon?: SFSymbol;
}

/**
 * A card's buttons, the primary last, as an alert orders them. They share a row while it fits and
 * otherwise stack full width, primary on top, as an alert's buttons do.
 */
export function CardButtons(props: {
  readonly buttons: readonly (CardButtonSpec | null | false)[];
}) {
  const large = useAccessibilityTextSize();
  const [room, setRoom] = useState(0);
  const [natural, setNatural] = useState<Readonly<Record<string, number>>>({});
  const shown = props.buttons.filter((button): button is CardButtonSpec => Boolean(button));
  if (shown.length === 0) return null;
  const measured = room > 0 && shown.every((button) => natural[button.key] !== undefined);
  const needed =
    shown.reduce((sum, button) => sum + (natural[button.key] ?? 0), 0) +
    BUTTON_GAP * (shown.length - 1);
  const stacked = large || (measured && needed > room + 1);
  const ordered = stacked ? [...shown].reverse() : shown;
  const button = (spec: CardButtonSpec) => (
    <MButton
      size="small"
      title={spec.title}
      onPress={spec.onPress}
      // A disabled primary greys to the tinted capsule, as UIKit's does, not a faded accent.
      variant={
        spec.variant === "filled" && spec.disabled === true ? "tinted" : (spec.variant ?? "tinted")
      }
      {...(spec.destructive ? { destructive: true } : {})}
      {...(spec.icon ? { icon: spec.icon } : {})}
      loading={spec.loading === true}
      disabled={spec.disabled === true}
    />
  );
  return (
    <View style={styles.buttonsHost} onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
      {large ? null : (
        // Each button at its own width, unseen, to tell whether the row fits.
        <View
          style={styles.buttonsMeasure}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {shown.map((spec) => (
            <View
              key={spec.key}
              onLayout={(event) => {
                const width = Math.ceil(event.nativeEvent.layout.width);
                setNatural((known) =>
                  known[spec.key] === width ? known : { ...known, [spec.key]: width },
                );
              }}
            >
              {button(spec)}
            </View>
          ))}
        </View>
      )}
      <View style={stacked ? styles.buttonsStacked : styles.buttons}>
        {ordered.map((spec, index) => (
          <View
            key={spec.key}
            style={[
              stacked ? styles.buttonStacked : styles.buttonCell,
              // A plain button's words end on the card's edge, not its capsule's padding.
              !stacked && spec.variant === "plain" && index === ordered.length - 1
                ? styles.plainTrailing
                : null,
            ]}
          >
            {button(spec)}
          </View>
        ))}
      </View>
    </View>
  );
}

export interface CardAction {
  readonly key: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly onPress: () => void;
  readonly accessibilityHint?: string;
}

/**
 * The ways to reach a place or person (Call, Email, Directions), as Maps and Contacts show them:
 * equal tiles, glyph over word, four to a row. At accessibility sizes they stack as buttons.
 */
export function CardActions(props: {
  readonly actions: readonly (CardAction | null | undefined | false | "")[];
}) {
  const large = useAccessibilityTextSize();
  const ink = useMatterTintOnFill();
  const scale = useMatterGlyphScale();
  const shown = props.actions.filter((action): action is CardAction => Boolean(action));
  if (shown.length === 0) return null;
  // One action reads as one button, word beside glyph, as Maps' lone Directions does.
  if (large || shown.length === 1)
    return (
      <View style={styles.buttonsStacked}>
        {shown.map((action) => (
          <View key={action.key} style={styles.buttonStacked}>
            <CardLinkButton
              title={action.title}
              symbol={action.symbol}
              onPress={action.onPress}
              {...(action.accessibilityHint ? { accessibilityHint: action.accessibilityHint } : {})}
            />
          </View>
        ))}
      </View>
    );
  const rows: CardAction[][] = [];
  const perRow = shown.length > 4 ? Math.ceil(shown.length / 2) : shown.length;
  for (let at = 0; at < shown.length; at += perRow) rows.push(shown.slice(at, at + perRow));
  return (
    <View style={styles.buttonsStacked}>
      {rows.map((row) => (
        <View key={row[0]!.key} style={styles.tiles}>
          {row.map((action) => (
            <Pressable
              key={action.key}
              accessibilityRole="button"
              accessibilityLabel={action.title}
              {...(action.accessibilityHint ? { accessibilityHint: action.accessibilityHint } : {})}
              onPress={action.onPress}
              style={({ pressed }) => [styles.tile, pressed ? styles.tilePressed : null]}
            >
              <MSymbol name={action.symbol} size={18 * scale} weight="semibold" tintColor={ink} />
              <MText
                variant="caption1"
                weight="600"
                // Two lines at full size, never shrunk, so every tile in a row shares one type size.
                numberOfLines={2}
                style={[styles.tileLabel, { color: ink }]}
              >
                {action.title}
              </MText>
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

/** A labelled line of a card (To, Subject, When): label over value at accessibility sizes. */
export function CardField(props: {
  readonly label: string;
  readonly children: ReactNode;
  readonly onPress?: () => void;
}) {
  const large = useAccessibilityTextSize();
  return (
    <View accessible style={large ? styles.fieldStacked : styles.field}>
      <MText variant="subheadline" color="secondaryInk" style={large ? null : styles.fieldLabel}>
        {props.label}
      </MText>
      <View style={styles.fieldValue}>
        {typeof props.children === "string" ? (
          <MText variant="subheadline" selectable>
            {keepPhrases(props.children)}
          </MText>
        ) : (
          props.children
        )}
      </View>
    </View>
  );
}

/** Joins meta segments; `MetaText` moves a segment to the next line rather than strand a "·". */
export const META_SEPARATOR = "\u00a0· ";

const SEGMENT_SPLIT = /[\u00a0 ]·[\u00a0 ]/;

/** A short segment ("Closes 9 pm") never breaks, and a number keeps its unit ("0.6 mi"). */
export function keepTogether(part: string | null | undefined | false): string {
  if (!part) return "";
  if (part.length <= 18) return part.replace(/ /g, "\u00a0").replace(/(\w)-(?=\w)/g, "$1\u2011");
  return keepPhrases(part);
}

/** Lets a long value wrap, but never inside "2 nights", "(2 nights)" or "check-in". */
export function keepPhrases(text: string): string {
  return (
    text
      .replace(/(\d) (?=\S)/g, "$1\u00a0")
      // A short date ("Oct 5", "Sun Oct 5") breaks around itself, never inside.
      .replace(/(\b\p{L}{2,4}\.?) (?=\d{1,2}\b)/gu, "$1\u00a0")
      .replace(/(\b\p{Lu}\p{Ll}{1,3}\.?,?) (?=\p{L}{2,4}\.?\u00a0\d)/gu, "$1\u00a0")
      .replace(/\(([^()]{1,16})\)/g, (group) => group.replace(/ /g, "\u00a0"))
      .replace(/(\w)-(?=\w{1,6}\b)/g, "$1\u2011")
  );
}

/**
 * A line of facts joined by "·", as Maps lists a place's. Where a line would end on a "·", the
 * next fact starts a line of its own instead, so a dot never dangles at either end.
 */
export function MetaText(props: {
  readonly children: string;
  readonly variant?: "footnote" | "subheadline" | "caption1";
  readonly color?: "secondaryInk" | "secondaryLabel";
  readonly numberOfLines?: number;
  readonly style?: StyleProp<TextStyle>;
}) {
  const segments = props.children.split(SEGMENT_SPLIT).map(keepTogether).filter(Boolean);
  const width = useRef(0);
  const [breaks, setBreaks] = useState<{ readonly key: string; readonly at: readonly number[] }>({
    key: "",
    at: [],
  });
  const key = segments.join("|");
  const at = breaks.key === key ? breaks.at : [];
  let text = segments[0] ?? "";
  const dots: number[] = [];
  for (let index = 1; index < segments.length; index += 1) {
    if (at.includes(index)) text += "\n";
    else {
      dots[index] = text.length + 1;
      text += META_SEPARATOR;
    }
    text += segments[index];
  }
  const onTextLayout = (event: TextLayoutEvent) => {
    const lines = event.nativeEvent.lines;
    const found: number[] = [];
    // UIKit hands lines back with plain spaces and hyphens; match on the same characters.
    const plain = (value: string) => value.replace(/\u00a0/g, " ").replace(/\u2011/g, "-");
    const whole = plain(text);
    let from = 0;
    for (const [n, line] of lines.entries()) {
      const shown = plain(line.text).replace(/\n$/, "");
      const start = whole.indexOf(shown, from);
      if (start < 0) return;
      from = start + shown.length;
      if (n === lines.length - 1) break;
      const end = start + shown.trimEnd().length - 1;
      const index = dots.indexOf(end);
      if (index > 0) found.push(index);
    }
    if (found.length > 0) setBreaks({ key, at: [...at, ...found] });
  };
  return (
    <MText
      variant={props.variant ?? "footnote"}
      color={props.color ?? "secondaryInk"}
      // A line limit, even a loose one, is what makes UIKit report the lines `onTextLayout` reads.
      numberOfLines={props.numberOfLines ?? 8}
      style={props.style}
      onLayout={(event) => {
        // A new width (a fold, a turn) lays the line out again from no breaks.
        const next = Math.round(event.nativeEvent.layout.width);
        if (width.current !== 0 && next !== width.current) setBreaks({ key: "", at: [] });
        width.current = next;
      }}
      onTextLayout={onTextLayout}
    >
      {text}
    </MText>
  );
}

/** A quiet caption line under a card's content. */
export function CardMeta(props: { readonly children: ReactNode }) {
  return typeof props.children === "string" ? (
    <MetaText>{props.children}</MetaText>
  ) : (
    <MText variant="footnote" color="secondaryInk">
      {props.children}
    </MText>
  );
}

/**
 * A picture a bot found: https only, in a fixed box so the card never reflows, with a glyph in
 * its place when it fails. expo-image sends no referrer and the host never fetches it.
 */
export function RemoteImage(props: {
  readonly url: string | undefined;
  readonly width: number | `${number}%`;
  readonly height: number;
  readonly radius?: number;
  readonly fallback: SFSymbol;
  readonly illustration?: number;
  readonly alt?: string;
  readonly contentFit?: "cover" | "contain";
}) {
  const [failed, setFailed] = useState(false);
  const usable = props.url !== undefined && props.url.startsWith("https://") && !failed;
  return (
    <View
      accessible={props.alt !== undefined}
      accessibilityRole={props.alt !== undefined ? "image" : undefined}
      accessibilityLabel={props.alt}
      style={[
        styles.image,
        { width: props.width, height: props.height, borderRadius: props.radius ?? 10 },
      ]}
    >
      {usable ? (
        <Image
          source={{ uri: props.url }}
          style={StyleSheet.absoluteFill}
          contentFit={props.contentFit ?? "cover"}
          transition={150}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
        />
      ) : props.illustration !== undefined ? (
        <Image source={props.illustration} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : (
        <MSymbol
          name={props.fallback}
          size={Math.min(28, props.height * 0.5)}
          color="tertiaryLabel"
        />
      )}
    </View>
  );
}

/** A tinted inline action that reads as a link (Directions, Call, Website). */
export function CardLinkButton(props: {
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly onPress: () => void;
  readonly accessibilityHint?: string;
}) {
  return (
    <MButton
      size="small"
      variant="tinted"
      title={props.title}
      icon={props.symbol}
      onPress={props.onPress}
      {...(props.accessibilityHint ? { accessibilityHint: props.accessibilityHint } : {})}
    />
  );
}

const BUTTON_GAP = 8;

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    paddingVertical: 3,
    paddingLeft: 8,
    paddingRight: 9,
    borderRadius: 999,
  },
  notice: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  noticeText: { flex: 1, minWidth: 0 },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: BUTTON_GAP },
  buttonsMeasure: { position: "absolute", top: 0, left: 0, flexDirection: "row", opacity: 0 },
  buttonCell: { flexShrink: 1 },
  // Fills a row it shares (a draft's "…" menu), so the room it measures is the row's spare width.
  buttonsHost: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  plainTrailing: { marginRight: -14 },
  tiles: { flexDirection: "row", gap: 8 },
  tile: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    paddingHorizontal: 4,
    paddingVertical: 8,
    gap: 4,
    borderRadius: 12,
    borderCurve: "continuous",
    alignItems: "center",
    // Glyphs share a line whether a label takes one line or two.
    justifyContent: "flex-start",
    backgroundColor: MatterColors.fill,
  },
  tilePressed: { opacity: 0.6 },
  tileLabel: { textAlign: "center" },
  buttonsStacked: { gap: 8 },
  buttonStacked: { alignSelf: "stretch" },
  field: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  fieldStacked: { gap: 2 },
  fieldLabel: { width: 100 },
  fieldValue: { flex: 1, minWidth: 0 },
  image: {
    overflow: "hidden",
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.fill,
  },
});

export interface CardActNotice {
  readonly revision: number;
  readonly tone: "warning" | "danger";
  readonly text: string;
}

/** What a card says after an action that didn't go through. */
export function cardActNotice(
  outcome: BotCardActOutcome,
  revision: number,
  gt: Gt,
): CardActNotice | null {
  switch (outcome.kind) {
    case "ok":
      return null;
    case "conflict":
      return {
        revision: outcome.card.revision,
        tone: "warning",
        text: gt`This changed. Check it before you act.`,
      };
    case "refused":
      return { revision, tone: "danger", text: outcome.detail ?? gt`This can’t be done now.` };
    case "failed":
      return {
        revision,
        tone: "danger",
        text: gt`Couldn’t reach the bot’s computer. Check the card before you try again.`,
      };
  }
}

/**
 * Formats a start and optional end. Hermes has no `Intl.DateTimeFormat.formatRange`, so a range
 * is joined by hand there, with the end's date dropped when both fall on the same day.
 */
export function formatDateRange(
  start: Date,
  end: Date | null,
  options: Intl.DateTimeFormatOptions,
): string {
  const whole = dateFormat(options);
  if (!end) return whole.format(start);
  if (typeof whole.formatRange === "function") return whole.formatRange(start, end);
  const day = dateFormat({
    timeZone: options.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const sameDay = day.format(start) === day.format(end);
  if (sameDay && options.hour === undefined) return whole.format(start);
  const { timeZoneName, ...withoutZone } = options;
  const startText = dateFormat(withoutZone).format(start);
  const endText = sameDay
    ? dateFormat({
        hour: options.hour,
        minute: options.minute,
        timeZone: options.timeZone,
        timeZoneName,
      }).format(end)
    : whole.format(end);
  // A same-day range ("1:00 PM – 3:00 PM") breaks before or after itself, never at its dash:
  // UIKit breaks after a dash despite a no-break space, so word joiners hold it too.
  return sameDay ? `${startText}\u00a0\u2060–\u2060\u00a0${endText}` : `${startText} – ${endText}`;
}

/** Hermes reads an option that is present but undefined as set, so they are left out. */
function dateFormat(options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(
    undefined,
    Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)),
  );
}
