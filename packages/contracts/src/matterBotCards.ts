/**
 * Cards a native Matter Bot posts in its chat. A card tool's output names the card
 * (`matterCard`), so clients draw it where the tool ran; the live card comes from
 * `GET /api/mattr/native-bots/:botId/cards` and its `/events` stream (keep the higher revision).
 */
import * as Schema from "effect/Schema";
import {
  NonBlankString,
  NonNegativeInt,
  PositiveInt,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

export const MatterBotCardId = Schema.String.check(Schema.isPattern(/^mbc_[a-z0-9]{12,40}$/));
export type MatterBotCardId = typeof MatterBotCardId.Type;

export const MatterBotCardKind = Schema.Literals([
  "email_draft",
  "message_draft",
  "choice",
  "form",
  "confirm",
  "event",
  "table",
  "link",
  "file",
  "checklist",
  "connect",
  "weather",
  "place",
  "product",
  "shipment",
  "flight",
  "contact",
  "time_slots",
  "chart",
  "metrics",
  "chart",
  "plot",
  "comparison",
  "places",
  "quote",
  "game",
  "images",
  "recipe",
  "reservation",
  /** Host-posted: what memory upkeep added or changed. */
  "learned",
  /** Host-posted: what a memory search found. */
  "memory",
]);
export type MatterBotCardKind = typeof MatterBotCardKind.Type;

/**
 * `sending` blocks every action; `failed` with `result.error.uncertain` may have gone out and is
 * never offered to send again; `expired` is a routine's card after a day, or any open card of a
 * retired bot; `superseded` is reserved.
 */
export const MatterBotCardState = Schema.Literals([
  "open",
  "sending",
  "done",
  "dismissed",
  "expired",
  "failed",
  "superseded",
]);
export type MatterBotCardState = typeof MatterBotCardState.Type;

/** A routine's card never acts by itself and expires to a draft. */
export const MatterBotCardOrigin = Schema.Literals(["chat", "routine"]);
export type MatterBotCardOrigin = typeof MatterBotCardOrigin.Type;

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const label = (max: number) => TrimmedNonEmptyString.check(Schema.isMaxLength(max));
const EmailAddress = Schema.String.check(
  Schema.isMaxLength(320),
  Schema.isPattern(/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/),
);
const HttpUrl = Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^https?:\/\/\S+$/));
const OptionId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,40}$/));
/** Remote images: https only, drawn by the client with no referrer and never fetched by the host. */
const HttpsUrl = Schema.String.check(Schema.isMaxLength(2048), Schema.isPattern(/^https:\/\/\S+$/));

/** Where an email goes out from: the bot's AgentMail inbox, or a Gmail account granted to it. */
export const MatterBotEmailDraftSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("agentmail"), address: text(320) }),
  Schema.Struct({ kind: Schema.Literal("gmail"), email: EmailAddress }),
]);
export type MatterBotEmailDraftSource = typeof MatterBotEmailDraftSource.Type;

/** Email attachments go out in one AgentMail request of at most 6 MB, base64 included. */
export const MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT = 10;
export const MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES = 4_000_000;

/**
 * A file on an email draft. The host keeps its bytes under the card by `id` (their SHA-256), so
 * the file the user saw is the one that goes out.
 */
export const MatterBotEmailDraftAttachment = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  name: label(255),
  contentType: text(255),
  size: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES }),
  ),
});
export type MatterBotEmailDraftAttachment = typeof MatterBotEmailDraftAttachment.Type;

const EmailAttachments = Schema.Array(MatterBotEmailDraftAttachment).check(
  Schema.isMaxLength(MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT),
);

/** What a draft's transport can carry. Gmail sends to exactly one `to`, with nothing else. */
export const matterBotEmailDraftSupports = (from: MatterBotEmailDraftSource) =>
  from.kind === "agentmail"
    ? { maxTo: 50, cc: true, bcc: true, attachments: true }
    : { maxTo: 1, cc: false, bcc: false, attachments: false };

/** An email the user reviews, edits and sends. Gmail takes exactly one `to` and no `cc`. */
export const MatterBotEmailDraftPayload = Schema.Struct({
  from: MatterBotEmailDraftSource,
  to: Schema.Array(EmailAddress).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  cc: Schema.Array(EmailAddress).check(Schema.isMaxLength(50)),
  /** AgentMail only; absent on drafts from older hosts. */
  bcc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  subject: text(998),
  text: text(100_000),
  /** AgentMail only. */
  attachments: Schema.optionalKey(EmailAttachments),
  /** AgentMail: the message this answers. */
  inReplyTo: Schema.optionalKey(text(512)),
  /** Gmail: the thread this answers. */
  replyToThreadId: Schema.optionalKey(text(200)),
});
export type MatterBotEmailDraftPayload = typeof MatterBotEmailDraftPayload.Type;

export const MatterBotMessageChannel = Schema.Literals([
  "slack",
  "telegram",
  "discord",
  "imessage",
]);
export type MatterBotMessageChannel = typeof MatterBotMessageChannel.Type;

/** A chat message the user reviews, edits and sends. `where` is for display only. */
export const MatterBotMessageDraftPayload = Schema.Union([
  Schema.Struct({
    channel: Schema.Literal("slack"),
    conversation: label(80),
    threadTs: Schema.optionalKey(text(32)),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("telegram"),
    conversation: label(80),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("discord"),
    conversation: label(80),
    where: label(200),
    text: label(40_000),
  }),
  Schema.Struct({
    channel: Schema.Literal("imessage"),
    /** Exactly one of `handle` (a new conversation) and `replyTo` (an incoming message). */
    handle: Schema.optionalKey(label(254)),
    replyTo: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
    where: label(200),
    text: label(28_000),
  }),
]);
export type MatterBotMessageDraftPayload = typeof MatterBotMessageDraftPayload.Type;

export const MatterBotChoicePayload = Schema.Struct({
  question: label(2000),
  options: Schema.Array(
    Schema.Struct({ id: OptionId, label: label(200), detail: Schema.optionalKey(text(500)) }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(12)),
  multi: Schema.Boolean,
  allowOther: Schema.Boolean,
  recommendedId: Schema.optionalKey(OptionId),
});
export type MatterBotChoicePayload = typeof MatterBotChoicePayload.Type;

export const MatterBotFormFieldKind = Schema.Literals([
  "text",
  "textarea",
  "number",
  "date",
  "time",
  "datetime",
  "select",
  "checkbox",
  "email",
  "url",
  "phone",
]);
export type MatterBotFormFieldKind = typeof MatterBotFormFieldKind.Type;

// Secrets belong in `request_secret`, which never shows them to the model.
const SECRETISH =
  /pass(word|code|phrase)|secret|token|api[\s_-]?key|private[\s_-]?key|\bssn\b|social security|credit[\s_-]?card|card number|\bcvv\b|\bcvc\b|\bpin\b/i;
const notSecret = Schema.makeFilter((field: { readonly name: string; readonly label: string }) =>
  SECRETISH.test(`${field.name} ${field.label}`)
    ? "Forms never ask for secrets. Use request_secret for passwords, keys and card numbers."
    : true,
);

export const MatterBotFormField = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_]{0,39}$/)),
  label: label(200),
  kind: MatterBotFormFieldKind,
  required: Schema.Boolean,
  /** `select` only. */
  options: Schema.optionalKey(Schema.Array(label(200)).check(Schema.isMaxLength(30))),
  default: Schema.optionalKey(Schema.Union([text(2000), Schema.Number, Schema.Boolean])),
  help: Schema.optionalKey(text(500)),
}).check(notSecret);
export type MatterBotFormField = typeof MatterBotFormField.Type;

export const MatterBotFormPayload = Schema.Struct({
  fields: Schema.Array(MatterBotFormField).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  submitLabel: Schema.optionalKey(label(40)),
});
export type MatterBotFormPayload = typeof MatterBotFormPayload.Type;

/** Labelled rows a confirm card shows above its buttons (a routine's schedule, a bot's grants). */
export const MatterBotCardPreviewRow = Schema.Struct({ label: label(80), value: text(4000) });
export type MatterBotCardPreviewRow = typeof MatterBotCardPreviewRow.Type;

export const MatterBotConfirmPayload = Schema.Struct({
  /** Markdown. */
  body: text(8000),
  confirmLabel: label(40),
  cancelLabel: label(40),
  tone: Schema.Literals(["default", "danger"]),
  preview: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(20))),
});
export type MatterBotConfirmPayload = typeof MatterBotConfirmPayload.Type;

/** `start` and `end` are ISO 8601 date-times; `timeZone` is an IANA name. */
export const MatterBotEventPayload = Schema.Struct({
  start: text(40),
  end: text(40),
  timeZone: label(64),
  location: Schema.optionalKey(text(500)),
  attendees: Schema.Array(EmailAddress).check(Schema.isMaxLength(50)),
  description: Schema.optionalKey(text(8000)),
  /**
   * The calendar Add creates the event in, set only by `matter_bot_calendar_propose`; without it
   * Add downloads an .ics file. The host checks the bot's access again on the click.
   */
  calendar: Schema.optionalKey(Schema.Struct({ id: label(200), label: label(320) })),
});
export type MatterBotEventPayload = typeof MatterBotEventPayload.Type;

export const MatterBotTableColumn = Schema.Struct({
  key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_]{1,40}$/)),
  label: label(80),
  kind: Schema.Literals(["text", "number", "money", "date", "link"]),
});
export type MatterBotTableColumn = typeof MatterBotTableColumn.Type;

export const MatterBotTablePayload = Schema.Struct({
  caption: Schema.optionalKey(text(500)),
  columns: Schema.Array(MatterBotTableColumn).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
  rows: Schema.Array(
    Schema.Record(Schema.String, Schema.NullOr(Schema.Union([text(2000), Schema.Number]))),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type MatterBotTablePayload = typeof MatterBotTablePayload.Type;

function hasDetails(kind: string, fields: readonly string[]) {
  return Schema.makeFilter(
    (payload: Readonly<Record<string, unknown>>) =>
      fields.some((key) => {
        const value = payload[key];
        if (typeof value === "string") return value.trim().length > 0;
        return Array.isArray(value) ? value.length > 0 : value != null;
      }) || `For ${kind}, supply at least one non-empty field in payload: ${fields.join(", ")}.`,
  );
}

/** A link preview. The bot fills what it read from the page; clients never fetch it. */
export const MatterBotLinkPayload = Schema.Struct({
  url: HttpUrl,
  description: Schema.optionalKey(text(1000)),
  siteName: Schema.optionalKey(text(200)),
  title: Schema.optionalKey(text(300)),
  imageUrl: Schema.optionalKey(HttpsUrl),
  faviconUrl: Schema.optionalKey(HttpsUrl),
}).check(hasDetails("link", ["title", "description", "imageUrl"]));
export type MatterBotLinkPayload = typeof MatterBotLinkPayload.Type;

/** A saved artifact of the bot (latest version unless one is named) or a file in its Documents. */
export const MatterBotFileRef = Schema.Union([
  Schema.Struct({ artifactId: label(80), version: Schema.optionalKey(PositiveInt) }),
  Schema.Struct({ documentPath: label(1000) }),
]);
export type MatterBotFileRef = typeof MatterBotFileRef.Type;

export const MatterBotFilePayload = Schema.Struct({
  ref: MatterBotFileRef,
  note: Schema.optionalKey(text(1000)),
});
export type MatterBotFilePayload = typeof MatterBotFilePayload.Type;

export const MatterBotChecklistItemState = Schema.Literals([
  "pending",
  "active",
  "done",
  "skipped",
  "failed",
]);
export type MatterBotChecklistItemState = typeof MatterBotChecklistItemState.Type;

export const MatterBotChecklistPayload = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: OptionId,
      label: label(300),
      state: MatterBotChecklistItemState,
      detail: Schema.optionalKey(text(500)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
});
export type MatterBotChecklistPayload = typeof MatterBotChecklistPayload.Type;

/** `open` until the user keeps or forgets it; `gone` once the line had already left the file. */
export const MatterBotMemoryLineState = Schema.Literals(["open", "kept", "forgotten", "gone"]);
export type MatterBotMemoryLineState = typeof MatterBotMemoryLineState.Type;

/**
 * A line of the bot's memory: one line of a memory file (`part` is its 0-based line), or a chat
 * message recall indexes (`path` is `message/<id>`). Forget finds it again by `line` if the file
 * moved since.
 */
export const MatterBotMemoryLine = Schema.Struct({
  id: OptionId,
  path: label(300),
  part: NonNegativeInt,
  /** Recall's version of the source when the card was made. */
  version: Schema.optionalKey(text(200)),
  line: text(4000),
  /** The line it replaced, for a changed line. */
  previous: Schema.optionalKey(text(4000)),
  /** Where it opens: the memory editor at the line, or the chat message. */
  link: Schema.optionalKey(text(2048)),
  state: MatterBotMemoryLineState,
});
export type MatterBotMemoryLine = typeof MatterBotMemoryLine.Type;

/** Posted by the host after memory upkeep: memory lines added or changed, to keep or forget. */
export const MatterBotLearnedPayload = Schema.Struct({
  items: Schema.Array(MatterBotMemoryLine).check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  /** Changed lines past the ones listed. */
  more: Schema.optionalKey(NonNegativeInt),
});
export type MatterBotLearnedPayload = typeof MatterBotLearnedPayload.Type;

/** What the bot's memory search found for the user, each passage linking to its source. */
export const MatterBotMemoryPayload = Schema.Struct({
  query: text(2000),
  items: Schema.Array(MatterBotMemoryLine).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
});
export type MatterBotMemoryPayload = typeof MatterBotMemoryPayload.Type;

/** Asks the user to connect an MCP server the bot needs; opens the bot's Connections. */
export const MatterBotConnectPayload = Schema.Struct({
  server: label(120),
  reason: label(1000),
});
export type MatterBotConnectPayload = typeof MatterBotConnectPayload.Type;

// ── Result cards: what a bot found, shown in place of prose ──────────────────────────────────

const finite = Schema.Number.check(Schema.isFinite());
const Rating = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 5 }));
const Percent = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const Amount = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));
const Currency = Schema.String.check(Schema.isPattern(/^[A-Z]{3}$/));
const TimeZone = label(64);
/** An ISO 8601 instant: a date-time with `Z` or an offset. */
const Instant = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/),
);
/** An ISO 8601 date (`2026-12-15`) or instant. */
const DateOrInstant = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/),
);

export const MatterBotWeatherCondition = Schema.Literals([
  "clear",
  "partly_cloudy",
  "cloudy",
  "fog",
  "drizzle",
  "rain",
  "heavy_rain",
  "thunderstorm",
  "snow",
  "sleet",
  "hail",
  "wind",
]);
export type MatterBotWeatherCondition = typeof MatterBotWeatherCondition.Type;

/** Display only. Temperatures are in `unit`; `forecast` is hourly or daily, labelled by the bot. */
export const MatterBotWeatherPayload = Schema.Struct({
  place: label(200),
  unit: Schema.Literals(["c", "f"]),
  now: Schema.optionalKey(
    Schema.Struct({
      temp: finite,
      condition: MatterBotWeatherCondition,
      /** The bot's words for it ("Light rain"); clients name the condition otherwise. */
      summary: Schema.optionalKey(text(120)),
      feelsLike: Schema.optionalKey(finite),
      humidity: Schema.optionalKey(Percent),
      /** Wind speed with units and optional direction, e.g. NW 15 mph. */
      wind: Schema.optionalKey(label(80)),
      /** False at night: clear skies draw a moon. */
      isDay: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  high: Schema.optionalKey(finite),
  low: Schema.optionalKey(finite),
  forecast: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        /** "3 PM", "Tue". */
        label: label(40),
        condition: MatterBotWeatherCondition,
        temp: Schema.optionalKey(finite),
        high: Schema.optionalKey(finite),
        low: Schema.optionalKey(finite),
        precipChance: Schema.optionalKey(Percent),
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  source: Schema.optionalKey(text(120)),
  observedAt: Schema.optionalKey(Instant),
}).check(
  Schema.makeFilter(
    (payload) =>
      !!payload.now ||
      !!payload.forecast?.length ||
      "For weather, supply payload.now with temp and condition or at least one payload.forecast entry with label and condition. High and low alone are insufficient.",
  ),
);
export type MatterBotWeatherPayload = typeof MatterBotWeatherPayload.Type;

const Coordinates = Schema.Struct({
  lat: Schema.Number.check(Schema.isBetween({ minimum: -90, maximum: 90 })),
  lon: Schema.Number.check(Schema.isBetween({ minimum: -180, maximum: 180 })),
});

const placeFields = {
  name: label(200),
  category: Schema.optionalKey(text(80)),
  rating: Schema.optionalKey(Rating),
  reviewCount: Schema.optionalKey(NonNegativeInt),
  /** 1–4, as $–$$$$. */
  priceLevel: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
  address: Schema.optionalKey(text(500)),
  coordinates: Schema.optionalKey(Coordinates),
  openNow: Schema.optionalKey(Schema.Boolean),
  /** "Closes 9 PM", "Opens tomorrow at 8 AM". */
  openNote: Schema.optionalKey(text(120)),
  hours: Schema.optionalKey(
    Schema.Array(Schema.Struct({ days: label(40), hours: label(80) })).check(
      Schema.isMaxLength(14),
    ),
  ),
  phone: Schema.optionalKey(text(40)),
  website: Schema.optionalKey(HttpUrl),
  imageUrl: Schema.optionalKey(HttpsUrl),
  /** A stay or a table: "$189 a night", "Tasting menu $95". The bot writes it in the user's words. */
  priceText: Schema.optionalKey(text(60)),
  amenities: Schema.optionalKey(Schema.Array(label(40)).check(Schema.isMaxLength(12))),
  /** Where the user books or reserves; the bot never books. */
  bookingUrl: Schema.optionalKey(HttpUrl),
  menuUrl: Schema.optionalKey(HttpUrl),
};

/** A business or point of interest. Clients link out to maps and never load map tiles. */
export const MatterBotPlacePayload = Schema.Struct(placeFields).check(
  hasDetails("place", ["address", "category", "rating", "hours", "phone", "website", "openNote"]),
);
export type MatterBotPlacePayload = typeof MatterBotPlacePayload.Type;

export const MatterBotPlace = Schema.Struct({ id: OptionId, ...placeFields });
export type MatterBotPlace = typeof MatterBotPlace.Type;

/** Several places (restaurants, hotels, shops) to compare; each opens in full. */
export const MatterBotPlacesPayload = Schema.Struct({
  items: Schema.Array(MatterBotPlace).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
  pickable: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotPlacesPayload = typeof MatterBotPlacesPayload.Type;

export const MatterBotProductOffer = Schema.Struct({
  seller: label(120),
  price: Schema.optionalKey(Amount),
  currency: Schema.optionalKey(Currency),
  url: Schema.optionalKey(HttpUrl),
  inStock: Schema.optionalKey(Schema.Boolean),
  /** "Free delivery Tue", "Pickup today". */
  note: Schema.optionalKey(text(120)),
});
export type MatterBotProductOffer = typeof MatterBotProductOffer.Type;

export const MatterBotProduct = Schema.Struct({
  id: OptionId,
  name: label(300),
  isHotel: Schema.optionalKey(Schema.Boolean),
  inStock: Schema.optionalKey(Schema.Boolean),
  url: Schema.optionalKey(HttpUrl),
  imageUrl: Schema.optionalKey(HttpsUrl),
  store: Schema.optionalKey(text(120)),
  price: Schema.optionalKey(Amount),
  /** The price before a sale; shown struck through when higher than `price`. */
  oldPrice: Schema.optionalKey(Amount),
  currency: Schema.optionalKey(Currency),
  rating: Schema.optionalKey(Rating),
  reviewCount: Schema.optionalKey(NonNegativeInt),
  note: Schema.optionalKey(text(300)),
  /** More pictures for the product's own view, after `imageUrl`. */
  images: Schema.optionalKey(Schema.Array(HttpsUrl).check(Schema.isMaxLength(8))),
  description: Schema.optionalKey(text(2000)),
  specs: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(20))),
  /** Where else it sells and for how much. */
  offers: Schema.optionalKey(Schema.Array(MatterBotProductOffer).check(Schema.isMaxLength(8))),
});
export type MatterBotProduct = typeof MatterBotProduct.Type;

/**
 * Products found for the user; each opens in full. `pickable` lets the user pick one; nothing is
 * ever bought. `carousel` lays them out as tiles in a row.
 */
export const MatterBotProductPayload = Schema.Struct({
  items: Schema.Array(MatterBotProduct).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  pickable: Schema.optionalKey(Schema.Boolean),
  layout: Schema.optionalKey(Schema.Literals(["list", "carousel"])),
});
export type MatterBotProductPayload = typeof MatterBotProductPayload.Type;

export const MatterBotShipmentStage = Schema.Literals([
  "ordered",
  "shipped",
  "out_for_delivery",
  "delivered",
  "exception",
]);
export type MatterBotShipmentStage = typeof MatterBotShipmentStage.Type;

export const MatterBotShipmentEvent = Schema.Struct({
  text: label(300),
  at: Schema.optionalKey(Instant),
  location: Schema.optionalKey(text(200)),
});
export type MatterBotShipmentEvent = typeof MatterBotShipmentEvent.Type;

/**
 * A package on its way. `exception` (held, returned, failed delivery) keeps `reached`, the last
 * stage it got to, so the stepper shows where it stopped.
 */
export const MatterBotShipmentPayload = Schema.Struct({
  stage: MatterBotShipmentStage,
  reached: Schema.optionalKey(Schema.Literals(["ordered", "shipped", "out_for_delivery"])),
  carrier: Schema.optionalKey(text(80)),
  trackingNumber: Schema.optionalKey(text(80)),
  /** What is in it ("AirPods Pro"). */
  item: Schema.optionalKey(text(200)),
  eta: Schema.optionalKey(DateOrInstant),
  lastEvent: Schema.optionalKey(MatterBotShipmentEvent),
  stops: Schema.optionalKey(Schema.Array(MatterBotShipmentEvent).check(Schema.isMaxLength(30))),
  trackingUrl: Schema.optionalKey(HttpUrl),
}).check(
  hasDetails("shipment", ["carrier", "trackingNumber", "item", "eta", "lastEvent", "stops"]),
);
export type MatterBotShipmentPayload = typeof MatterBotShipmentPayload.Type;

export const MatterBotFlightEnd = Schema.Struct({
  /** IATA or ICAO. */
  airport: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{3,4}$/)),
  city: Schema.optionalKey(text(80)),
  /** Scheduled. Shown in `timeZone`, the airport's own. */
  time: Instant,
  /** A new time when delayed or early. */
  estimated: Schema.optionalKey(Instant),
  timeZone: Schema.optionalKey(TimeZone),
  terminal: Schema.optionalKey(text(20)),
  gate: Schema.optionalKey(text(20)),
});
export type MatterBotFlightEnd = typeof MatterBotFlightEnd.Type;

export const MatterBotFlightStatus = Schema.Literals([
  "scheduled",
  "on_time",
  "delayed",
  "boarding",
  "departed",
  "landed",
  "cancelled",
  "diverted",
]);
export type MatterBotFlightStatus = typeof MatterBotFlightStatus.Type;

export const MatterBotFlightLeg = Schema.Struct({
  airline: Schema.optionalKey(text(80)),
  flightNumber: label(12),
  from: MatterBotFlightEnd,
  to: MatterBotFlightEnd,
  status: Schema.optionalKey(MatterBotFlightStatus),
  seat: Schema.optionalKey(text(12)),
});
export type MatterBotFlightLeg = typeof MatterBotFlightLeg.Type;

export const MatterBotFlightPayload = Schema.Struct({
  legs: Schema.Array(MatterBotFlightLeg).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  confirmation: Schema.optionalKey(text(20)),
  passenger: Schema.optionalKey(text(120)),
});
export type MatterBotFlightPayload = typeof MatterBotFlightPayload.Type;

/** A person or business to reach. Save downloads a vCard; nothing is written to Contacts. */
export const MatterBotContactPayload = Schema.Struct({
  name: label(200),
  kind: Schema.optionalKey(Schema.Literals(["person", "business"])),
  role: Schema.optionalKey(text(120)),
  org: Schema.optionalKey(text(120)),
  company: Schema.optionalKey(text(120)),
  emails: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(10))),
  phones: Schema.optionalKey(Schema.Array(label(40)).check(Schema.isMaxLength(10))),
  address: Schema.optionalKey(text(500)),
  website: Schema.optionalKey(HttpUrl),
  notes: Schema.optionalKey(text(2000)),
}).check(
  hasDetails("contact", ["emails", "phones", "address", "website", "role", "company", "org"]),
);
export type MatterBotContactPayload = typeof MatterBotContactPayload.Type;

/**
 * Times to pick from. Each slot is an instant; `timeZone` is where the thing happens. Clients
 * show the viewer's own zone and name the event's when it differs. The answer is one slot, or
 * none of them with an optional note.
 */
export const MatterBotTimeSlotsPayload = Schema.Struct({
  question: Schema.optionalKey(text(2000)),
  timeZone: TimeZone,
  slots: Schema.Array(
    Schema.Struct({
      id: OptionId,
      start: Instant,
      end: Schema.optionalKey(Instant),
      note: Schema.optionalKey(text(200)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  location: Schema.optionalKey(text(500)),
});
export type MatterBotTimeSlotsPayload = typeof MatterBotTimeSlotsPayload.Type;

export const MatterBotChartPayload = Schema.Struct({
  type: Schema.Literals(["bar", "line", "area", "scatter", "pie", "donut"]),
  labels: Schema.Array(label(100)).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  series: Schema.Array(
    Schema.Struct({
      name: label(100),
      values: Schema.Array(finite).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8)),
  caption: Schema.optionalKey(text(500)),
}).check(
  Schema.makeFilter(({ labels, series, type }) => {
    if (series.some((s) => s.values.length !== labels.length))
      return "Each series needs one value per label.";
    if (type !== "pie" && type !== "donut") return true;
    return (
      (series.length === 1 &&
        series[0]!.values.every((value) => value >= 0) &&
        series[0]!.values.some((value) => value > 0)) ||
      "A pie needs one nonnegative series with a positive total."
    );
  }),
);
export type MatterBotChartPayload = typeof MatterBotChartPayload.Type;

export const MatterBotMetric = Schema.Struct({
  label: label(80),
  value: Schema.Union([finite, label(40)]),
  unit: Schema.optionalKey(text(20)),
  delta: Schema.optionalKey(
    Schema.Struct({
      /** "+12%", "−3 ms". */
      text: label(24),
      direction: Schema.Literals(["up", "down", "flat"]),
      tone: Schema.optionalKey(Schema.Literals(["good", "bad", "neutral"])),
    }),
  ),
  /** Oldest first; drawn as a small line. */
  spark: Schema.optionalKey(
    Schema.Array(finite).check(Schema.isMinLength(2), Schema.isMaxLength(60)),
  ),
  note: Schema.optionalKey(text(120)),
});
export type MatterBotMetric = typeof MatterBotMetric.Type;

const ChartLabel = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export const MatterBotChartPayload = Schema.Struct({
  title: ChartLabel,
  subtitle: Schema.optionalKey(ChartLabel),
  chartType: Schema.Literals(["bar", "line", "area", "pie"]),
  xLabel: Schema.optionalKey(ChartLabel),
  yLabel: Schema.optionalKey(ChartLabel),
  series: Schema.Array(
    Schema.Struct({
      name: ChartLabel,
      data: Schema.Array(
        Schema.Struct({ x: Schema.Union([ChartLabel, Schema.Finite]), y: Schema.Finite }),
      ).check(
        Schema.isMinLength(1, { message: "Supply at least one {x, y} point in each series." }),
        Schema.isMaxLength(500),
      ),
    }),
  ).check(
    Schema.isMinLength(1, { message: "Supply at least one named series with data." }),
    Schema.isMaxLength(12),
  ),
});
export type MatterBotChartPayload = typeof MatterBotChartPayload.Type;

export const MatterBotMetricsPayload = Schema.Struct({
  items: Schema.Array(MatterBotMetric).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
  caption: Schema.optionalKey(text(500)),
});
export type MatterBotMetricsPayload = typeof MatterBotMetricsPayload.Type;

export const MatterBotComparisonOption = Schema.Struct({
  id: OptionId,
  name: label(120),
  subtitle: Schema.optionalKey(text(200)),
  imageUrl: Schema.optionalKey(HttpsUrl),
  url: Schema.optionalKey(HttpUrl),
  /** By row key. A boolean draws a check or a dash. */
  values: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Union([text(200), finite, Schema.Boolean])),
  ),
  pros: Schema.optionalKey(Schema.Array(label(200)).check(Schema.isMaxLength(8))),
  cons: Schema.optionalKey(Schema.Array(label(200)).check(Schema.isMaxLength(8))),
});
export type MatterBotComparisonOption = typeof MatterBotComparisonOption.Type;

/** Options side by side. `pickable` lets the user pick one, which goes to the bot. */
export const MatterBotComparisonPayload = Schema.Struct({
  summary: Schema.optionalKey(text(1000)),
  rows: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        key: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_]{1,40}$/)),
        label: label(80),
      }),
    ).check(Schema.isMaxLength(12)),
  ),
  options: Schema.Array(MatterBotComparisonOption).check(
    Schema.isMinLength(2),
    Schema.isMaxLength(4),
  ),
  recommendedId: Schema.optionalKey(OptionId),
  pickable: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotComparisonPayload = typeof MatterBotComparisonPayload.Type;

/** A stock, fund, index, currency pair or coin, with its price history per range. */
export const MatterBotQuotePayload = Schema.Struct({
  symbol: label(24),
  name: Schema.optionalKey(text(120)),
  exchange: Schema.optionalKey(text(40)),
  price: finite,
  currency: Schema.optionalKey(Currency),
  change: Schema.optionalKey(finite),
  changePercent: Schema.optionalKey(finite),
  marketState: Schema.optionalKey(Schema.Literals(["open", "closed", "pre", "post"])),
  asOf: Schema.optionalKey(Instant),
  /** One line per range ("1D", "1M", "1Y"), oldest point first. */
  series: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        label: label(12),
        points: Schema.Array(finite).check(Schema.isMinLength(2), Schema.isMaxLength(400)),
        /** A level drawn dashed across the chart: the previous close on a 1D range. */
        baseline: Schema.optionalKey(finite),
        /** Under the chart's ends: "9:30 AM" and "4 PM", or "Dec 2025" and "Dec 2026". */
        start: Schema.optionalKey(text(16)),
        end: Schema.optionalKey(text(16)),
      }),
    ).check(Schema.isMaxLength(6)),
  ),
  /** Open, day range, market cap, P/E: the bot's own labels and values. */
  stats: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(12))),
  url: Schema.optionalKey(HttpUrl),
});
export type MatterBotQuotePayload = typeof MatterBotQuotePayload.Type;

export const MatterBotGameTeam = Schema.Struct({
  name: label(80),
  /** "MIN", "GB". */
  short: Schema.optionalKey(text(8)),
  /** Text, so a cricket total ("245/6") or a shootout ("2 (4)") fits. */
  score: Schema.optionalKey(text(16)),
  /** "10–4". */
  record: Schema.optionalKey(text(24)),
  logoUrl: Schema.optionalKey(HttpsUrl),
  winner: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotGameTeam = typeof MatterBotGameTeam.Type;

/** One game or match: home team second, as scoreboards list them. */
export const MatterBotGamePayload = Schema.Struct({
  league: Schema.optionalKey(text(60)),
  status: Schema.Literals(["scheduled", "live", "final", "postponed", "cancelled"]),
  startsAt: Schema.optionalKey(Instant),
  /** "Q3 4:12", "73'", "Top 7th". */
  clock: Schema.optionalKey(text(40)),
  venue: Schema.optionalKey(text(120)),
  teams: Schema.Array(MatterBotGameTeam).check(Schema.isMinLength(2), Schema.isMaxLength(2)),
  /** A line score: period labels, then each team's row in `teams` order. */
  periods: Schema.optionalKey(
    Schema.Struct({
      labels: Schema.Array(label(8)).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
      scores: Schema.Array(Schema.Array(text(8)).check(Schema.isMaxLength(20))).check(
        Schema.isMinLength(2),
        Schema.isMaxLength(2),
      ),
    }),
  ),
  note: Schema.optionalKey(text(200)),
  url: Schema.optionalKey(HttpUrl),
});
export type MatterBotGamePayload = typeof MatterBotGamePayload.Type;

export const MatterBotImage = Schema.Struct({
  url: HttpsUrl,
  /** Read aloud and shown when the picture fails. */
  alt: label(300),
  caption: Schema.optionalKey(text(300)),
  /** The site it came from. */
  source: Schema.optionalKey(text(120)),
  pageUrl: Schema.optionalKey(HttpUrl),
});
export type MatterBotImage = typeof MatterBotImage.Type;

/** Pictures the bot found, as a grid that opens one at a time. */
export const MatterBotImagesPayload = Schema.Struct({
  items: Schema.Array(MatterBotImage).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
});
export type MatterBotImagesPayload = typeof MatterBotImagesPayload.Type;

/** A recipe: the user ticks ingredients off on their own device. */
export const MatterBotRecipePayload = Schema.Struct({
  name: label(200),
  imageUrl: Schema.optionalKey(HttpsUrl),
  description: Schema.optionalKey(text(500)),
  /** "4 servings". */
  servings: Schema.optionalKey(text(40)),
  /** "Prep" "15 min", "Total" "1 hr". */
  times: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(4))),
  ingredients: Schema.Array(
    Schema.Struct({ text: label(200), group: Schema.optionalKey(text(60)) }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  steps: Schema.Array(label(1000)).check(Schema.isMinLength(1), Schema.isMaxLength(40)),
  source: Schema.optionalKey(text(120)),
  sourceUrl: Schema.optionalKey(HttpUrl),
});
export type MatterBotRecipePayload = typeof MatterBotRecipePayload.Type;

export const MatterBotReservationType = Schema.Literals([
  "restaurant",
  "hotel",
  "car",
  "event",
  "activity",
  "other",
]);
export type MatterBotReservationType = typeof MatterBotReservationType.Type;

/** A booking the user already has (a table, a stay, a rental car, tickets). The bot never books. */
export const MatterBotReservationPayload = Schema.Struct({
  type: MatterBotReservationType,
  name: label(200),
  status: Schema.optionalKey(Schema.Literals(["confirmed", "pending", "waitlisted", "cancelled"])),
  start: DateOrInstant,
  end: Schema.optionalKey(DateOrInstant),
  timeZone: Schema.optionalKey(TimeZone),
  partySize: Schema.optionalKey(PositiveInt),
  confirmation: Schema.optionalKey(text(60)),
  address: Schema.optionalKey(text(500)),
  coordinates: Schema.optionalKey(Coordinates),
  phone: Schema.optionalKey(text(40)),
  url: Schema.optionalKey(HttpUrl),
  imageUrl: Schema.optionalKey(HttpsUrl),
  /** Room type, car class, seats: the bot's own labels and values. */
  details: Schema.optionalKey(Schema.Array(MatterBotCardPreviewRow).check(Schema.isMaxLength(12))),
  notes: Schema.optionalKey(text(1000)),
});
export type MatterBotReservationPayload = typeof MatterBotReservationPayload.Type;

export const MatterBotCardActionName = Schema.Literals([
  /** Drafts: replace the content with the user's edit (a new revision). */
  "edit",
  /** Drafts: send this revision exactly. */
  "send",
  /** Email drafts: keep it as a draft in the mailbox instead. */
  "save_draft",
  /** Drafts: drop it. */
  "discard",
  /** Choice, form and time slots: the user's answer. Product, places, comparison: the pick. */
  "submit",
  "confirm",
  "cancel",
  /** Event: created in the bound calendar, or downloaded as .ics without one. */
  "add",
  /** Event: the user proposes another time in words. */
  "suggest_time",
  /** Any open card: the user waves it away. */
  "dismiss",
  /** An expired draft: open it again. */
  "reopen",
  /** Learned: keep the lines in `ids`, or every open one. */
  "keep",
  /** Learned and memory: remove the lines in `ids` from memory. */
  "forget",
  /** Learned and memory: take back keep or forget for the lines in `ids` (a forgotten one returns). */
  "undo",
]);
export type MatterBotCardActionName = typeof MatterBotCardActionName.Type;

/**
 * Where a send rule applies: the bot's AgentMail inbox, a Gmail account, or a chat channel. A rule
 * names one exact recipient on one of them (an address, a channel or chat id, a handle).
 */
export const MatterBotRuleChannel = Schema.Literals([
  "agentmail",
  "gmail",
  "slack",
  "telegram",
  "discord",
  "imessage",
]);
export type MatterBotRuleChannel = typeof MatterBotRuleChannel.Type;

/**
 * `send_to`: the bot's drafts to this recipient send without a click. `auto_reply`: the bot's
 * final answer to a message from this conversation is posted back there (Slack, Telegram,
 * Discord). Only the user's click on a card writes one; only an access manager revokes one.
 */
export const MatterBotRuleKind = Schema.Literals(["send_to", "auto_reply"]);
export type MatterBotRuleKind = typeof MatterBotRuleKind.Type;

export const MatterBotRuleRef = Schema.Struct({
  id: TrimmedNonEmptyString,
  kind: MatterBotRuleKind,
  label: text(320),
});
export type MatterBotRuleRef = typeof MatterBotRuleRef.Type;

export const MatterBotRule = Schema.Struct({
  ...MatterBotRuleRef.fields,
  botId: TrimmedNonEmptyString,
  channel: MatterBotRuleChannel,
  recipient: TrimmedNonEmptyString,
  /** Slack `auto_reply` scoped to one thread; null covers the whole conversation. */
  threadTs: Schema.NullOr(Schema.String),
  /** The card whose Send saved it. */
  sourceCardId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
});
export type MatterBotRule = typeof MatterBotRule.Type;

/** `GET /api/mattr/native-bots/:id/rules`: the bot's rules in force. */
export const MatterBotRulesResponse = Schema.Struct({ rules: Schema.Array(MatterBotRule) });
export type MatterBotRulesResponse = typeof MatterBotRulesResponse.Type;

const FormValue = Schema.Union([text(4000), Schema.Number, Schema.Boolean]);

/** What happened to a card. Present once the user acted (or a send failed). */
export const MatterBotCardResult = Schema.Struct({
  action: MatterBotCardActionName,
  revision: PositiveInt,
  at: Schema.String,
  /** Choice; a pick (product, places, comparison, time slot). Time slots: none, none of these. */
  ids: Schema.optionalKey(Schema.Array(OptionId)),
  other: Schema.optionalKey(text(2000)),
  /** Form. */
  values: Schema.optionalKey(Schema.Record(Schema.String, FormValue)),
  /** Suggest time. */
  note: Schema.optionalKey(text(2000)),
  /** A send: the channel's id for what went out, when it gave one. */
  externalId: Schema.optionalKey(text(512)),
  /** Add: the created event's page in its calendar, when the calendar gave one. */
  url: Schema.optionalKey(HttpsUrl),
  /** Save draft: the mailbox draft's id. */
  draftId: Schema.optionalKey(text(512)),
  /** A failed send. `uncertain`: it may have gone out, so check before sending again. */
  error: Schema.optionalKey(Schema.Struct({ message: text(2000), uncertain: Schema.Boolean })),
  /** A send nobody clicked: the rules that allowed it. */
  allowedBy: Schema.optionalKey(Schema.Array(MatterBotRuleRef)),
  /** Rules the user's Send saved along with it. */
  savedRules: Schema.optionalKey(Schema.Array(MatterBotRuleRef)),
});
export type MatterBotCardResult = typeof MatterBotCardResult.Type;

const cardFields = {
  id: MatterBotCardId,
  botId: TrimmedNonEmptyString,
  /** The chat the card is in; the user's decisions are queued to it. */
  threadId: TrimmedNonEmptyString,
  runId: Schema.NullOr(Schema.String),
  /** Starts at 1; every edit, by the bot or the user, adds one. */
  revision: PositiveInt,
  state: MatterBotCardState,
  title: Schema.NullOr(text(200)),
  result: Schema.NullOr(MatterBotCardResult),
  origin: MatterBotCardOrigin,
  /** Who wrote the current revision. */
  editedBy: Schema.Literals(["bot", "user"]),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
};

const card = <K extends MatterBotCardKind, P extends Schema.Top>(kind: K, payload: P) =>
  Schema.Struct({ ...cardFields, kind: Schema.Literal(kind), payload });

export const MatterBotCard = Schema.Union([
  card("email_draft", MatterBotEmailDraftPayload),
  card("message_draft", MatterBotMessageDraftPayload),
  card("choice", MatterBotChoicePayload),
  card("form", MatterBotFormPayload),
  card(
    "confirm",
    Schema.Struct({
      ...MatterBotConfirmPayload.fields,
      alwaysLabel: Schema.optionalKey(label(40)),
      secretAction: Schema.optionalKey(Schema.Literals(["save", "replace", "remove"])),
    }),
  ),
  card("event", MatterBotEventPayload),
  card("table", MatterBotTablePayload),
  card("link", MatterBotLinkPayload),
  card("file", MatterBotFilePayload),
  card("checklist", MatterBotChecklistPayload),
  card("connect", MatterBotConnectPayload),
  card("weather", MatterBotWeatherPayload),
  card("place", MatterBotPlacePayload),
  card("product", MatterBotProductPayload),
  card("shipment", MatterBotShipmentPayload),
  card("flight", MatterBotFlightPayload),
  card("contact", MatterBotContactPayload),
  card("time_slots", MatterBotTimeSlotsPayload),
  card("chart", MatterBotChartPayload),
  card("metrics", MatterBotMetricsPayload),
  card("chart", MatterBotChartPayload),
  card("plot", MatterBotChartPayload),
  card("comparison", MatterBotComparisonPayload),
  card("places", MatterBotPlacesPayload),
  card("quote", MatterBotQuotePayload),
  card("game", MatterBotGamePayload),
  card("images", MatterBotImagesPayload),
  card("recipe", MatterBotRecipePayload),
  card("reservation", MatterBotReservationPayload),
  card("learned", MatterBotLearnedPayload),
  card("memory", MatterBotMemoryPayload),
]);
export type MatterBotCard = typeof MatterBotCard.Type;
export type MatterBotCardOf<K extends MatterBotCardKind> = Extract<MatterBotCard, { kind: K }>;

/** The kind and content of a card, as a bot writes or revises it. */
export const MatterBotCardContent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("email_draft"), payload: MatterBotEmailDraftPayload }),
  Schema.Struct({ kind: Schema.Literal("message_draft"), payload: MatterBotMessageDraftPayload }),
  Schema.Struct({ kind: Schema.Literal("choice"), payload: MatterBotChoicePayload }),
  Schema.Struct({ kind: Schema.Literal("form"), payload: MatterBotFormPayload }),
  Schema.Struct({ kind: Schema.Literal("confirm"), payload: MatterBotConfirmPayload }),
  Schema.Struct({ kind: Schema.Literal("event"), payload: MatterBotEventPayload }),
  Schema.Struct({ kind: Schema.Literal("table"), payload: MatterBotTablePayload }),
  Schema.Struct({ kind: Schema.Literal("link"), payload: MatterBotLinkPayload }),
  Schema.Struct({ kind: Schema.Literal("file"), payload: MatterBotFilePayload }),
  Schema.Struct({ kind: Schema.Literal("checklist"), payload: MatterBotChecklistPayload }),
  Schema.Struct({ kind: Schema.Literal("connect"), payload: MatterBotConnectPayload }),
  Schema.Struct({ kind: Schema.Literal("weather"), payload: MatterBotWeatherPayload }),
  Schema.Struct({ kind: Schema.Literal("place"), payload: MatterBotPlacePayload }),
  Schema.Struct({ kind: Schema.Literal("product"), payload: MatterBotProductPayload }),
  Schema.Struct({ kind: Schema.Literal("shipment"), payload: MatterBotShipmentPayload }),
  Schema.Struct({ kind: Schema.Literal("flight"), payload: MatterBotFlightPayload }),
  Schema.Struct({ kind: Schema.Literal("contact"), payload: MatterBotContactPayload }),
  Schema.Struct({ kind: Schema.Literal("time_slots"), payload: MatterBotTimeSlotsPayload }),
  Schema.Struct({ kind: Schema.Literal("chart"), payload: MatterBotChartPayload }),
  Schema.Struct({ kind: Schema.Literal("metrics"), payload: MatterBotMetricsPayload }),
  Schema.Struct({ kind: Schema.Literal("chart"), payload: MatterBotChartPayload }),
  Schema.Struct({ kind: Schema.Literal("plot"), payload: MatterBotChartPayload }),
  Schema.Struct({ kind: Schema.Literal("comparison"), payload: MatterBotComparisonPayload }),
  Schema.Struct({ kind: Schema.Literal("places"), payload: MatterBotPlacesPayload }),
  Schema.Struct({ kind: Schema.Literal("quote"), payload: MatterBotQuotePayload }),
  Schema.Struct({ kind: Schema.Literal("game"), payload: MatterBotGamePayload }),
  Schema.Struct({ kind: Schema.Literal("images"), payload: MatterBotImagesPayload }),
  Schema.Struct({ kind: Schema.Literal("recipe"), payload: MatterBotRecipePayload }),
  Schema.Struct({ kind: Schema.Literal("reservation"), payload: MatterBotReservationPayload }),
]);
export type MatterBotCardContent = typeof MatterBotCardContent.Type;

/** What a card tool's output names. The card's live state is read from the host. */
export const MatterBotCardRef = Schema.Struct({
  cardId: MatterBotCardId,
  kind: MatterBotCardKind,
  revision: PositiveInt,
});
export type MatterBotCardRef = typeof MatterBotCardRef.Type;

const isCardRef = Schema.is(MatterBotCardRef);
/** The card a tool output places, if any; tolerant of anything else. */
export const readMatterBotCardRef = (value: unknown): MatterBotCardRef | undefined =>
  isCardRef(value)
    ? { cardId: value.cardId, kind: value.kind, revision: value.revision }
    : undefined;

/**
 * The user's edit of a draft. Email drafts take every field (`attachments` lists the files to
 * keep, each uploaded to or already on this card); message drafts take `text`.
 */
export const MatterBotCardDraftEdit = Schema.Struct({
  to: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  cc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  bcc: Schema.optionalKey(Schema.Array(EmailAddress).check(Schema.isMaxLength(50))),
  subject: Schema.optionalKey(text(998)),
  attachments: Schema.optionalKey(EmailAttachments),
  text: NonBlankString.check(Schema.isMaxLength(100_000)),
});
export type MatterBotCardDraftEdit = typeof MatterBotCardDraftEdit.Type;

/**
 * `POST …/cards/:cardId/actions`. A stale `expectedRevision` answers 409 `{ error, card }`; a
 * repeated `actionId` changes nothing. Sending a draft approves that exact revision.
 */
export const MatterBotCardActionRequest = Schema.Struct({
  action: MatterBotCardActionName,
  /** The revision on screen. A newer one on the host answers 409 with the current card. */
  expectedRevision: PositiveInt,
  /** A fresh id per click; a retried request with the same id changes nothing. */
  actionId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{8,80}$/)),
  /** `edit`. */
  draft: Schema.optionalKey(MatterBotCardDraftEdit),
  /** `submit` on a choice; the lines `keep` and `forget` act on. */
  ids: Schema.optionalKey(Schema.Array(OptionId).check(Schema.isMaxLength(50))),
  other: Schema.optionalKey(text(2000)),
  /** `submit` on a form. */
  values: Schema.optionalKey(Schema.Record(Schema.String, FormValue)),
  /** `suggest_time`. */
  note: Schema.optionalKey(text(2000)),
  /** Submitted only with a host credential request. Never included in a card or receipt. */
  secret: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8192))),
  /**
   * `confirm`: remember this connector permission.
   * `send`: once it has gone out, let the bot send to these recipients without asking. Needs
   * access-management rights; see `matterBotCardRuleOffers`.
   */
  alwaysAllow: Schema.optionalKey(Schema.Boolean),
  /** `send` on a Slack, Telegram or Discord draft: post the bot's replies here without asking. */
  autoReply: Schema.optionalKey(Schema.Boolean),
});
export type MatterBotCardActionRequest = typeof MatterBotCardActionRequest.Type;

/**
 * `POST …/cards/:cardId/attachments`: a file the user adds to an open email draft. It joins the
 * draft only with the next `edit` that lists it; `GET …/attachments/:id` returns a file's bytes.
 */
export const MatterBotCardAttachmentUpload = Schema.Struct({
  name: label(255),
  contentType: text(255),
  contentBase64: Schema.String.check(
    Schema.isMaxLength(Math.ceil(MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES / 3) * 4),
  ),
});
export type MatterBotCardAttachmentUpload = typeof MatterBotCardAttachmentUpload.Type;

export const MatterBotCardAttachmentResponse = Schema.Struct({
  attachment: MatterBotEmailDraftAttachment,
});
export type MatterBotCardAttachmentResponse = typeof MatterBotCardAttachmentResponse.Type;

export const MatterBotCardResponse = Schema.Struct({ card: MatterBotCard });
export type MatterBotCardResponse = typeof MatterBotCardResponse.Type;

export const MatterBotCardsResponse = Schema.Struct({ cards: Schema.Array(MatterBotCard) });
export type MatterBotCardsResponse = typeof MatterBotCardsResponse.Type;

/** On the card stream. Clients keep the copy with the higher revision. */
export const MatterBotCardEvent = Schema.Struct({
  type: Schema.Literal("card.updated"),
  card: MatterBotCard,
});
export type MatterBotCardEvent = typeof MatterBotCardEvent.Type;

const isPickable = (payload: unknown) =>
  typeof payload === "object" &&
  payload !== null &&
  (payload as { readonly pickable?: unknown }).pickable === true;

/** The actions a card offers in its current state. A host refuses any other. */
export const matterBotCardActions = (
  card: Pick<MatterBotCard, "kind" | "state" | "origin" | "result"> & {
    readonly payload?: unknown;
  },
): readonly MatterBotCardActionName[] => {
  // Memory lines stay correctable once every one is decided.
  if (card.kind === "learned" && card.state === "done") return ["undo"];
  if (card.state === "expired")
    return card.kind === "email_draft" || card.kind === "message_draft" ? ["reopen"] : [];
  if (card.state === "failed" && card.kind === "confirm") return ["dismiss"];
  if (card.state === "failed" && card.kind === "event")
    return card.result?.error?.uncertain === true
      ? ["dismiss"]
      : ["add", "suggest_time", "dismiss"];
  if (card.state === "failed")
    return card.result?.error?.uncertain === true
      ? ["edit", "discard"]
      : ["send", "edit", "discard"];
  if (card.state !== "open") return [];
  switch (card.kind) {
    case "email_draft":
      return ["send", "edit", "save_draft", "discard"];
    case "message_draft":
      return ["send", "edit", "discard"];
    case "choice":
    case "form":
    case "time_slots":
      return ["submit", "dismiss"];
    case "product":
    case "comparison":
    case "places":
      return isPickable(card.payload) ? ["submit", "dismiss"] : ["dismiss"];
    case "confirm":
      return ["confirm", "cancel"];
    case "event":
      return ["add", "suggest_time", "dismiss"];
    case "learned":
      return ["keep", "forget", "undo"];
    case "memory":
      return ["forget", "undo", "dismiss"];
    default:
      return ["dismiss"];
  }
};

/**
 * The rules a draft's Send can save. A group iMessage never takes one: its recipients can change
 * under the same chat.
 */
export const matterBotCardRuleOffers = (
  card: MatterBotCard,
): { readonly alwaysAllow: boolean; readonly autoReply: boolean } => {
  if (!matterBotCardActions(card).includes("send")) return { alwaysAllow: false, autoReply: false };
  if (card.kind === "email_draft") return { alwaysAllow: true, autoReply: false };
  if (card.kind !== "message_draft") return { alwaysAllow: false, autoReply: false };
  const channel = card.payload.channel;
  return {
    alwaysAllow: channel !== "imessage" || card.payload.handle !== undefined,
    autoReply: channel === "slack" || channel === "telegram" || channel === "discord",
  };
};

const RECEIPT_PREFIX = "matter-card:";

/**
 * The id of the queued message that tells the bot what the user did. Clients draw that message
 * as a receipt under its card, not as a user bubble.
 */
export const matterBotCardReceiptId = (
  cardId: string,
  revision: number,
  action: MatterBotCardActionName,
) => `${RECEIPT_PREFIX}${cardId}:${revision}:${action}`;

const isActionName = Schema.is(MatterBotCardActionName);
/** The card a receipt message answers, from its message id; null for any other message. */
export const parseMatterBotCardReceiptId = (
  messageId: string,
): {
  readonly cardId: MatterBotCardId;
  readonly revision: number;
  readonly action: MatterBotCardActionName;
} | null => {
  if (!messageId.startsWith(RECEIPT_PREFIX)) return null;
  const [cardId, revision, action] = messageId.slice(RECEIPT_PREFIX.length).split(":");
  const n = Number(revision);
  if (!cardId || !/^mbc_[a-z0-9]{12,40}$/.test(cardId) || !Number.isSafeInteger(n) || n < 1)
    return null;
  return isActionName(action) ? { cardId, revision: n, action } : null;
};
