import {
  MatterBotCardContent,
  OrchestratorMcpFailure,
  type MatterBot,
  type MatterBotCard,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Cards from "../../../matter/bots/cards/MatterBotCardService.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { MatterBotCardsToolkit } from "./tools.ts";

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

export const layer = Access.toLayer(MatterBotCardsToolkit, {
  matter_bot_ask: Access.actsAsCaller((input) =>
    post(
      input.card,
      input.title,
      "The card is in your chat. End your turn now; the user's answer arrives as a message starting [card].",
    ).pipe(Effect.map(({ result }) => result)),
  ),
  matter_bot_render_plot: Access.actsAsCaller((payload) =>
    post(
      { kind: "chart", payload },
      payload.title,
      "Chart shown in chat. Summarize the takeaway without repeating the data.",
    ).pipe(Effect.map(({ result }) => result)),
  ),
  matter_bot_show: Access.actsAsCaller((input) =>
    post(
      // Only matter_bot_calendar_propose binds an event to a calendar, after checking access.
      input.card.kind === "event"
        ? (({ calendar: _ignored, ...payload }) => ({ kind: "event" as const, payload }))(
            input.card.payload,
          )
        : input.card,
      input.title,
      "pickable" in input.card.payload && input.card.payload.pickable === true
        ? "Shown in your chat. If you need the user's pick to go on, end your turn now; it arrives as a message starting [card]."
        : "Shown in your chat. Do not repeat the card. Keep any follow-up to one short sentence.",
    ).pipe(Effect.map(({ result }) => result)),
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
