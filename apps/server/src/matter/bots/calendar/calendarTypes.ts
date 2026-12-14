import * as Schema from "effect/Schema";

export class MatterBotCalendarError extends Schema.TaggedError<MatterBotCalendarError>()(
  "MatterBotCalendarError",
  {
    reason: Schema.Literals([
      "disabled",
      "forbidden",
      "not_found",
      "sign_in",
      "unavailable",
      "storage",
      "invalid_request",
      "delivery_unknown",
    ]),
  },
) {}

/** One event, or one occurrence of a repeating one. Times are ISO instants; all-day ones dates. */
export interface CalendarEvent {
  readonly id?: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location?: string;
  /** False for free (transparent), declined or cancelled time. */
  readonly busy: boolean;
}

/** What Add creates. `start`/`end` are instants, `timeZone` is where the event happens. */
export interface CalendarNewEvent {
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly timeZone: string;
  readonly location?: string;
  readonly description?: string;
  readonly attendees: ReadonlyArray<string>;
}

export interface CalendarMcpClient {
  readonly tools: ReadonlyArray<{
    readonly name: string;
    readonly inputSchema: unknown;
    readonly annotations?: unknown;
  }>;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
}

export const calendarError = (reason: MatterBotCalendarError["reason"]) =>
  new MatterBotCalendarError({ reason });
