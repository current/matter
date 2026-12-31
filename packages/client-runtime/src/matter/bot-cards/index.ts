// oxlint-disable effecttsgo/global-date -- Card times are formatted for the viewer's clock.
/**
 * Pure rules the bot result cards share across clients: which glyph a forecast takes, where a
 * shipment stands, how a slot reads in two zones, what a contact saves as. Copy stays per client.
 */
import {
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT,
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  matterBotEmailDraftSupports,
  type MatterBotEmailDraftAttachment,
  type MatterBotEmailDraftSource,
  type MatterBotCard,
  type MatterBotCardKind,
  type MatterBotEventPayload,
  type MatterBotFormField,
  type MatterBotContactPayload,
  type MatterBotFlightLeg,
  type MatterBotFlightStatus,
  type MatterBotPlacePayload,
  type MatterBotRecipePayload,
  type MatterBotReservationPayload,
  type MatterBotShipmentPayload,
  type MatterBotWeatherCondition,
  type MatterBotWeatherPayload,
} from "@t3tools/contracts/matterBotCards";

const readableName = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/^./, (first) => first.toUpperCase());

function shortValue(key: string, value: unknown): string {
  if (/password|secret|token|authorization|api[_-]?key/i.test(key)) return "••••";
  if (key === "code" && typeof value === "string") {
    const hosts = new Set<string>();
    for (const [link] of value.matchAll(/https?:\/\/[^\s"'`]+/g)) {
      try {
        hosts.add(new URL(link).hostname);
      } catch {
        continue;
      }
    }
    return ["JavaScript", ...hosts].join(" · ");
  }
  if (Array.isArray(value)) return value.map((item) => shortValue(key, item)).join(", ");
  if (value && typeof value === "object")
    return Object.entries(value)
      .map(([k, v]) => `${readableName(k)} · ${shortValue(k, v)}`)
      .join(", ");
  if (typeof value === "string" && /^[\x5b{]/.test(value.trim())) return "…";
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Only host-issued approvals have alwaysLabel. Older hosts store the exact call in a JSON fence. */
export function connectorApproval(payload: {
  body: string;
  alwaysLabel?: string;
  secretAction?: string;
}) {
  if (!payload.alwaysLabel || payload.secretAction) return null;
  const raw = /^~~~json\n([\s\S]+)\n~~~$/.exec(payload.body)?.[1];
  if (!raw) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (
      !data ||
      typeof data !== "object" ||
      !("server" in data) ||
      typeof data.server !== "string" ||
      !("tool" in data) ||
      typeof data.tool !== "string" ||
      !("arguments" in data) ||
      !data.arguments ||
      typeof data.arguments !== "object" ||
      Array.isArray(data.arguments)
    )
      return null;
    const fields = Object.entries(data.arguments).filter(
      ([key, value]) => key !== "op" || value !== data.tool,
    );
    const rows = fields.slice(0, 4).map(([key, value]) => {
      const summary = shortValue(key, value);
      return {
        label: readableName(key),
        value: summary.length > 100 ? summary.slice(0, 99) + "…" : summary || "…",
      };
    });
    const server = data.server
      .replace(/^API\/([^/]+)\/.+$/, "$1")
      .replace(/^Google\/(gmail|calendar)\/([^/]+)\/.+$/, "$2");
    return {
      action: readableName(data.tool),
      server: server.includes("@") || server.includes(".") ? server : readableName(server),
      rows,
      details: JSON.stringify(data, null, 2),
    };
  } catch {
    return null;
  }
}

const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

const isEmailAddress = (value: string) => value.length <= 320 && ADDRESS.test(value);

/** Addresses typed into one field, split on commas, semicolons and spaces; `Name <a@b.c>` keeps the address. */
export function parseAddressList(text: string): readonly string[] {
  return text
    .replace(/[^<>,;]*<([^<>\s]+)>/g, " $1 ")
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export interface EmailDraftFields {
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly text: string;
  readonly attachments: readonly MatterBotEmailDraftAttachment[];
}

export type EmailDraftProblem =
  | { readonly kind: "no_recipient" }
  | { readonly kind: "one_recipient" }
  | { readonly kind: "bad_address"; readonly address: string }
  | { readonly kind: "too_many_files" }
  | { readonly kind: "too_large" }
  | { readonly kind: "no_text" };

/** The first thing that keeps an edited email from saving, or null. Mirrors the host's checks. */
export function emailDraftProblem(
  from: MatterBotEmailDraftSource,
  fields: EmailDraftFields,
): EmailDraftProblem | null {
  const supports = matterBotEmailDraftSupports(from);
  const to = parseAddressList(fields.to);
  const others = [
    ...(supports.cc ? parseAddressList(fields.cc) : []),
    ...(supports.bcc ? parseAddressList(fields.bcc) : []),
  ];
  if (to.length === 0) return { kind: "no_recipient" };
  if (to.length > supports.maxTo) return { kind: "one_recipient" };
  const bad = [...to, ...others].find((address) => !isEmailAddress(address));
  if (bad) return { kind: "bad_address", address: bad };
  const problem = attachmentProblem(fields.attachments);
  if (problem) return problem;
  if (fields.text.trim().length === 0) return { kind: "no_text" };
  return null;
}

export function attachmentProblem(
  files: readonly Pick<MatterBotEmailDraftAttachment, "size">[],
): EmailDraftProblem | null {
  if (files.length > MATTER_BOT_EMAIL_ATTACHMENT_MAX_COUNT) return { kind: "too_many_files" };
  if (files.reduce((sum, file) => sum + file.size, 0) > MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES)
    return { kind: "too_large" };
  return null;
}

/** Room left for more files on a draft, in bytes. */
export const attachmentBytesLeft = (
  files: readonly Pick<MatterBotEmailDraftAttachment, "size">[],
) =>
  Math.max(
    0,
    MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES - files.reduce((sum, f) => sum + f.size, 0),
  );

export function weatherDisplay(
  payload: MatterBotWeatherPayload,
  unit: MatterBotWeatherPayload["unit"],
) {
  const convert = (value: number) =>
    unit === payload.unit ? value : unit === "c" ? ((value - 32) * 5) / 9 : (value * 9) / 5 + 32;
  const now = payload.now;
  const forecast = (payload.forecast ?? []).map((slot) => ({
    ...slot,
    ...(slot.temp === undefined ? {} : { temp: convert(slot.temp) }),
    ...(slot.high === undefined ? {} : { high: convert(slot.high) }),
    ...(slot.low === undefined ? {} : { low: convert(slot.low) }),
  }));
  return {
    now: now && {
      ...now,
      temp: convert(now.temp),
      feelsLike: now.feelsLike === undefined ? undefined : convert(now.feelsLike),
    },
    high: payload.high === undefined ? undefined : convert(payload.high),
    low: payload.low === undefined ? undefined : convert(payload.low),
    hourly: forecast.filter((slot) => slot.high === undefined && slot.low === undefined),
    daily: forecast.filter((slot) => slot.high !== undefined || slot.low !== undefined),
  };
}

/** A weather glyph by meaning; each client maps it to its own symbol set. */
export type WeatherGlyph =
  | "sun"
  | "moon"
  | "cloud-sun"
  | "cloud-moon"
  | "cloud"
  | "fog"
  | "drizzle"
  | "rain"
  | "heavy-rain"
  | "thunderstorm"
  | "snow"
  | "sleet"
  | "hail"
  | "wind";

export function weatherGlyph(condition: MatterBotWeatherCondition, isDay = true): WeatherGlyph {
  switch (condition) {
    case "clear":
      return isDay ? "sun" : "moon";
    case "partly_cloudy":
      return isDay ? "cloud-sun" : "cloud-moon";
    case "cloudy":
      return "cloud";
    case "heavy_rain":
      return "heavy-rain";
    default:
      return condition;
  }
}

export function forecastTemperature(
  slot: NonNullable<MatterBotWeatherPayload["forecast"]>[number],
  unit?: MatterBotWeatherPayload["unit"],
) {
  const temperatures = slot.temp === undefined ? [slot.high, slot.low] : [slot.temp];
  const text = temperatures
    .filter((value) => value !== undefined)
    .map((value) => `${Math.round(value)}°`)
    .join(" / ");
  return text && unit ? text + unit.toUpperCase() : text;
}

export function forecastTemperatureBound(
  slot: NonNullable<MatterBotWeatherPayload["forecast"]>[number],
): "high" | "low" | null {
  if (slot.temp !== undefined) return null;
  if (slot.high !== undefined && slot.low === undefined) return "high";
  if (slot.low !== undefined && slot.high === undefined) return "low";
  return null;
}

export type CardStepState = "done" | "current" | "upcoming" | "failed";
export type CardTone = "success" | "warning" | "danger" | "accent" | "neutral";

const SHIPMENT_STAGES = ["ordered", "shipped", "out_for_delivery", "delivered"] as const;
export type ShipmentStep = (typeof SHIPMENT_STAGES)[number];

/**
 * The stepper: stages reached are done, the current one is current; an exception fails the
 * stage after the last one reached.
 */
export function shipmentSteps(
  payload: Pick<MatterBotShipmentPayload, "stage" | "reached">,
): ReadonlyArray<{ readonly stage: ShipmentStep; readonly state: CardStepState }> {
  const exception = payload.stage === "exception";
  const at = SHIPMENT_STAGES.indexOf(
    exception ? (payload.reached ?? "ordered") : (payload.stage as ShipmentStep),
  );
  return SHIPMENT_STAGES.map((stage, index) => ({
    stage,
    state:
      index < at || (index === at && (stage === "delivered" || exception))
        ? "done"
        : index === at
          ? "current"
          : exception && index === at + 1
            ? "failed"
            : "upcoming",
  }));
}

export function flightStatusTone(status: MatterBotFlightStatus | undefined): CardTone | null {
  switch (status) {
    case undefined:
      return null;
    case "on_time":
    case "landed":
      return "success";
    case "delayed":
    case "diverted":
      return "warning";
    case "cancelled":
      return "danger";
    case "boarding":
    case "departed":
      return "accent";
    case "scheduled":
      return "neutral";
  }
}

/** The polyline of a sparkline in a `width`×`height` box, inset by `pad` so the stroke shows. */
export function sparklinePoints(
  values: ReadonlyArray<number>,
  width: number,
  height: number,
  pad = 1.5,
): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = (width - pad * 2) / (values.length - 1);
  return values
    .map((value, index) => {
      const x = pad + index * step;
      // A flat series sits in the middle rather than on the floor.
      const y = max === min ? height / 2 : pad + (1 - (value - min) / span) * (height - pad * 2);
      return `${round(x)},${round(y)}`;
    })
    .join(" ");
}

/**
 * A price chart's line and the area under it, as SVG path data, in a `width`×`height` box, plus
 * the height of a `baseline` (the previous close) on the same scale, which widens to include it.
 */
export function chartPaths(
  values: ReadonlyArray<number>,
  width: number,
  height: number,
  pad = 2,
  baseline?: number,
): { readonly line: string; readonly area: string; readonly baselineY: number | null } {
  if (values.length < 2) return { line: "", area: "", baselineY: null };
  const scale = baseline === undefined ? values : [...values, baseline];
  const min = Math.min(...scale);
  const max = Math.max(...scale);
  const span = max - min || 1;
  const yOf = (value: number) =>
    max === min ? height / 2 : pad + (1 - (value - min) / span) * (height - pad * 2);
  const step = (width - pad * 2) / (values.length - 1);
  const points = values.map((value, index) => `${round(pad + index * step)},${round(yOf(value))}`);
  const line = `M${points.join(" L")}`;
  const firstX = points[0]!.split(",")[0];
  const lastX = points.at(-1)!.split(",")[0];
  return {
    line,
    area: `${line} L${lastX},${height} L${firstX},${height} Z`,
    baselineY: baseline === undefined ? null : round(yOf(baseline)),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

const offsetMinutes = (date: Date, timeZone: string): number | null => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).formatToParts(date);
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const local = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"));
    return Math.round((local - Math.floor(date.getTime() / 60_000) * 60_000) / 60_000);
  } catch {
    return null;
  }
};

/** Whether two zones read the same clock at this instant (so the event's zone needs no mention). */
export function sameClock(date: Date, a: string, b: string): boolean {
  if (a === b) return true;
  const left = offsetMinutes(date, a);
  return left !== null && left === offsetMinutes(date, b);
}

/** `2026-12-15` as a local calendar day; any other value as the instant it names. */
export function parseCardDate(
  value: string,
): { readonly date: Date; readonly dateOnly: boolean } | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : { date, dateOnly: day !== null };
}

function defaultUseAppleMaps(): boolean {
  const nav = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  const platform = nav?.platform ?? "";
  const ua = nav?.userAgent ?? "";
  if (!platform && !ua) return true;
  return /mac|iphone|ipad|ipod/i.test(platform) || /macintosh|iphone|ipad|ipod/i.test(ua);
}

/** Map directions to a place: Apple Maps on Apple clients, Google Maps elsewhere. */
export function placeDirectionsUrl(
  place: Pick<MatterBotPlacePayload, "name" | "address" | "coordinates">,
  options?: { readonly appleMaps?: boolean },
): string {
  const useAppleMaps = options?.appleMaps ?? defaultUseAppleMaps();
  if (!useAppleMaps) {
    const params = new URLSearchParams({ api: "1" });
    params.set(
      "destination",
      place.coordinates
        ? `${place.coordinates.lat},${place.coordinates.lon}`
        : [place.name, place.address].filter(Boolean).join(", "),
    );
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }
  const params = new URLSearchParams();
  if (place.coordinates) {
    params.set("daddr", `${place.coordinates.lat},${place.coordinates.lon}`);
    params.set("q", place.name);
  } else {
    params.set("daddr", [place.name, place.address].filter(Boolean).join(", "));
  }
  return `https://maps.apple.com/?${params.toString()}`;
}

/** A `tel:` link for a number as written; null when it has no digits. */
export function telUrl(phone: string): string | null {
  const dial = phone.replace(/[^\d+*#]/g, "");
  return /\d/.test(dial) ? `tel:${dial}` : null;
}

/** "$$" for a price level of 2. */
export const priceLevelText = (level: number) => "$".repeat(Math.max(1, Math.min(4, level)));

/** A price in its currency, in the viewer's locale; a bare number without one. */
export function formatPrice(amount: number, currency: string | undefined, locale?: string): string {
  if (currency) {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount);
    } catch {
      // An unknown code falls through to the plain number with the code after it.
      return `${amount.toLocaleString(locale)} ${currency}`;
    }
  }
  return amount.toLocaleString(locale, { maximumFractionDigits: 2 });
}

const vText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");

/** vCard 3.0, which Contacts on macOS and iOS, Outlook and Google all import. */
export function contactVCard(contact: MatterBotContactPayload): string {
  const business = contact.kind === "business";
  const [first, ...rest] = contact.name.trim().split(/\s+/);
  const family = business ? "" : (rest.pop() ?? "");
  const given = business ? "" : [first, ...rest].join(" ");
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `FN:${vText(contact.name)}`,
    `N:${vText(family)};${vText(business ? "" : given)};;;`,
    ...(business || (contact.company ?? contact.org)
      ? [`ORG:${vText(business ? contact.name : (contact.company ?? contact.org ?? ""))}`]
      : []),
    ...(contact.role ? [`TITLE:${vText(contact.role)}`] : []),
    ...(contact.emails ?? []).map((email) => `EMAIL;TYPE=INTERNET:${email}`),
    ...(contact.phones ?? []).map((phone) => `TEL;TYPE=VOICE:${vText(phone)}`),
    ...(contact.address ? [`ADR:;;${vText(contact.address)};;;;`] : []),
    ...(contact.website ? [`URL:${contact.website}`] : []),
    ...(contact.notes ? [`NOTE:${vText(contact.notes)}`] : []),
    ...(business ? ["X-ABShowAs:COMPANY"] : []),
    "END:VCARD",
    "",
  ];
  return lines.join("\r\n");
}

/** The contact as plain lines, for the clipboard. */
export function contactText(contact: MatterBotContactPayload): string {
  return [
    contact.name,
    [contact.role, contact.kind === "business" ? undefined : (contact.company ?? contact.org)]
      .filter(Boolean)
      .join(", "),
    ...(contact.emails ?? []),
    ...(contact.phones ?? []),
    contact.address,
    contact.website,
  ]
    .filter((line): line is string => Boolean(line && line.trim()))
    .join("\n");
}

/** A file name from a title: letters, digits, dots and dashes. */
export const cardFileName = (title: string, fallback: string, extension: string) =>
  `${
    title
      .replace(/[^\p{L}\p{N}.-]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || fallback
  }.${extension}`;

const icsStamp = (date: Date) =>
  date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");

const isCalendarDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** `DTSTART;VALUE=DATE:20261215` for a calendar day, `DTSTART:20261215T190000Z` for an instant. */
function icsWhen(name: string, value: string): string | null {
  if (isCalendarDay(value)) return `${name};VALUE=DATE:${value.replace(/-/g, "")}`;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : `${name}:${icsStamp(date)}`;
}

/**
 * A booking as an .ics file. A stay's check-out day is its exclusive end, as calendars read
 * all-day events; an end of the other kind than the start is left out, since both must match.
 */
export function reservationIcs(
  id: string,
  payload: MatterBotReservationPayload,
  now: Date = new Date(),
): string {
  const start = icsWhen("DTSTART", payload.start);
  const end =
    payload.end && isCalendarDay(payload.end) === isCalendarDay(payload.start)
      ? icsWhen("DTEND", payload.end)
      : null;
  const description = [
    payload.confirmation ? `Confirmation: ${payload.confirmation}` : null,
    payload.partySize ? `Party: ${payload.partySize}` : null,
    ...(payload.details ?? []).map((row) => `${row.label}: ${row.value}`),
    payload.notes ?? null,
  ].filter((line): line is string => Boolean(line && line.trim()));
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Matter//Bot card//EN",
    "BEGIN:VEVENT",
    `UID:${id}@matter`,
    `DTSTAMP:${icsStamp(now)}`,
    ...(start ? [start] : []),
    ...(end ? [end] : []),
    `SUMMARY:${vText(payload.name)}`,
    ...(payload.address ? [`LOCATION:${vText(payload.address)}`] : []),
    ...(description.length > 0 ? [`DESCRIPTION:${vText(description.join("\n"))}`] : []),
    ...(payload.url ? [`URL:${payload.url}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/** A recipe's ingredients as plain lines, each group under its name, for a shopping list. */
export function recipeIngredientsText(
  payload: Pick<MatterBotRecipePayload, "ingredients">,
): string {
  const lines: string[] = [];
  let group: string | undefined;
  for (const item of payload.ingredients) {
    if (item.group && item.group !== group) {
      if (lines.length > 0) lines.push("");
      lines.push(item.group);
    }
    group = item.group;
    lines.push(`- ${item.text}`);
  }
  return lines.join("\n");
}

export * from "./store.ts";

/** Kinds that wait on the user while open, so they show Needs you. */
const MATTER_BOT_CARD_ASK_KINDS: ReadonlySet<MatterBotCardKind> = new Set([
  "email_draft",
  "message_draft",
  "choice",
  "form",
  "confirm",
  "event",
  "connect",
  "time_slots",
]);

/** What a card's status pill says, by meaning; each client words it. */
export type BotCardStatusKey =
  | "needs_you"
  | "sending"
  | "adding"
  | "failed"
  | "expired"
  | "replaced"
  | "discarded"
  | "cancelled"
  | "dismissed"
  | "sent"
  | "saved_draft"
  | "none_of_these"
  | "picked"
  | "answered"
  | "confirmed"
  | "added"
  | "other_time"
  | "reviewed"
  | "done";

const PICK_KINDS: ReadonlySet<MatterBotCardKind> = new Set([
  "product",
  "places",
  "comparison",
  "time_slots",
]);

/** The status pill: what the card waits for, or what became of it. Null shows none. */
export function matterBotCardStatus(
  card: Pick<MatterBotCard, "kind" | "state" | "result">,
): { readonly key: BotCardStatusKey; readonly tone: CardTone } | null {
  const action = card.result?.action;
  switch (card.state) {
    case "open":
      return MATTER_BOT_CARD_ASK_KINDS.has(card.kind)
        ? { key: "needs_you", tone: "warning" }
        : null;
    case "sending":
      return { key: card.kind === "event" ? "adding" : "sending", tone: "accent" };
    case "failed":
      return { key: "failed", tone: "danger" };
    case "expired":
      return { key: "expired", tone: "neutral" };
    case "superseded":
      return { key: "replaced", tone: "neutral" };
    case "dismissed":
      return {
        key: action === "discard" ? "discarded" : action === "cancel" ? "cancelled" : "dismissed",
        tone: "neutral",
      };
    case "done":
      switch (action) {
        case "send":
          return { key: "sent", tone: "success" };
        case "save_draft":
          return { key: "saved_draft", tone: "success" };
        case "submit":
          if (card.kind === "time_slots" && (card.result?.ids ?? []).length === 0)
            return { key: "none_of_these", tone: "neutral" };
          return PICK_KINDS.has(card.kind)
            ? { key: "picked", tone: "success" }
            : { key: "answered", tone: "success" };
        case "confirm":
          return { key: "confirmed", tone: "success" };
        case "cancel":
          return { key: "cancelled", tone: "neutral" };
        case "add":
          return { key: "added", tone: "success" };
        case "suggest_time":
          return { key: "other_time", tone: "neutral" };
        case "discard":
          return { key: "discarded", tone: "neutral" };
        case "dismiss":
          return { key: "dismissed", tone: "neutral" };
        case "keep":
        case "forget":
          return { key: "reviewed", tone: "neutral" };
        default:
          return { key: "done", tone: "success" };
      }
  }
}

export type BotFormValue = string | number | boolean;

/** A form's starting values: each field's default, unchecked boxes as false. */
export function botFormInitialValues(
  fields: readonly MatterBotFormField[],
): Record<string, BotFormValue> {
  const values: Record<string, BotFormValue> = {};
  for (const field of fields) {
    if (field.default !== undefined) values[field.name] = field.default;
    else if (field.kind === "checkbox") values[field.name] = false;
  }
  return values;
}

export const isBotFormFieldFilled = (field: MatterBotFormField, value: BotFormValue | undefined) =>
  field.kind === "checkbox"
    ? value === true || !field.required
    : value !== undefined && String(value).trim().length > 0;

/** What a form sends: empty optional fields are left out, numbers go as numbers. */
export function botFormValuesToSend(
  fields: readonly MatterBotFormField[],
  values: Readonly<Record<string, BotFormValue>>,
): Record<string, BotFormValue> {
  const out: Record<string, BotFormValue> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined || (typeof value === "string" && value.trim() === "")) continue;
    if (field.kind === "number" && typeof value === "string") {
      const number = Number(value);
      if (Number.isFinite(number)) out[field.name] = number;
    } else out[field.name] = value;
  }
  return out;
}

/** A proposed meeting as an .ics file the user's calendar opens. */
export function eventIcs(
  id: string,
  title: string,
  payload: MatterBotEventPayload,
  now: Date = new Date(),
): string {
  const start = icsWhen("DTSTART", payload.start);
  const end = icsWhen("DTEND", payload.end);
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Matter//Bot card//EN",
    "BEGIN:VEVENT",
    `UID:${id}@matter`,
    `DTSTAMP:${icsStamp(now)}`,
    ...(start ? [start] : []),
    ...(end ? [end] : []),
    `SUMMARY:${vText(title)}`,
    ...(payload.location ? [`LOCATION:${vText(payload.location)}`] : []),
    ...(payload.description ? [`DESCRIPTION:${vText(payload.description)}`] : []),
    ...payload.attendees.map((address) => `ATTENDEE:mailto:${address}`),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/** Each leg of a trip as one event, at the times the airline last gave. */
export function flightIcs(
  id: string,
  legs: ReadonlyArray<MatterBotFlightLeg>,
  confirmation?: string,
  now: Date = new Date(),
): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Matter//Bot card//EN",
    ...legs.flatMap((leg, index) => {
      const start = icsWhen("DTSTART", leg.from.estimated ?? leg.from.time);
      const end = icsWhen("DTEND", leg.to.estimated ?? leg.to.time);
      const flight = [leg.airline, leg.flightNumber].filter(Boolean).join(" ");
      const where = [
        leg.from.airport,
        leg.from.terminal ? `T${leg.from.terminal}` : null,
        leg.from.gate ? `Gate ${leg.from.gate}` : null,
      ]
        .filter(Boolean)
        .join(" ");
      return [
        "BEGIN:VEVENT",
        `UID:${id}-${index}@matter`,
        `DTSTAMP:${icsStamp(now)}`,
        ...(start ? [start] : []),
        ...(end ? [end] : []),
        `SUMMARY:${vText(`${flight} ${leg.from.airport} → ${leg.to.airport}`)}`,
        `LOCATION:${vText(where)}`,
        ...(confirmation ? [`DESCRIPTION:${vText(`Confirmation ${confirmation}`)}`] : []),
        "END:VEVENT",
      ];
    }),
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
export { botChartPlot } from "./plot.ts";
