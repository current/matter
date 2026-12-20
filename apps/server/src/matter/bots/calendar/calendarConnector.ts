// oxlint-disable effecttsgo/global-date -- Pure calendar arithmetic on epoch milliseconds and ISO strings.
import { legacySelector } from "../connectors/legacyAccount.ts";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  MatterBotCalendarError,
  type CalendarEvent,
  type CalendarMcpClient,
  type CalendarNewEvent,
} from "./calendarTypes.ts";

/**
 * Google Calendar through an MCP server: the account is the primary calendar's id, read from the
 * server itself, never from its name or the order of its accounts.
 */
type Fields = Record<string, unknown>;
const object = (value: unknown): Fields => (Predicate.isObject(value) ? value : {});
const string = (value: unknown) => (typeof value === "string" ? value : "");
const json = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const isCalendarError = Schema.is(MatterBotCalendarError);

function fail(reason: MatterBotCalendarError["reason"] = "unavailable"): never {
  throw new MatterBotCalendarError({ reason });
}

const email = (value: unknown) => {
  const address = string(value).trim().toLowerCase();
  return address.length <= 320 &&
    /^[^\s<>,;@"\\\p{Cc}]+@[^\s<>,;@"\\\p{Cc}]+\.[^\s<>,;@"\\\p{Cc}]+$/u.test(address)
    ? address
    : undefined;
};

interface Tool {
  readonly name: string;
  readonly props: Fields;
  readonly required: ReadonlyArray<string>;
  readonly readOnly: unknown;
}

function describe(tool: CalendarMcpClient["tools"][number]): Tool {
  const schema = object(tool.inputSchema);
  const required = schema.required ?? [];
  if (!Array.isArray(required) || !required.every(Predicate.isString)) fail();
  return {
    name: tool.name,
    props: object(schema.properties),
    required,
    readOnly: object(tool.annotations).readOnlyHint ?? object(tool.annotations).readOnly,
  };
}

// An account chooser the server would read: this host passes none, so a tool that needs one
// would act for whichever account the server picks.
const SELECTORS = [
  legacySelector,
  "account",
  "account_id",
  "accountId",
  "user_google_email",
  "user_id",
  "userId",
];

function find(client: CalendarMcpClient, names: ReadonlyArray<string>) {
  const pattern = new RegExp(`^(?:.*[_.:/-])?(?:${names.join("|")})$`, "i");
  const found = client.tools.filter((tool) => pattern.test(tool.name));
  if (found.length > 1) fail("sign_in");
  const [match] = found;
  if (!match) return;
  const tool = describe(match);
  if (tool.required.some((name) => SELECTORS.includes(name))) return;
  return tool;
}

function calendarTools(client: CalendarMcpClient) {
  const calendars = find(client, [
    "list_gcal_calendars",
    "list_calendars",
    "get_calendars",
    "calendar_list",
  ]);
  const events = find(client, ["list_gcal_events", "list_events", "get_events", "search_events"]);
  if (!calendars || !events || calendars.readOnly === false || events.readOnly === false) return;
  const create = find(client, ["create_gcal_event", "create_event"]);
  return { calendars, events, create: create && create.readOnly !== true ? create : undefined };
}

const pick = (tool: Tool, ...names: string[]) => names.find((name) => name in tool.props);

function result(raw: unknown): unknown {
  const response = object(raw);
  if (response.isError || response.error) fail();
  let value = response.structuredContent;
  if (value == null || (Predicate.isObject(value) && !Object.keys(value).length)) {
    const blocks = Array.isArray(response.content) ? response.content : [];
    const texts = blocks.filter((b) => object(b).type === "text");
    if (texts.length !== 1) fail();
    value = Option.getOrUndefined(json(object(texts[0]).text));
  }
  if (value === undefined || object(value).error || object(value).success === false) fail();
  return value;
}

async function invoke(client: CalendarMcpClient, tool: Tool, args: Fields, write = false) {
  for (const key of Object.keys(args)) if (args[key] === undefined) delete args[key];
  if (tool.required.some((name) => !Object.hasOwn(args, name))) fail();
  let raw: unknown;
  try {
    raw = await client.call(tool.name, args);
  } catch (error) {
    if (isCalendarError(error) && error.reason === "forbidden") throw error;
    fail(write ? "delivery_unknown" : "unavailable");
  }
  try {
    return result(raw);
  } catch (error) {
    // The server answered, but not in a shape this host reads: a write may still have happened.
    if (write) fail("delivery_unknown");
    throw error;
  }
}

const list = (value: unknown, ...keys: string[]): Fields[] => {
  if (Array.isArray(value)) return value.filter(Predicate.isObject);
  const fields = object(value);
  for (const key of keys) if (Array.isArray(fields[key])) return list(fields[key]);
  return [];
};

/** The connector's own account: its single primary calendar. */
export async function calendarAccount(client: CalendarMcpClient) {
  const tools = calendarTools(client);
  if (!tools) fail("sign_in");
  const calendars = list(await invoke(client, tools.calendars, {}), "items", "calendars", "data");
  const primary = calendars.filter((c) => c.primary === true || c.isPrimary === true);
  const address = primary.length === 1 ? email(primary[0]?.id) : undefined;
  if (!address) fail("sign_in");
  return { email: address, canAdd: tools.create !== undefined };
}

function when(value: unknown): { at: string; allDay: boolean } | undefined {
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { at: value, allDay: true };
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? { at: new Date(ms).toISOString(), allDay: false } : undefined;
  }
  const fields = object(value);
  if (typeof fields.dateTime === "string") return when(fields.dateTime);
  if (typeof fields.date === "string") return when(fields.date);
}

export function parseGoogleEvent(fields: Fields, self: string): CalendarEvent | undefined {
  if (string(fields.status).toLowerCase() === "cancelled") return;
  const start = when(fields.start ?? fields.start_time ?? fields.startTime);
  const end = when(fields.end ?? fields.end_time ?? fields.endTime);
  if (!start || !end) return;
  const me = list(fields.attendees).find((a) => a.self === true || email(a.email) === self);
  const declined = string(me?.responseStatus ?? me?.response_status).toLowerCase() === "declined";
  const title = string(fields.summary ?? fields.title).trim() || "Busy";
  const location = string(fields.location).trim();
  const id = string(fields.id);
  return {
    ...(id ? { id } : {}),
    title: title.slice(0, 300),
    start: start.at,
    end: end.at,
    allDay: start.allDay,
    ...(location ? { location: location.slice(0, 500) } : {}),
    busy: !declined && string(fields.transparency).toLowerCase() !== "transparent",
  };
}

const PAGES = 5;

/** The account's primary-calendar events overlapping [from, to), repeats expanded. */
export async function calendarEvents(
  client: CalendarMcpClient,
  account: string,
  fromMs: number,
  toMs: number,
) {
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const tools = calendarTools(client);
  if (!tools) fail("sign_in");
  const tool = tools.events;
  const calendarField = pick(tool, "calendar_id", "calendarId");
  const minField = pick(tool, "time_min", "timeMin", "start_time", "startTime", "time_from");
  const maxField = pick(tool, "time_max", "timeMax", "end_time", "endTime", "time_to");
  if (!minField || !maxField) fail("sign_in");
  const pageField = pick(tool, "page_token", "pageToken");
  const out: CalendarEvent[] = [];
  let page: string | undefined;
  for (let i = 0; i < PAGES; i++) {
    const args: Fields = {
      [minField]: from.toISOString(),
      [maxField]: to.toISOString(),
    };
    if (calendarField) args[calendarField] = account;
    const single = pick(tool, "single_events", "singleEvents");
    if (single) args[single] = true;
    const order = pick(tool, "order_by", "orderBy");
    if (order) args[order] = "startTime";
    const max = pick(tool, "max_results", "maxResults", "limit");
    if (max) args[max] = 250;
    if (page && pageField) args[pageField] = page;
    const value = await invoke(client, tool, args);
    for (const row of list(value, "items", "events", "data")) {
      const parsed = parseGoogleEvent(row, account);
      if (parsed) out.push(parsed);
    }
    page = string(object(value).nextPageToken ?? object(value).next_page_token) || undefined;
    if (!page || !pageField) break;
  }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

/** Creates the event in the account's primary calendar. Guests get the calendar's invitation. */
export async function createCalendarEvent(
  client: CalendarMcpClient,
  account: string,
  input: CalendarNewEvent,
) {
  const tools = calendarTools(client);
  const tool = tools?.create;
  if (!tool) fail("forbidden");
  const wrapper = pick(tool, "event");
  const shape = wrapper ? object(object(tool.props.event).properties) : tool.props;
  const has = (...names: string[]) => names.find((name) => name in shape);
  const nested = object(shape.start).type === "object" || "properties" in object(shape.start);
  const body: Fields = {};
  const title = has("summary", "title");
  if (!title) fail("sign_in");
  body[title] = input.title;
  if (nested) {
    body.start = { dateTime: input.start, timeZone: input.timeZone };
    body.end = { dateTime: input.end, timeZone: input.timeZone };
  } else {
    const start = has("start_time", "startTime", "start");
    const end = has("end_time", "endTime", "end");
    if (!start || !end) fail("sign_in");
    body[start] = input.start;
    body[end] = input.end;
    const zone = has("time_zone", "timeZone", "timezone");
    if (zone) body[zone] = input.timeZone;
  }
  const location = has("location");
  if (location && input.location) body[location] = input.location;
  const description = has("description");
  if (description && input.description) body[description] = input.description;
  if (input.attendees.length) {
    const attendees = has("attendees");
    if (!attendees) fail("invalid_request");
    const items = object(object(shape[attendees]).items);
    body[attendees] =
      items.type === "string"
        ? [...input.attendees]
        : input.attendees.map((address) => ({ email: address }));
  }
  const args: Fields = wrapper ? { event: body } : body;
  const calendarField = pick(tool, "calendar_id", "calendarId");
  if (calendarField) args[calendarField] = account;
  const updates = pick(tool, "send_updates", "sendUpdates");
  if (updates && input.attendees.length) args[updates] = "all";
  const created = object(await invoke(client, tool, args, true));
  const row = Predicate.isObject(created.event) ? created.event : created;
  const id = string(row.id).slice(0, 512);
  const link = string(row.htmlLink ?? row.html_link ?? row.url);
  return {
    ...(id ? { id } : {}),
    ...(/^https:\/\/\S{1,2000}$/.test(link) ? { url: link } : {}),
  };
}
