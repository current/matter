import * as HostProcess from "@t3tools/shared/HostProcess";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";

import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import type { RemoteDelegation } from "../../peer/RemoteDelegation.ts";
import { MatterBotCalendarService } from "../bots/calendar/MatterBotCalendarService.ts";
import { parseGoogleEvent } from "../bots/calendar/calendarConnector.ts";
import { MatterBotConnections } from "../bots/connections/MatterBotConnections.ts";
import { GoogleConnector, googlePrefix } from "../bots/connectors/googleOAuthConnector.ts";
import { MatterBotGmailService } from "../bots/gmail/MatterBotGmailService.ts";
import { MatterBotMacAppsService } from "../bots/macApps/MatterBotMacAppsService.ts";
import { MatterBotService } from "../bots/MatterBotService.ts";
import { MatterBotStore } from "../bots/MatterBotStore.ts";
import { searchWeb } from "../bots/botWeb.ts";
import { voiceNameMatches } from "./voiceChatWords.ts";

class VoiceGoogleApiError extends Schema.TaggedError<VoiceGoogleApiError>()("VoiceGoogleApiError", {
  status: Schema.Number,
}) {}

export interface VoiceDirectToolResult {
  readonly ok: boolean;
  readonly spoken: string;
  readonly data?: string;
}

export type VoiceBackgroundTarget = "current_thread" | "bot" | "new_thread";

export interface VoiceBackgroundRunInput {
  readonly turnId: number;
  readonly task: string;
  readonly target?: VoiceBackgroundTarget;
  readonly project?: string | null;
  readonly preferredBot?: string | null;
  readonly driver?: string | null;
}

export interface VoiceBackgroundRunResult {
  readonly ok: boolean;
  readonly spoken: string;
  readonly taskId?: string;
  readonly threadId?: string;
  readonly runId?: string;
  readonly queued?: boolean;
}

export interface VoiceBotDispatchResult {
  readonly ok: boolean;
  readonly spoken: string;
  readonly botName?: string;
  readonly threadId?: string;
  readonly messageId?: string;
  readonly runId?: string;
  readonly queued?: boolean;
  readonly fallbackToNewThread?: boolean;
}

export interface VoiceDirectEmailItem {
  readonly from: string;
  readonly subject: string;
  readonly timestamp: string;
  readonly snippet: string;
  readonly unread?: boolean;
}

export interface VoiceDirectCalendarItem {
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay?: boolean;
  readonly location?: string;
}

const GMAIL_API_BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";
const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
  "&mdash;": ", ",
  "&ndash;": " - ",
};

/** Strips HTML, URLs, markdown, and excess whitespace so direct read tools never leak raw markup into speech. */
export function cleanSpokenSnippet(raw: string, maxChars = 140): string {
  const withoutScripts = raw
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  const decoded = withoutScripts
    .replace(
      /&(?:amp|lt|gt|quot|#39|apos|nbsp|mdash|ndash);/gi,
      (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? " ",
    )
    .replace(/&#(\d+);/g, (_match, code: string) => {
      const n = Number(code);
      return Number.isFinite(n) && n >= 32 && n < 127 ? String.fromCharCode(n) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_match, hex: string) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n >= 32 && n < 127 ? String.fromCharCode(n) : " ";
    });
  const cleaned = decoded
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[`*_~>|]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?;:])/g, "$1")
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars);
  const wordEnd = cut.lastIndexOf(" ");
  return `${(wordEnd >= Math.floor(maxChars * 0.6) ? cut.slice(0, wordEnd) : cut).trim()}...`;
}

/** Turns `"Sarah Chen <sarah@co.com>"` into `"Sarah Chen"` or `"bob@example.com"` into `"bob"`. */
export function friendlySender(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "Unknown sender";
  const bracket = trimmed.match(/^(.+?)\s*<[^>]+>$/);
  const name = (bracket ? bracket[1]! : trimmed).replace(/^["']+|["']+$/g, "").trim();
  if (name && !name.includes("@")) return cleanSpokenSnippet(name, 60) || "Unknown sender";
  const address = name.includes("@") ? name : trimmed.replace(/[<>]/g, "");
  const local = address
    .split("@")[0]
    ?.replace(/[._-]+/g, " ")
    .trim();
  return cleanSpokenSnippet(local || address, 60) || "Unknown sender";
}

export function computeCalendarRange(
  range: string | undefined,
  nowMs: number,
): { readonly from: number; readonly to: number; readonly label: string } {
  const zoned = DateTime.setZone(DateTime.makeUnsafe(nowMs), DateTime.zoneMakeLocal());
  const startOfToday = DateTime.toEpochMillis(DateTime.startOf(zoned, "day"));
  const dayMs = 86_400_000;
  const normalized = (range ?? "").trim().toLowerCase();
  if (normalized === "today") {
    return {
      from: Math.max(startOfToday, nowMs - 15 * 60_000),
      to: startOfToday + dayMs,
      label: "today",
    };
  }
  if (normalized === "tomorrow") {
    return {
      from: startOfToday + dayMs,
      to: startOfToday + 2 * dayMs,
      label: "tomorrow",
    };
  }
  if (normalized === "week" || normalized === "this week" || normalized === "next week") {
    return {
      from: Math.max(startOfToday, nowMs - 15 * 60_000),
      to: startOfToday + 7 * dayMs,
      label: "this week",
    };
  }
  return {
    from: Math.max(startOfToday, nowMs - 15 * 60_000),
    to: startOfToday + 2 * dayMs,
    label: "today and tomorrow",
  };
}

function formatSpokenTime(iso: string, nowMs: number, allDay = false): string {
  const localZone = DateTime.zoneMakeLocal();
  const zonedNow = DateTime.setZone(DateTime.makeUnsafe(nowMs), localZone);
  const todayStart = DateTime.toEpochMillis(DateTime.startOf(zonedNow, "day"));
  const dayMs = 86_400_000;
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T12:00:00Z` : iso;
  const parsed = DateTime.make(candidate);
  if (Option.isNone(parsed)) return iso;
  const zonedEvent = DateTime.setZone(parsed.value, localZone);
  const eventDayStart = DateTime.toEpochMillis(DateTime.startOf(zonedEvent, "day"));
  const parts = DateTime.toParts(zonedEvent);
  const dayDiff = Math.round((eventDayStart - todayStart) / dayMs);
  const weekday = WEEKDAYS[parts.weekDay] ?? "";
  const month = MONTHS[parts.month - 1] ?? "";
  const dayLabel =
    dayDiff === 0
      ? "today"
      : dayDiff === 1
        ? "tomorrow"
        : dayDiff === -1
          ? "yesterday"
          : Math.abs(dayDiff) > 6
            ? `${weekday}, ${month} ${parts.day}`
            : weekday;
  if (allDay) return `all day ${dayLabel}`;
  const hours = parts.hour;
  const minutes = parts.minute;
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  const clock =
    minutes === 0
      ? `${hour12} ${suffix}`
      : `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
  return `${dayLabel} at ${clock}`;
}

export function formatEmailToolResult(
  items: ReadonlyArray<VoiceDirectEmailItem>,
  query?: string,
): VoiceDirectToolResult {
  const cleanQuery = query ? cleanSpokenSnippet(query, 80) : "";
  if (items.length === 0) {
    return {
      ok: true,
      spoken: cleanQuery
        ? `No recent emails matched ${cleanQuery}.`
        : "Your inbox has no recent emails.",
    };
  }
  const lines = items.map((item, idx) => {
    const sender = friendlySender(item.from);
    const subject = cleanSpokenSnippet(item.subject, 100) || "no subject";
    const snippet = cleanSpokenSnippet(item.snippet, 120);
    const unread = item.unread ? " (unread)" : "";
    const when = item.timestamp ? `, ${item.timestamp}` : "";
    return `${idx + 1}. From ${sender}${unread}: "${subject}"${when}${snippet ? `: ${snippet}` : ""}`;
  });
  const top = items
    .slice(0, 2)
    .map(
      (item) =>
        `${friendlySender(item.from)} about ${cleanSpokenSnippet(item.subject, 60) || "no subject"}`,
    )
    .join(", and ");
  const spoken =
    items.length === 1
      ? `You have one email from ${top}.`
      : `You have ${items.length} recent emails, including ${top}.`;
  return { ok: true, spoken, data: lines.join("\n") };
}

export function formatCalendarToolResult(
  items: ReadonlyArray<VoiceDirectCalendarItem>,
  rangeLabel: string,
  nowMs: number,
  query?: string,
): VoiceDirectToolResult {
  const cleanQuery = query ? cleanSpokenSnippet(query, 80) : "";
  if (items.length === 0) {
    return {
      ok: true,
      spoken: cleanQuery
        ? `Nothing matching ${cleanQuery} on your calendar for ${rangeLabel}.`
        : `Your calendar is clear for ${rangeLabel}.`,
    };
  }
  const lines = items.map((event, idx) => {
    const title = cleanSpokenSnippet(event.title, 100) || "Busy";
    const when = formatSpokenTime(event.start, nowMs, event.allDay);
    const location = event.location ? `, at ${cleanSpokenSnippet(event.location, 80)}` : "";
    return `${idx + 1}. ${title}, ${when}${location}`;
  });
  const top = items
    .slice(0, 2)
    .map(
      (event) =>
        `${cleanSpokenSnippet(event.title, 60) || "Busy"} ${formatSpokenTime(event.start, nowMs, event.allDay)}`,
    )
    .join(", and ");
  const spoken =
    items.length === 1
      ? `You have one event for ${rangeLabel}: ${top}.`
      : `You have ${items.length} events for ${rangeLabel}, starting with ${top}.`;
  return { ok: true, spoken, data: lines.join("\n") };
}

export function formatWebSearchToolResult(
  hits: ReadonlyArray<{ readonly title: string; readonly url: string; readonly snippet: string }>,
  query: string,
): VoiceDirectToolResult {
  if (hits.length === 0) {
    return {
      ok: true,
      spoken: `I didn't find any web results for ${cleanSpokenSnippet(query, 80)}.`,
    };
  }
  const lines = hits.slice(0, 5).map((hit, idx) => {
    const title = cleanSpokenSnippet(hit.title, 100);
    const snippet = cleanSpokenSnippet(hit.snippet, 180);
    return `${idx + 1}. ${title}${snippet ? `: ${snippet}` : ""}`;
  });
  const firstSnippet = cleanSpokenSnippet(hits[0]!.snippet || hits[0]!.title, 180);
  return {
    ok: true,
    spoken: firstSnippet || "I found results on the web, though they were brief.",
    data: lines.join("\n"),
  };
}

function headerValue(
  headers: ReadonlyArray<{ readonly name?: unknown; readonly value?: unknown }>,
  target: string,
): string {
  const lower = target.toLowerCase();
  for (const h of headers) {
    if (typeof h.name === "string" && h.name.toLowerCase() === lower && typeof h.value === "string")
      return h.value;
  }
  return "";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export const NO_EMAIL_CONNECTED_SPOKEN =
  "No Gmail or Mail account is connected on this host yet. Connect Gmail in a bot's Connections first.";
export const NO_CALENDAR_CONNECTED_SPOKEN =
  "No Google or Apple Calendar is connected on this host yet. Connect Google Calendar in a bot's Connections first.";

export const makeVoiceDirectTools = Effect.gen(function* () {
  const botStore = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotStore));
  const botService = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotService));
  const botConnections = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotConnections));
  const google = Option.getOrUndefined(yield* Effect.serviceOption(GoogleConnector));
  const gmailService = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotGmailService));
  const calendarService = Option.getOrUndefined(
    yield* Effect.serviceOption(MatterBotCalendarService),
  );
  const macApps = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotMacAppsService));
  const httpClient = yield* HttpClient.HttpClient;
  const platform = yield* HostProcess.Platform;
  const sql = Option.getOrUndefined(yield* Effect.serviceOption(SqlClient.SqlClient));

  const listActiveBots = (): Effect.Effect<ReadonlyArray<MatterBot>> =>
    botStore
      ? botStore.list().pipe(
          Effect.map((list) => list.filter((b) => b.enabled && b.archivedAt === null)),
          Effect.orElseSucceed(() => [] as ReadonlyArray<MatterBot>),
        )
      : Effect.succeed([]);

  const fetchGoogleJson = Effect.fn("VoiceDirectTools.fetchGoogleJson")(function* (
    url: string,
    token: string,
  ) {
    const response = yield* httpClient
      .get(url, {
        headers: { Authorization: `Bearer ${token}`, accept: "application/json" },
      })
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      );
    if (response.status < 200 || response.status >= 300) {
      return yield* new VoiceGoogleApiError({ status: response.status });
    }
    return asRecord(yield* response.json);
  });

  const checkEmail = Effect.fn("VoiceDirectTools.checkEmail")(function* (input: {
    readonly query?: string;
    readonly limit?: number;
  }) {
    const limit = Math.max(1, Math.min(10, Math.round(input.limit ?? 5)));
    const rawQuery = input.query?.trim() ?? "";
    const gmailQuery = rawQuery || "in:inbox";
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);

    const run: Effect.Effect<VoiceDirectToolResult> = Effect.gen(function* () {
      const bots = yield* listActiveBots();
      const items: VoiceDirectEmailItem[] = [];
      const seenOAuthEmails = new Set<string>();
      let connectedSources = 0;

      // 1. Direct Google OAuth Gmail connections across active bots.
      if (botConnections && google && bots.length > 0) {
        const oauthAccounts: Array<{ botId: string; server: string; email: string }> = [];
        for (const bot of bots) {
          const conns = yield* botConnections.list(bot.id).pipe(Effect.orElseSucceed(() => []));
          for (const conn of conns) {
            if (conn.listError !== null || !conn.server.startsWith(`${googlePrefix}gmail/`))
              continue;
            const hasSearch = conn.tools.some(
              (t) => t.name === "gmail_search_messages" && t.mode !== "off",
            );
            if (!hasSearch) continue;
            const email = conn.server.split("/")[2]?.trim().toLowerCase() ?? "";
            if (!email || seenOAuthEmails.has(email)) continue;
            seenOAuthEmails.add(email);
            oauthAccounts.push({ botId: bot.id, server: conn.server, email });
          }
        }
        connectedSources += oauthAccounts.length;

        const fetched = yield* Effect.forEach(
          oauthAccounts.slice(0, 2),
          (account) =>
            Effect.gen(function* () {
              const token = yield* google.access(account.botId, account.server);
              const listUrl = `${GMAIL_API_BASE}messages?q=${encodeURIComponent(gmailQuery)}&maxResults=${limit}`;
              const listed = yield* fetchGoogleJson(listUrl, token);
              const rawMessages = Array.isArray(listed.messages) ? listed.messages : [];
              const ids = rawMessages
                .map((m) => asRecord(m).id)
                .filter((id): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]+$/.test(id))
                .slice(0, limit);
              return yield* Effect.forEach(
                ids,
                (id) =>
                  fetchGoogleJson(
                    `${GMAIL_API_BASE}messages/${id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
                    token,
                  ).pipe(
                    Effect.map((msg): VoiceDirectEmailItem => {
                      const payload = asRecord(msg.payload);
                      const headers = Array.isArray(payload.headers)
                        ? (payload.headers as Array<{ name?: unknown; value?: unknown }>)
                        : [];
                      const subject = headerValue(headers, "subject");
                      const from = headerValue(headers, "from");
                      const internalMs =
                        typeof msg.internalDate === "string"
                          ? Number(msg.internalDate)
                          : Number.NaN;
                      const iso = Number.isFinite(internalMs)
                        ? DateTime.formatIso(DateTime.makeUnsafe(internalMs))
                        : headerValue(headers, "date");
                      const labelIds = Array.isArray(msg.labelIds) ? msg.labelIds : [];
                      return {
                        from,
                        subject,
                        timestamp: iso ? formatSpokenTime(iso, nowMs) : "",
                        snippet: typeof msg.snippet === "string" ? msg.snippet : "",
                        unread: labelIds.includes("UNREAD"),
                      };
                    }),
                    Effect.orElseSucceed(() => null),
                  ),
                { concurrency: 5 },
              );
            }).pipe(Effect.orElseSucceed(() => [] as Array<VoiceDirectEmailItem | null>)),
          { concurrency: 2 },
        );
        for (const group of fetched) {
          for (const item of group) if (item) items.push(item);
        }
      }

      // 2. Legacy/MCP MatterBotGmailService accounts not covered by direct OAuth.
      if (gmailService && bots.length > 0 && items.length < limit) {
        for (const bot of bots) {
          const granted = yield* gmailService
            .accounts(bot.id)
            .pipe(Effect.orElseSucceed(() => ({ accounts: [] })));
          for (const acc of granted.accounts) {
            const addr = acc.email.trim().toLowerCase();
            if (seenOAuthEmails.has(addr)) continue;
            seenOAuthEmails.add(addr);
            connectedSources++;
            const page = yield* gmailService
              .search(bot.id, { email: acc.email, query: gmailQuery, offset: 0 })
              .pipe(Effect.orElseSucceed(() => null));
            if (!page) continue;
            for (const row of page.results.slice(0, limit - items.length)) {
              items.push({
                from: acc.email,
                subject: row.subject,
                timestamp: row.timestamp ? formatSpokenTime(row.timestamp, nowMs) : "",
                snippet: "",
                unread: row.isUnread,
              });
            }
            if (items.length >= limit) break;
          }
          if (items.length >= limit) break;
        }
      }

      // 3. macOS Apple Mail fallback when no Gmail account is connected on this host.
      if (connectedSources === 0 && macApps && platform === "darwin") {
        const mailResult = yield* macApps
          .call("mailSearch", {
            query: rawQuery || "@",
            mailbox: "inbox",
            limit,
          })
          .pipe(Effect.result);
        if (mailResult._tag === "Success") {
          connectedSources++;
          for (const msg of mailResult.success.messages.slice(0, limit)) {
            items.push({
              from: msg.from,
              subject: msg.subject,
              timestamp: msg.receivedAt ? formatSpokenTime(msg.receivedAt, nowMs) : "",
              snippet: "",
            });
          }
        }
      }

      if (connectedSources === 0) {
        return { ok: false, spoken: NO_EMAIL_CONNECTED_SPOKEN };
      }
      return formatEmailToolResult(items.slice(0, limit), rawQuery || undefined);
    });

    return yield* run.pipe(
      Effect.timeoutOrElse({
        duration: "4 seconds",
        orElse: () =>
          Effect.succeed<VoiceDirectToolResult>({
            ok: false,
            spoken:
              "Checking email took too long right now. Want me to check it in the background?",
          }),
      }),
    );
  });

  const checkCalendar = Effect.fn("VoiceDirectTools.checkCalendar")(function* (input: {
    readonly range?: string;
    readonly query?: string;
  }) {
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const { from, to, label } = computeCalendarRange(input.range, nowMs);
    const filter = input.query?.trim().toLowerCase() ?? "";

    const run: Effect.Effect<VoiceDirectToolResult> = Effect.gen(function* () {
      const bots = yield* listActiveBots();
      const events: VoiceDirectCalendarItem[] = [];
      const seenGoogleEmails = new Set<string>();
      let connectedSources = 0;

      // 1. Direct Google OAuth Calendar connections across active bots.
      if (botConnections && google && bots.length > 0) {
        const oauthCalendars: Array<{ botId: string; server: string; email: string }> = [];
        for (const bot of bots) {
          const conns = yield* botConnections.list(bot.id).pipe(Effect.orElseSucceed(() => []));
          for (const conn of conns) {
            if (conn.listError !== null || !conn.server.startsWith(`${googlePrefix}calendar/`))
              continue;
            const hasEvents = conn.tools.some(
              (t) => t.name === "calendar_list_events" && t.mode !== "off",
            );
            if (!hasEvents) continue;
            const email = conn.server.split("/")[2]?.trim().toLowerCase() ?? "";
            if (!email || seenGoogleEmails.has(email)) continue;
            seenGoogleEmails.add(email);
            oauthCalendars.push({ botId: bot.id, server: conn.server, email });
          }
        }
        connectedSources += oauthCalendars.length;

        const fetched = yield* Effect.forEach(
          oauthCalendars.slice(0, 3),
          (cal) =>
            Effect.gen(function* () {
              const token = yield* google.access(cal.botId, cal.server);
              const url =
                `${CALENDAR_API_BASE}?singleEvents=true&orderBy=startTime&maxResults=20` +
                `&timeMin=${encodeURIComponent(DateTime.formatIso(DateTime.makeUnsafe(from)))}` +
                `&timeMax=${encodeURIComponent(DateTime.formatIso(DateTime.makeUnsafe(to)))}`;
              const data = yield* fetchGoogleJson(url, token);
              const rows = Array.isArray(data.items) ? data.items : [];
              const parsed: VoiceDirectCalendarItem[] = [];
              for (const row of rows) {
                const event = parseGoogleEvent(asRecord(row), cal.email);
                if (event) {
                  parsed.push({
                    title: event.title,
                    start: event.start,
                    end: event.end,
                    allDay: event.allDay,
                    ...(event.location ? { location: event.location } : {}),
                  });
                }
              }
              return parsed;
            }).pipe(Effect.orElseSucceed(() => [] as VoiceDirectCalendarItem[])),
          { concurrency: 3 },
        );
        for (const group of fetched) events.push(...group);
      }

      // 2. Legacy/ICS MatterBotCalendarService accounts.
      if (calendarService && bots.length > 0) {
        const seenCalIds = new Set<string>();
        for (const bot of bots) {
          const granted = yield* calendarService
            .accounts(bot.id)
            .pipe(Effect.orElseSucceed(() => []));
          const ids = granted
            .filter((cal) => {
              if (seenCalIds.has(cal.id)) return false;
              if (cal.kind === "google" && seenGoogleEmails.has(cal.label.trim().toLowerCase()))
                return false;
              seenCalIds.add(cal.id);
              return true;
            })
            .map((cal) => cal.id);
          if (ids.length === 0) continue;
          connectedSources += ids.length;
          const result = yield* calendarService
            .events(bot.id, { from, to, ids })
            .pipe(Effect.orElseSucceed(() => null));
          if (!result) continue;
          for (const event of result.events) {
            events.push({
              title: event.title,
              start: event.start,
              end: event.end,
              allDay: event.allDay,
              ...(event.location ? { location: event.location } : {}),
            });
          }
        }
      }

      // 3. macOS Apple Calendar fallback when no Google/ICS calendar is connected.
      if (connectedSources === 0 && macApps && platform === "darwin") {
        const listResult = yield* macApps.call("calendarList", {}).pipe(Effect.result);
        if (listResult._tag === "Success" && listResult.success.calendars.length > 0) {
          connectedSources++;
          const fromIso = DateTime.formatIso(DateTime.makeUnsafe(from));
          const toIso = DateTime.formatIso(DateTime.makeUnsafe(to));
          const batches = yield* Effect.forEach(
            listResult.success.calendars.slice(0, 4),
            (cal) =>
              macApps.call("calendarEvents", { calendarId: cal.id, from: fromIso, to: toIso }).pipe(
                Effect.map((res) =>
                  res.events.map((e): VoiceDirectCalendarItem => ({
                    title: e.title,
                    start: e.start,
                    end: e.end,
                    allDay: e.allDay,
                    ...(e.location ? { location: e.location } : {}),
                  })),
                ),
                Effect.orElseSucceed(() => [] as VoiceDirectCalendarItem[]),
              ),
            { concurrency: 4 },
          );
          for (const batch of batches) events.push(...batch);
        }
      }

      if (connectedSources === 0) {
        return { ok: false, spoken: NO_CALENDAR_CONNECTED_SPOKEN };
      }

      // Deduplicate and filter.
      const deduped: VoiceDirectCalendarItem[] = [];
      const seen = new Set<string>();
      for (const event of events) {
        const key = `${event.title.trim().toLowerCase()}|${event.start}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (
          filter &&
          !event.title.toLowerCase().includes(filter) &&
          !(event.location ?? "").toLowerCase().includes(filter)
        )
          continue;
        deduped.push(event);
      }
      deduped.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      return formatCalendarToolResult(deduped.slice(0, 12), label, nowMs, input.query);
    });

    return yield* run.pipe(
      Effect.timeoutOrElse({
        duration: "4 seconds",
        orElse: () =>
          Effect.succeed<VoiceDirectToolResult>({
            ok: false,
            spoken:
              "Checking your calendar took too long right now. Want me to check it in the background?",
          }),
      }),
    );
  });

  const voiceWebSearch = Effect.fn("VoiceDirectTools.webSearch")(function* (input: {
    readonly query: string;
  }) {
    const query = input.query.trim();
    if (!query) {
      return {
        ok: false,
        spoken: "What would you like me to search for?",
      } satisfies VoiceDirectToolResult;
    }
    return yield* searchWeb(query, 5).pipe(
      Effect.timeout("4 seconds"),
      Effect.map((hits) => formatWebSearchToolResult(hits, query)),
      Effect.catch((error) =>
        Effect.succeed<VoiceDirectToolResult>({
          ok: false,
          spoken:
            error._tag === "TimeoutError"
              ? "Web search took too long right now. Want me to look it up in the background?"
              : "Web search isn't reachable right now.",
        }),
      ),
    );
  });

  /** The active bot a spoken name is, in full; null when it is nobody's. */
  const findBot = Effect.fn("VoiceDirectTools.findBot")(function* (name: string) {
    if (!botService || !(yield* botService.enabled.pipe(Effect.orElseSucceed(() => false))))
      return null;
    const bots = yield* botService.list().pipe(Effect.orElseSucceed(() => []));
    return (
      bots.find(
        (bot) =>
          bot.enabled &&
          bot.archivedAt === null &&
          (voiceNameMatches(name, bot.name) === "exact" ||
            voiceNameMatches(name, bot.handle) === "exact"),
      ) ?? null
    );
  });

  const dispatchBot = Effect.fn("VoiceDirectTools.dispatchBot")(function* (input: {
    readonly task: string;
    readonly preferredBot?: string | null;
    readonly linkedRequests?: RemoteDelegation["Service"]["requestsWaiting"];
    readonly threadManagement?: ThreadManagementService["Service"];
  }) {
    if (!botService) {
      return {
        ok: false,
        fallbackToNewThread: true,
        spoken: "No personal bot is available on this host.",
      } satisfies VoiceBotDispatchResult;
    }
    const enabled = yield* botService.enabled.pipe(Effect.orElseSucceed(() => false));
    if (!enabled) {
      return {
        ok: false,
        fallbackToNewThread: true,
        spoken: "Bots are disabled on this host.",
      } satisfies VoiceBotDispatchResult;
    }
    const list = yield* botService.list().pipe(Effect.orElseSucceed(() => []));
    const active = list.filter((b) => b.enabled && b.archivedAt === null);
    if (active.length === 0) {
      return {
        ok: false,
        fallbackToNewThread: true,
        spoken: "No active personal bot is configured on this host.",
      } satisfies VoiceBotDispatchResult;
    }
    const wanted = input.preferredBot?.trim().toLowerCase() ?? "";
    const chosen =
      (wanted
        ? active.find(
            (b) =>
              b.name.toLowerCase() === wanted ||
              b.handle.toLowerCase() === wanted ||
              b.id.toLowerCase() === wanted ||
              b.name.toLowerCase().includes(wanted),
          )
        : undefined) ??
      active.find((b) => b.primary) ??
      active[0]!;

    const nonce = yield* randomUuidV4;
    const sent = yield* botService
      .message(
        chosen.id,
        input.task,
        "user",
        nonce,
        input.linkedRequests ? { linkedRequests: input.linkedRequests } : undefined,
      )
      .pipe(Effect.timeout("6 seconds"), Effect.result);
    if (sent._tag === "Failure") {
      return {
        ok: false,
        spoken: `I couldn't hand that to ${chosen.name} right now. Check chat.`,
      } satisfies VoiceBotDispatchResult;
    }
    const { threadId, delivery, messageId } = sent.success;
    let runId: string | undefined;
    if (sql && messageId) {
      const rows = yield* sql<{ run_id: string }>`
        SELECT run_id FROM orchestration_v2_projection_runs
        WHERE thread_id=${threadId} AND json_extract(payload_json, '$.userMessageId')=${messageId}
        ORDER BY ordinal DESC LIMIT 1
      `.pipe(Effect.orElseSucceed(() => []));
      runId = rows[0]?.run_id;
    }
    if (!runId && input.threadManagement) {
      const shell = yield* input.threadManagement
        .getThreadShell(threadId)
        .pipe(Effect.orElseSucceed(() => null));
      runId = shell?.activeRunId ?? undefined;
    }
    const queued = delivery === "queued";
    return {
      ok: true,
      botName: chosen.name,
      threadId,
      ...(messageId ? { messageId } : {}),
      ...(runId ? { runId } : {}),
      queued,
      spoken: queued
        ? `Queued that with ${chosen.name}. I'll let you know when it's done.`
        : `On it. ${chosen.name} is handling that in the background, and I'll let you know when it's done.`,
    } satisfies VoiceBotDispatchResult;
  });

  return {
    checkEmail,
    checkCalendar,
    webSearch: voiceWebSearch,
    dispatchBot,
    findBot,
  };
});
