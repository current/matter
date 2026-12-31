import { PositiveInt, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotCard,
  MatterBotChartPayload,
  MatterBotCardId,
  MatterBotCardRef,
  MatterBotChecklistPayload,
  MatterBotChoicePayload,
  MatterBotComparisonPayload,
  MatterBotConfirmPayload,
  MatterBotConnectPayload,
  MatterBotContactPayload,
  MatterBotEventPayload,
  MatterBotFilePayload,
  MatterBotFlightPayload,
  MatterBotFormPayload,
  MatterBotGamePayload,
  MatterBotImagesPayload,
  MatterBotLinkPayload,
  MatterBotMetricsPayload,
  MatterBotPlacePayload,
  MatterBotPlacesPayload,
  MatterBotProductPayload,
  MatterBotQuotePayload,
  MatterBotRecipePayload,
  MatterBotReservationPayload,
  MatterBotShipmentPayload,
  MatterBotTablePayload,
  MatterBotTimeSlotsPayload,
  MatterBotWeatherPayload,
} from "@t3tools/contracts/matterBotCards";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Invocation from "../../McpInvocationContext.ts";

const Title = Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200)));
const kind = <K extends string, P extends Schema.Top>(k: K, payload: P) =>
  Schema.Struct({ kind: Schema.Literal(k), payload });

export const AskCard = Schema.Union([
  kind("choice", MatterBotChoicePayload),
  kind("form", MatterBotFormPayload),
  kind("confirm", MatterBotConfirmPayload),
  kind("time_slots", MatterBotTimeSlotsPayload),
]);
const otherCards = [
  kind("table", MatterBotTablePayload),
  kind("event", MatterBotEventPayload),
  kind("link", MatterBotLinkPayload),
  kind("file", MatterBotFilePayload),
  kind("checklist", MatterBotChecklistPayload),
  kind("connect", MatterBotConnectPayload),
  kind("place", MatterBotPlacePayload),
  kind("shipment", MatterBotShipmentPayload),
  kind("flight", MatterBotFlightPayload),
  kind("contact", MatterBotContactPayload),
  kind("metrics", MatterBotMetricsPayload),
  kind("comparison", MatterBotComparisonPayload),
  kind("quote", MatterBotQuotePayload),
  kind("game", MatterBotGamePayload),
  kind("images", MatterBotImagesPayload),
  kind("recipe", MatterBotRecipePayload),
  kind("reservation", MatterBotReservationPayload),
] as const;
export const ShowCard = Schema.Union([
  ...otherCards,
  kind("chart", MatterBotChartPayload),
  kind("plot", MatterBotChartPayload),
  kind("weather", MatterBotWeatherPayload),
  kind("places", MatterBotPlacesPayload),
  kind("product", MatterBotProductPayload),
]);

// MCP decodes before dispatch. Keep model aliases until the handler validates the canonical card.
const looseCard = <K extends string>(kind: K) =>
  Schema.StructWithRest(
    Schema.Struct({ kind: Schema.Literal(kind), payload: Schema.optionalKey(Schema.Unknown) }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  );
const showInput = Schema.Union([
  ...otherCards,
  looseCard("chart"),
  looseCard("plot"),
  looseCard("weather"),
  looseCard("places"),
  looseCard("product"),
  looseCard("products"),
]);

const RenderPlotParameters = Schema.Struct({
  title: Title,
  type: MatterBotChartPayload.fields.type,
  labels: MatterBotChartPayload.fields.labels,
  series: MatterBotChartPayload.fields.series,
  caption: MatterBotChartPayload.fields.caption,
  xLabel: MatterBotChartPayload.fields.xLabel,
  yLabel: MatterBotChartPayload.fields.yLabel,
});

/**
 * What a send tool returns once it has posted a draft card instead of sending. Optional, so each
 * tool's older results still decode.
 */
export const DraftCardResultFields = {
  cardId: Schema.optionalKey(MatterBotCardId),
  matterCard: Schema.optionalKey(MatterBotCardRef),
};

/** `matterCard` is what makes the chat draw the card in place of this tool's row. */
export const MatterBotCardPosted = Schema.Struct({
  matterCard: MatterBotCardRef,
  note: Schema.String,
});

const ALWAYS_LOAD = { "anthropic/alwaysLoad": true } as const;

/** Cards a bot posts in its own chat. Listed only in a bot's chats. */
export const MatterBotCardsToolkit = Toolkit.make(
  Tool.make("matter_bot_render_plot", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Show an inline chart (`bar`, `line`, `area`, `scatter`, `pie`, or `donut`) for a trend or comparison. Provide non-empty `labels` and `series` where each series has a `name` and one finite number in `values` per label. Use one nonnegative series with a positive total for `pie` or `donut`.",
    parameters: RenderPlotParameters,
    success: MatterBotCardPosted,
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("matter_bot_ask", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Ask the user something as a card in your chat instead of in prose: `choice` (2–12 options, one or several, optional free answer), `form` (up to 20 fields; never ask for passwords or keys), `confirm` (yes/no before you act, with an optional preview) or `time_slots` (times to pick from, as instants with the event's time zone). Then end your turn: the answer arrives as a message starting `[card <kind> <id>]`. For Gmail drafts or review use matter_bot_gmail_draft_email. For other messages use their dedicated tools instead of asking for confirmation here.",
    parameters: Schema.Struct({ title: Title, card: AskCard }),
    success: MatterBotCardPosted,
  })
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients)
    .annotate(Tool.Meta, ALWAYS_LOAD),
  Tool.make("matter_bot_show", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Show a result as a card in your chat instead of prose whenever one fits: `weather` (payload requires place, unit 'f' or 'c', and either now with temp and condition or a nonempty forecast. Always include now: { temp, condition, feelsLike, summary, humidity, wind, isDay }, high, low, forecast: [{ label, condition, temp or high and low, precipChance }], source and observedAt when known. Use numeric temperatures and schema condition codes), `chart` or `plot` (bar, line, area, scatter, pie, donut with `labels` and `series: [{ name, values }]`), `place` (a business: hours, phone, directions), `places` (several restaurants, hotels or shops), `product` (items to buy with prices, offers and specs; `layout: carousel` for tiles), `shipment` (package tracking), `flight` (legs, times, status), `contact` (a person or business to reach), `metrics` (1–6 numbers with changes), `comparison` (2–4 options side by side), `quote` (a stock, fund or coin with its chart), `game` (a score or fixture), `images` (pictures you found), `recipe`, `reservation` (a booking the user has), `table`, `event` (a meeting to add to a calendar), `link` (a page, with its title and image), `file` (one of your artifacts or Documents), `checklist` (progress you update with matter_bot_card_update) or `connect` (an MCP server the user must connect). `pickable` on product, places or comparison asks the user to pick one. Fill only what you know; image URLs must be https. Never repeat the card contents in prose. Follow up with at most one short sentence. Examples:\n" +
      '{"card":{"kind":"weather","payload":{"place":"Oslo","unit":"c","now":{"temp":3,"condition":"snow"}}}}\n' +
      '{"card":{"kind":"places","payload":{"items":[{"id":"bean","name":"Bean","hours":[{"days":"Mon","hours":"7–5"}]}]}}}\n' +
      '{"card":{"kind":"product","payload":{"items":[{"id":"mug","name":"Mug","price":12,"currency":"USD"}]}}}',
    parameters: Schema.Struct({
      title: Title,
      card: Schema.optionalKey(showInput),
      places: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
    }),
    success: MatterBotCardPosted,
  })
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients)
    .annotate(Tool.Meta, ALWAYS_LOAD),
  Tool.make("matter_bot_card_update", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Change an open card you posted (a checklist's progress, a draft's text) against the revision you last saw. A draft keeps its sender and destination. Once the user has answered, sent or dismissed a card, post a new one.",
    parameters: Schema.Struct({
      cardId: MatterBotCardId,
      expectedRevision: PositiveInt,
      title: Title,
      card: Schema.Union([...AskCard.members, ...ShowCard.members]),
    }),
    success: Schema.Struct({ cardId: MatterBotCardId, revision: PositiveInt, note: Schema.String }),
  }).annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients),
  Tool.make("matter_bot_card_read", {
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      Cards.MatterBotCardService,
      Service.MatterBotService,
      Threads.ThreadManagementService,
      Invocation.McpInvocationContext,
    ],
    description:
      "Read one of your cards as it stands: its state, revision, the user's edits and what they chose or sent.",
    parameters: Schema.Struct({ cardId: MatterBotCardId }),
    success: Schema.Struct({ card: MatterBotCard }),
  })
    .annotate(McpSchema.EnabledWhen, Invocation.hiddenFromOutsideClients)
    .annotate(Tool.Readonly, true),
);
