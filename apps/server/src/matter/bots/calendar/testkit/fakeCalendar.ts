import type { CalendarMcpClient } from "../calendarTypes.ts";

/**
 * A Google Calendar MCP server in memory, in the two argument shapes the connector reads:
 * `google` (list_events with camelCase fields, flat create) and `claude` (claude.ai's
 * list_gcal_* tools with snake_case fields and an `event` wrapper).
 */
export interface FakeEvent {
  readonly id: string;
  readonly summary: string;
  readonly start: { readonly dateTime?: string; readonly date?: string };
  readonly end: { readonly dateTime?: string; readonly date?: string };
  readonly transparency?: "transparent";
  readonly attendees?: ReadonlyArray<{ email: string; self?: boolean; responseStatus?: string }>;
}

const str = { type: "string" };
const when = { type: "object", properties: { dateTime: str, timeZone: str } };
const text = (value: unknown) => ({ content: [{ type: "text", text: JSON.stringify(value) }] });

export function fakeCalendar(options: {
  readonly email: string;
  readonly events: FakeEvent[];
  readonly shape?: "google" | "claude";
  readonly readOnly?: boolean;
}) {
  const claude = options.shape === "claude";
  const created: Array<Record<string, unknown>> = [];
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const names = claude
    ? { calendars: "list_gcal_calendars", events: "list_gcal_events", create: "create_gcal_event" }
    : { calendars: "list_calendars", events: "list_events", create: "create_event" };
  const eventProps = {
    summary: str,
    description: str,
    location: str,
    start: when,
    end: when,
    attendees: { type: "array", items: { type: "object" } },
  };
  const tools: Array<CalendarMcpClient["tools"][number]> = [
    {
      name: names.calendars,
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    },
    {
      name: names.events,
      inputSchema: claude
        ? {
            type: "object",
            properties: { calendar_id: str, time_min: str, time_max: str, page_token: str },
          }
        : {
            type: "object",
            properties: {
              calendarId: str,
              timeMin: str,
              timeMax: str,
              singleEvents: { type: "boolean" },
              orderBy: str,
            },
            required: ["timeMin", "timeMax"],
          },
      annotations: { readOnlyHint: true },
    },
  ];
  if (!options.readOnly)
    tools.push({
      name: names.create,
      inputSchema: claude
        ? {
            type: "object",
            properties: {
              calendar_id: str,
              send_updates: str,
              event: { type: "object", properties: eventProps },
            },
            required: ["event"],
          }
        : {
            type: "object",
            properties: { calendarId: str, sendUpdates: str, ...eventProps },
            required: ["summary", "start", "end"],
          },
      annotations: { readOnlyHint: false },
    });
  const client: CalendarMcpClient = {
    tools,
    async call(tool, args) {
      calls.push({ tool, args });
      if (tool === names.calendars)
        return text({
          items: [
            { id: options.email, summary: options.email, primary: true },
            { id: "holidays@group.v.calendar.google.com", summary: "Holidays" },
          ],
        });
      if (tool === names.events) {
        const min = Date.parse(String(args.timeMin ?? args.time_min));
        const max = Date.parse(String(args.timeMax ?? args.time_max));
        const items = options.events.filter((event) => {
          const start = Date.parse(event.start.dateTime ?? event.start.date ?? "");
          const end = Date.parse(event.end.dateTime ?? event.end.date ?? "");
          return start < max && end > min;
        });
        return text({ items });
      }
      if (tool === names.create) {
        const body = (claude ? args.event : args) as Record<string, unknown>;
        created.push({ ...args });
        const id = `evt${created.length}`;
        options.events.push({
          id,
          summary: String(body.summary),
          start: body.start as FakeEvent["start"],
          end: body.end as FakeEvent["end"],
        });
        return text({ id, htmlLink: `https://calendar.google.com/event?eid=${id}` });
      }
      return { isError: true, content: [{ type: "text", text: "unknown tool" }] };
    },
  };
  return { client, created, calls };
}
