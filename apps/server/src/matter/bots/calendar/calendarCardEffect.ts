import type { MatterBotCard } from "@t3tools/contracts/matterBotCards";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CardSendFailed } from "../cards/cardActions.ts";
import * as Cards from "../cards/MatterBotCardService.ts";
import * as Calendar from "./MatterBotCalendarService.ts";

/** What a proposed event's Add does: it names the calendar; the card holds the event. */
const CALENDAR_ADD_EFFECT = "calendar_add";
const AddInput = Schema.Struct({ calendarId: Schema.String });
const decode = Schema.decodeUnknownEffect(AddInput);
/** Read back by the card service's Add for the card's result. */
const encodeAdded = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.String),
    }),
  ),
);

const failure = ({ reason }: Calendar.MatterBotCalendarError) =>
  new CardSendFailed({
    message:
      reason === "delivery_unknown"
        ? "The calendar didn't confirm the event. Check the calendar before adding it again."
        : reason === "forbidden"
          ? "This bot can no longer add events to that calendar."
          : reason === "sign_in"
            ? "The calendar's sign-in changed. Reconnect it in the bot's settings."
            : "Couldn't reach the calendar. Try again.",
    uncertain: reason === "delivery_unknown",
  });

/** Registered once: Add on an event card creates exactly the revision the user is looking at. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const cards = yield* Cards.MatterBotCardService;
    const calendar = yield* Calendar.MatterBotCalendarService;
    yield* cards.registerEffect(CALENDAR_ADD_EFFECT, (raw, card: MatterBotCard, bot) =>
      Effect.gen(function* () {
        const { calendarId } = yield* decode(raw).pipe(
          Effect.mapError(
            (cause) =>
              new CardSendFailed({ message: "This event can't be read.", uncertain: false, cause }),
          ),
        );
        if (card.kind !== "event" || card.payload.calendar?.id !== calendarId)
          return yield* new CardSendFailed({
            message: "This event has no calendar.",
            uncertain: false,
          });
        const { payload } = card;
        const created = yield* calendar
          .addEvent(bot.id, calendarId, {
            title: card.title ?? "Event",
            start: payload.start,
            end: payload.end,
            timeZone: payload.timeZone,
            attendees: payload.attendees,
            ...(payload.location ? { location: payload.location } : {}),
            ...(payload.description ? { description: payload.description } : {}),
          })
          .pipe(Effect.mapError(failure));
        return yield* encodeAdded({
          ...(created.id ? { id: created.id } : {}),
          ...(created.url ? { url: created.url } : {}),
        }).pipe(
          Effect.mapError(
            (cause) =>
              new CardSendFailed({ message: "The event was added.", uncertain: true, cause }),
          ),
        );
      }),
    );
  }),
);
