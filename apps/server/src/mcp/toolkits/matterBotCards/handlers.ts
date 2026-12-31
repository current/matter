import {
  MatterBotCardContent,
  MatterBotChartPayload,
  type MatterBotCard,
} from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { MatterBotCardsToolkit, ShowCard } from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Cards.MatterBotCardError) =>
  new OrchestratorMcpFailure({
    code: "invalid_request",
    message: error.message,
  });

/** The calling thread's bot. Cards live in its own chats only. */
const ownBot = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Cards");
  const bot = yield* service
    .botForThread(thread.threadId)
    .pipe(Effect.mapError(() => deny("This bot is unavailable.")));
  if (!bot) return yield* deny("Cards work only in a Matter Bot's own chats.");
  if (!bot.enabled || bot.archivedAt) return yield* deny("This bot is paused.");
  return { bot, thread };
});

const ref = (card: MatterBotCard) => ({
  cardId: card.id,
  kind: card.kind,
  revision: card.revision,
});

/** Posts a card in the calling bot's chat; the tool result carries the reference that draws it. */
export const post = Effect.fn("MatterBotCards.post")(function* (
  content: MatterBotCardContent,
  title: string | undefined,
  note: string,
  effect?: Cards.CardEffect,
) {
  const { bot, thread } = yield* ownBot;
  const cards = yield* Cards.MatterBotCardService;
  const card = yield* cards
    .create({
      bot: bot as MatterBot,
      threadId: thread.threadId,
      content,
      title: title ?? null,
      ...(effect ? { effect } : {}),
    })
    .pipe(Effect.mapError(failure));
  return { bot, card, result: { matterCard: ref(card), note } };
});

const decodeContent = Schema.decodeUnknownEffect(MatterBotCardContent);

/**
 * A send tool's message, posted as a draft card. The tool call itself sends nothing: only the
 * user's Send on the card's exact revision does, and a draft that can't become a card fails here.
 */
export const postDraft = Effect.fn("MatterBotCards.postDraft")(function* (
  content: MatterBotCardContent,
  title?: string,
) {
  const checked = yield* decodeContent(content).pipe(
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- tool failure is encoded to the agent; the message says what to fix
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message:
            "This message can't be drafted as written: check the recipients, the lengths and where it goes. Nothing was sent.",
        }),
    ),
  );
  const { bot, card, result } = yield* post(
    checked,
    title,
    "Nothing was sent. The draft is a card in your chat; the user reviews it and sends it from there. End your turn now; what they do arrives as a message starting [card].",
  );
  // The user's own rules may let this exact draft go out now; the card shows what happened.
  const cards = yield* Cards.MatterBotCardService;
  const after = yield* cards.sendByRule(bot.id, card.id).pipe(Effect.orElseSucceed(() => card));
  const allowedBy = after.result?.allowedBy;
  if (!allowedBy?.length) return { status: "draft_card" as const, cardId: card.id, ...result };
  const labels = allowedBy.map((rule) => rule.label).join(", ");
  const error = after.result?.error;
  return {
    status: error ? ("send_failed" as const) : ("sent_by_rule" as const),
    cardId: card.id,
    matterCard: ref(after),
    note: error
      ? `Sending failed: ${error.message}.${error.uncertain ? " It may have gone out; don't send it again." : ""} Tell the user.`
      : `Sent without asking: the user always allows sending to ${labels}. The card in your chat shows it.`,
  };
});

function defined(fields: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
}

function definedNonNull(fields: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined && value !== null),
  );
}

function hoursEntry(value: unknown) {
  if (Predicate.isObject(value)) return { ...value, days: value.days ?? value.day ?? "Hours" };
  if (typeof value !== "string") return value;
  const split = /^([^\d]+?)[:\s]+(\d.*)$/u.exec(value.trim());
  return { days: split?.[1] ?? "Hours", hours: split?.[2] ?? value.trim() };
}

function normalizeItems(items: unknown, places: boolean) {
  if (!Array.isArray(items) || items.length > (places ? 10 : 12)) return items;
  const used = new Set(
    items.map((item: unknown) => (Predicate.isObject(item) ? item.id : undefined)),
  );
  return items.map((item: unknown) => {
    if (!Predicate.isObject(item)) return item;
    const name = item.name ?? item.title;
    let id = item.id;
    if (id == null && typeof name === "string") {
      const base =
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .slice(0, 36)
          .replace(/^-|-$/g, "") || "item";
      id = base;
      for (let n = 2; used.has(id); n++) id = base + "-" + n;
      used.add(id);
    }
    const result = { ...item, id, name, imageUrl: item.imageUrl ?? item.photo ?? item.image };
    if (!places) return defined({ ...result, url: item.url ?? item.link });
    const hours = typeof item.hours === "string" ? [item.hours] : item.hours;
    return defined({
      ...result,
      website: item.website ?? item.url ?? item.link,
      openNow: item.openNow ?? item.open,
      hours: Array.isArray(hours) ? hours.map(hoursEntry) : hours,
    });
  });
}

function numeric(value: unknown) {
  return typeof value === "string" && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())
    ? Number(value)
    : value;
}

const weatherAliases = new Map([
  ["sunny", "clear"],
  ["mostly_clear", "clear"],
  ["clear_night", "clear"],
  ["fair", "clear"],
  ["mostly_sunny", "partly_cloudy"],
  ["partly_sunny", "partly_cloudy"],
  ["scattered_clouds", "partly_cloudy"],
  ["mostly_cloudy", "cloudy"],
  ["broken_clouds", "cloudy"],
  ["overcast", "cloudy"],
  ["foggy", "fog"],
  ["mist", "fog"],
  ["haze", "fog"],
  ["light_rain", "rain"],
  ["showers", "rain"],
  ["scattered_showers", "rain"],
  ["rain_showers", "rain"],
  ["heavy_showers", "heavy_rain"],
  ["thunderstorms", "thunderstorm"],
  ["t_storms", "thunderstorm"],
  ["light_snow", "snow"],
  ["heavy_snow", "snow"],
  ["snow_showers", "snow"],
  ["flurries", "snow"],
  ["freezing_rain", "sleet"],
  ["wintry_mix", "sleet"],
  ["windy", "wind"],
  ["breezy", "wind"],
  ["gusty", "wind"],
]);

function normalizeWeatherUnit(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const cleaned = value.trim().toLowerCase().replace(/^°/, "");
  if (cleaned === "f" || cleaned === "fahrenheit") return "f";
  if (cleaned === "c" || cleaned === "celsius") return "c";
  return value;
}

function weatherReading(value: unknown) {
  if (!Predicate.isObject(value)) return value;
  const condition = value.condition ?? value.summary;
  const code =
    typeof condition === "string"
      ? condition
          .toLowerCase()
          .trim()
          .replace(/[\s-]+/g, "_")
      : condition;
  const rawHumidity =
    typeof value.humidity === "string" ? value.humidity.trim().replace(/%$/, "") : value.humidity;
  const rawPrecip = value.precipChance ?? value.precip_chance;
  const cleanedPrecip =
    typeof rawPrecip === "string" ? rawPrecip.trim().replace(/%$/, "") : rawPrecip;
  const wind =
    typeof value.wind === "number"
      ? String(value.wind)
      : typeof value.wind === "string"
        ? value.wind.trim() || undefined
        : value.wind;
  return definedNonNull({
    ...value,
    temp: numeric(value.temp ?? value.temperature),
    condition: typeof code === "string" ? (weatherAliases.get(code) ?? code) : code,
    summary: typeof value.summary === "string" ? value.summary.trim() || undefined : value.summary,
    feelsLike: numeric(value.feelsLike ?? value.feels_like),
    humidity: numeric(rawHumidity),
    wind,
    isDay: value.isDay ?? value.is_day,
    high: numeric(value.high),
    low: numeric(value.low),
    precipChance: numeric(cleanedPrecip),
  });
}

function normalizeChart(payload: Record<string, unknown>) {
  const type = payload.type ?? payload.chartType;
  const caption = payload.caption ?? payload.subtitle;
  const rawSeries = payload.series;
  let labels = payload.labels;
  let series = rawSeries;
  if (Array.isArray(rawSeries)) {
    const usesPoints = rawSeries.some(
      (entry) =>
        Predicate.isObject(entry) && Array.isArray(entry.data) && !Array.isArray(entry.values),
    );
    if (usesPoints) {
      const first = rawSeries.find(
        (entry) => Predicate.isObject(entry) && Array.isArray(entry.data),
      );
      if (labels === undefined && Predicate.isObject(first) && Array.isArray(first.data)) {
        labels = first.data.map((point) =>
          Predicate.isObject(point) && point.x !== undefined ? String(point.x) : "",
        );
      }
      series = rawSeries.map((entry) => {
        if (!Predicate.isObject(entry)) return entry;
        if (Array.isArray(entry.values)) {
          return defined({ ...entry, values: entry.values.map(numeric) });
        }
        if (Array.isArray(entry.data)) {
          return defined({
            name: entry.name,
            values: entry.data.map((point) =>
              Predicate.isObject(point) ? numeric(point.y) : point,
            ),
          });
        }
        return entry;
      });
    } else {
      series = rawSeries.map((entry) =>
        Predicate.isObject(entry) && Array.isArray(entry.values)
          ? defined({ ...entry, values: entry.values.map(numeric) })
          : entry,
      );
    }
  }
  return defined({
    ...payload,
    type,
    labels: Array.isArray(labels)
      ? labels.map((item) => (typeof item === "number" ? String(item) : item))
      : labels,
    series,
    caption,
  });
}

function normalizeShow(
  input: typeof MatterBotCardsToolkit.tools.matter_bot_show.parametersSchema.Type,
) {
  const card = input.card;
  if (!card) return { kind: "places", payload: { items: normalizeItems(input.places, true) } };
  if (
    card.kind !== "chart" &&
    card.kind !== "plot" &&
    card.kind !== "places" &&
    card.kind !== "product" &&
    card.kind !== "products" &&
    card.kind !== "weather"
  )
    return card;
  const payload: Record<string, unknown> = Predicate.isObject(card.payload) ? card.payload : card;
  if (card.kind === "chart" || card.kind === "plot") {
    return { kind: card.kind, payload: normalizeChart(payload) };
  }
  if (card.kind === "weather") {
    const rawObservedAt = payload.observedAt ?? payload.observed_at;
    return {
      kind: card.kind,
      payload: definedNonNull({
        ...payload,
        unit: normalizeWeatherUnit(payload.unit),
        high: numeric(payload.high),
        low: numeric(payload.low),
        source:
          typeof payload.source === "string" ? payload.source.trim() || undefined : payload.source,
        observedAt:
          typeof rawObservedAt === "string" ? rawObservedAt.trim() || undefined : rawObservedAt,
        now: weatherReading(payload.now ?? payload.current),
        forecast: Array.isArray(payload.forecast)
          ? payload.forecast.map(weatherReading)
          : payload.forecast,
      }),
    };
  }
  const places = card.kind === "places";
  const items = Array.isArray(card.payload)
    ? card.payload
    : (payload.items ??
      (places
        ? (payload.places ?? card.places ?? input.places)
        : (payload.products ?? card.products)));
  return {
    kind: places ? "places" : "product",
    payload: { ...payload, items: normalizeItems(items, places) },
  };
}

const decodeChart = Schema.decodeUnknownEffect(Schema.toCodecJson(MatterBotChartPayload));
const decodeShow = Schema.decodeUnknownEffect(Schema.toCodecJson(ShowCard));

export const layer = Access.toLayer(MatterBotCardsToolkit, {
  matter_bot_ask: Access.actsAsCaller((input) =>
    post(
      input.card,
      input.title,
      "The card is in your chat. End your turn now; the user's answer arrives as a message starting [card].",
    ).pipe(Effect.map(({ result }) => result)),
  ),
  matter_bot_render_plot: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { title, ...rawPayload } = input;
      const payload = yield* decodeChart(rawPayload).pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- MCP failures only return safe guidance to the model.
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "Check the chart payload: each series needs one finite number per label, and pie/donut charts need one nonnegative series with a positive total.",
            }),
        ),
      );
      const { result } = yield* post(
        { kind: "chart", payload },
        title,
        "Chart shown in chat. Summarize the takeaway without repeating the data.",
      );
      return result;
    }),
  ),
  matter_bot_show: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const card = yield* decodeShow(normalizeShow(input)).pipe(
        Effect.mapError(
          () =>
            // oxlint-disable-next-line t3code/require-error-cause -- MCP failures only return safe guidance to the model.
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message:
                "Check the card kind and payload. Include nonempty items for places or products, or current conditions or a forecast for weather.",
            }),
        ),
      );
      const { result } = yield* post(
        // Only matter_bot_calendar_propose binds an event to a calendar, after checking access.
        card.kind === "event"
          ? (({ calendar: _ignored, ...payload }) => ({ kind: "event" as const, payload }))(
              card.payload,
            )
          : card,
        input.title,
        "pickable" in card.payload && card.payload.pickable === true
          ? "Shown in your chat. If you need the user's pick to go on, end your turn now; it arrives as a message starting [card]."
          : "Shown in your chat. Do not repeat the card. Keep any follow-up to one short sentence.",
      );
      return result;
    }),
  ),
  matter_bot_card_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* ownBot;
      const cards = yield* Cards.MatterBotCardService;
      const card = yield* cards
        .revise({
          bot,
          cardId: input.cardId,
          expectedRevision: input.expectedRevision,
          ...(input.title === undefined ? {} : { title: input.title }),
          content: input.card,
        })
        .pipe(Effect.mapError(failure));
      return { cardId: card.id, revision: card.revision, note: "Updated." };
    }),
  ),
  matter_bot_card_read: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* ownBot;
      const cards = yield* Cards.MatterBotCardService;
      return { card: yield* cards.get(bot.id, input.cardId).pipe(Effect.mapError(failure)) };
    }),
  ),
});
