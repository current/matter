import { MATTER_BOT_CALENDAR_CONNECT_SERVER } from "@t3tools/contracts/matterBotCalendar";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  AccountRegistry,
  pendingApproval,
} from "../../../matter/bots/connectors/accountRegistry.ts";
import * as Schema from "effect/Schema";
import { instantIn, isTimeZone } from "../../../matter/bots/calendar/calendarTime.ts";

import * as Access from "../../McpToolAccess.ts";
import * as Cards from "../matterBotCards/handlers.ts";
import { own } from "../matterBots/handlers.ts";
import { toolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const NONE = `No calendar is shared with you. Ask the user to share one: call matter_bot_show with a \`connect\` card, server "${MATTER_BOT_CALENDAR_CONNECT_SERVER}", saying why. You are told when they share it, so say you'll carry on then. Don't guess their schedule.`;
const DAY = 86_400_000;

const decodeList = Schema.decodeUnknownEffect(toolkit.tools.matter_bot_calendar_list.successSchema);
const decodeFree = Schema.decodeUnknownEffect(
  toolkit.tools.matter_bot_calendar_find_free.successSchema,
);
const granted = Effect.gen(function* () {
  const { bot, thread } = yield* own;
  const registry = yield* AccountRegistry;
  const { calendars: accounts } = yield* registry.accounts(bot);
  return { bot, registry, thread, accounts };
});

export const layer = Access.toLayer(toolkit, {
  matter_bot_calendar_list: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, registry, thread, accounts } = yield* granted;
      if (accounts.length === 0) return { calendars: [], events: [], unavailable: [], note: NONE };
      const zone = input.timeZone ?? "UTC";
      if (!isTimeZone(zone)) return yield* invalid("timeZone must be an IANA name.");
      const now = DateTime.toEpochMillis(yield* DateTime.now);
      const from = input.from ? instantIn(input.from, zone) : now;
      const to = input.to
        ? instantIn(input.to, zone)
        : from === undefined
          ? undefined
          : from + 7 * DAY;
      if (from === undefined || to === undefined)
        return yield* invalid("from and to must be dates or times.");
      const value = yield* registry.call(bot, thread.threadId, {
        op: "calendar_list_events",
        from,
        to,
        ids: input.calendars ?? accounts.map((a) => a.id),
      });
      return yield* decodeList(value).pipe(Effect.mapError(() => invalid("Calendar unavailable.")));
    }),
  ),
  matter_bot_calendar_find_free: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, registry, thread, accounts } = yield* granted;
      if (accounts.length === 0) return { slots: [], checked: [], unavailable: [], note: NONE };
      if (!isTimeZone(input.timeZone)) return yield* invalid("timeZone must be an IANA name.");
      const from = instantIn(input.from, input.timeZone);
      const to = instantIn(input.to, input.timeZone);
      if (from === undefined || to === undefined)
        return yield* invalid("from and to must be dates or times.");
      const value = yield* registry.call(bot, thread.threadId, {
        op: "calendar_find_free",
        from,
        to,
        ids: input.calendars ?? accounts.map((a) => a.id),
        durationMinutes: input.durationMinutes,
        timeZone: input.timeZone,
        dayStart: input.dayStart ?? "09:00",
        dayEnd: input.dayEnd ?? "17:00",
        weekdaysOnly: input.weekdaysOnly ?? true,
        limit: input.limit ?? 6,
      });
      const found = yield* decodeFree(value).pipe(
        Effect.mapError(() => invalid("Calendar unavailable.")),
      );
      if ("matterCard" in found) return found;
      return {
        ...found,
        ...(found.unavailable.length
          ? { note: "Some calendars couldn't be read; these times may clash with them." }
          : found.slots.length === 0
            ? { note: "No open time in that range; try a wider range or other hours." }
            : {}),
      };
    }),
  ),
  matter_bot_calendar_propose: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, registry, thread, accounts } = yield* granted;
      if (accounts.length === 0)
        return yield* new OrchestratorMcpFailure({ code: "capability_denied", message: NONE });
      if (!isTimeZone(input.timeZone)) return yield* invalid("timeZone must be an IANA name.");
      if ((input.event === undefined) === (input.slots === undefined))
        return yield* invalid("Pass either `event` (one time) or `slots` (times to pick from).");
      // Cards hold instants; a wall time the bot wrote is read in the event's zone.
      const iso = (value: string) => {
        const ms = instantIn(value, input.timeZone);
        return ms === undefined ? undefined : DateTime.formatIso(DateTime.makeUnsafe(ms));
      };
      const times = (input.event ? [input.event] : (input.slots ?? [])).map((t) => ({
        start: iso(t.start),
        end: iso(t.end),
      }));
      const valid = times.flatMap((t) =>
        t.start && t.end && Date.parse(t.end) > Date.parse(t.start)
          ? [{ start: t.start, end: t.end }]
          : [],
      );
      if (valid.length !== times.length)
        return yield* invalid("Each time needs a start and an end after it.");
      if (input.slots) {
        const { result } = yield* Cards.post(
          {
            kind: "time_slots",
            payload: {
              timeZone: input.timeZone,
              slots: input.slots.map((slot, i) => ({
                id: `t${i + 1}`,
                start: slot.start,
                end: slot.end,
              })),
              ...(input.question ? { question: input.question } : {}),
              ...(input.location ? { location: input.location } : {}),
            },
          },
          input.title,
          "The times are a card in your chat. End your turn now; the user's pick arrives as a message starting [card time_slots]. Then propose the event at that time.",
        );
        return result;
      }
      const writable = accounts.filter((a) => a.mode === "add");
      const target = input.calendar
        ? writable.find((a) => a.id === input.calendar)
        : writable.length === 1
          ? writable[0]
          : undefined;
      if (input.calendar && !target)
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "You can't add events to that calendar. Omit `calendar` to offer an .ics file.",
        });
      if (!input.calendar && writable.length > 1)
        return yield* invalid(
          `Name the calendar to add it to: ${writable.map((a) => `${a.id} (${a.label})`).join(", ")}.`,
        );
      const event = valid[0];
      if (!event) return yield* invalid("Pass `event`.");
      const payload = {
        ...event,
        timeZone: input.timeZone,
        attendees: input.attendees ?? [],
        ...(input.location ? { location: input.location } : {}),
        ...(input.description ? { description: input.description } : {}),
      };
      if (target) {
        const value = yield* registry.call(
          bot,
          thread.threadId,
          { op: "calendar_create_event", calendarId: target.id, title: input.title, ...payload },
          {
            title: input.title,
            content: {
              kind: "event",
              payload: { ...payload, calendar: { id: target.id, label: target.label } },
            },
          },
        );
        if (!Schema.is(pendingApproval)(value))
          return { status: "added" as const, note: "The event was already added." };
        return {
          matterCard: value.matterCard,
          note: "The event awaits Add on the card. End your turn now.",
        };
      }
      const { result } = yield* Cards.post(
        { kind: "event", payload },
        input.title,
        "No calendar lets you add events, so Add downloads an .ics file.",
      );
      return result;
    }),
  ),
});
