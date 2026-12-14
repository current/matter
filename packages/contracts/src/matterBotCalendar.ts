/**
 * Calendars a native Matter Bot may read, and add events to on the user's click. Accounts belong
 * to the host (`/api/mattr/bot-calendar`); each bot gets its own access to each one, Off by default.
 */
import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

const Email = TrimmedNonEmptyString.check(
  Schema.isMaxLength(320),
  Schema.isPattern(/^[^\s<>,;@]+@[^\s<>,;@]+$/),
);
const Id = TrimmedNonEmptyString.check(Schema.isMaxLength(200));

/** `read`: free/busy and event details. `add`: also create events, each on the user's click. */
export const MatterBotCalendarMode = Schema.Literals(["read", "add"]);
export type MatterBotCalendarMode = typeof MatterBotCalendarMode.Type;

export const MatterBotCalendarKind = Schema.Literals(["google", "ics"]);
export type MatterBotCalendarKind = typeof MatterBotCalendarKind.Type;

export const MatterBotCalendarAccount = Schema.Struct({
  id: Id,
  kind: MatterBotCalendarKind,
  /** The verified account address (google) or the subscription's name (ics). */
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(320)),
  /** Where it is read from: "Claude Code", an MCP server's name, or the subscription's host. */
  connector: Schema.String,
  maxMode: MatterBotCalendarMode,
  grants: Schema.Array(Schema.Struct({ botId: Schema.String, mode: MatterBotCalendarMode })),
});
export type MatterBotCalendarAccount = typeof MatterBotCalendarAccount.Type;

export const MatterBotCalendarState = Schema.Struct({
  accounts: Schema.Array(MatterBotCalendarAccount),
});
export type MatterBotCalendarState = typeof MatterBotCalendarState.Type;

export const MatterBotCalendarDiscovery = Schema.Struct({
  accounts: Schema.Array(
    Schema.Struct({
      email: Email,
      source: Schema.String,
      connector: Schema.String,
      maxMode: MatterBotCalendarMode,
    }),
  ),
  /** A connector could not be checked. */
  incomplete: Schema.Boolean,
});
export type MatterBotCalendarDiscovery = typeof MatterBotCalendarDiscovery.Type;

export const MatterBotCalendarConnect = Schema.Struct({
  email: Email,
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type MatterBotCalendarConnect = typeof MatterBotCalendarConnect.Type;

/** A read-only subscription: an https (or webcal) .ics address, such as Google's secret address. */
export const MatterBotCalendarSubscribe = Schema.Struct({
  url: TrimmedNonEmptyString.check(
    Schema.isMaxLength(2048),
    Schema.isPattern(/^(?:https?|webcal):\/\/\S+$/i),
  ),
  label: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
});
export type MatterBotCalendarSubscribe = typeof MatterBotCalendarSubscribe.Type;

export const MatterBotCalendarRef = Schema.Struct({ id: Id });
export type MatterBotCalendarRef = typeof MatterBotCalendarRef.Type;

export const MatterBotCalendarAccess = Schema.Struct({
  id: Id,
  botId: TrimmedNonEmptyString,
  mode: Schema.Literals(["off", ...MatterBotCalendarMode.literals]),
});
export type MatterBotCalendarAccess = typeof MatterBotCalendarAccess.Type;

/** The connect card's server for a calendar; it opens the bot's Calendar access. */
export const MATTER_BOT_CALENDAR_CONNECT_SERVER = "calendar";
