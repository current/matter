import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { type MatterBotCardContent, MatterBotCardRef } from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import { MatterBotGmailService } from "../gmail/MatterBotGmailService.ts";
import { MatterBotCalendarService } from "../calendar/MatterBotCalendarService.ts";
import { MatterBotCardService } from "../cards/MatterBotCardService.ts";
import { CardSendFailed } from "../cards/cardActions.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { isConnectorFailure } from "./connectorFailure.ts";
import { outsideOrigin } from "./botToolGate.ts";
import { makeRegistry, unavailable } from "./connectorRegistry.ts";
import { scopeTool } from "./lazyToolCatalog.ts";
import * as DateTime from "effect/DateTime";
import { type GoogleOptions, googlePrefix } from "./googleOAuthConnector.ts";
import { parseGoogleEvent } from "../calendar/calendarConnector.ts";
import { googlePage, googleReply, googleThread } from "../gmail/gmailConnector.ts";
import { freeSlots, busyRanges } from "../calendar/freeSlots.ts";

export const pendingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  matterCard: MatterBotCardRef,
});
const message = {
  email: Schema.String,
  to: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  replyToThreadId: Schema.optionalKey(Schema.String),
};
const range = { from: Schema.Number, to: Schema.Number, ids: Schema.Array(Schema.String) };
const request = Schema.Union([
  Schema.Struct({
    op: Schema.Literal("gmail_search_messages"),
    email: Schema.String,
    query: Schema.String,
    offset: Schema.Number,
  }),
  Schema.Struct({
    op: Schema.Literal("gmail_read_thread"),
    email: Schema.String,
    threadId: Schema.String,
  }),
  Schema.Struct({ op: Schema.Literals(["gmail_create_draft", "gmail_send_email"]), ...message }),
  Schema.Struct({ op: Schema.Literal("calendar_list_events"), ...range }),
  Schema.Struct({
    op: Schema.Literal("calendar_find_free"),
    ...range,
    timeZone: Schema.String,
    dayStart: Schema.String,
    dayEnd: Schema.String,
    durationMinutes: Schema.Number,
    limit: Schema.Number,
    weekdaysOnly: Schema.Boolean,
  }),
  Schema.Struct({
    op: Schema.Literal("calendar_create_event"),
    calendarId: Schema.String,
    title: Schema.String,
    start: Schema.String,
    end: Schema.String,
    timeZone: Schema.String,
    attendees: Schema.Array(Schema.String),
    location: Schema.optionalKey(Schema.String),
    description: Schema.optionalKey(Schema.String),
  }),
]);
type Request = typeof request.Type;
const stored = Schema.Struct({
  args: request,
  key: Schema.String,
  run: Schema.String,
  binding: Schema.String,
  outside: Schema.optionalKey(Schema.Boolean),
});
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
);
const decodeStored = Schema.decodeUnknownEffect(stored);
const fail = (cause?: unknown) =>
  isConnectorFailure(cause)
    ? new OrchestratorMcpFailure({ code: "orchestration_error", message: cause.message })
    : new OrchestratorMcpFailure({
        code: "capability_denied",
        message: "Account unavailable or action blocked. Check the connection before retrying.",
      });
const GMAIL_MODE_RANK = { read: 1, draft: 2, send: 3 } as const;

export const makeAccounts = Effect.fn("AccountRegistry.make")(function* (
  discover: Effect.Success<typeof makeRegistry>,
) {
  const cards = yield* MatterBotCardService;
  const gmail = yield* MatterBotGmailService;
  const calendar = yield* MatterBotCalendarService;
  const threads = yield* ThreadManagementService;
  const gate = yield* cards.gate;
  const accounts = Effect.fn("AccountRegistry.accounts")(function* (bot: MatterBot) {
    const registry = yield* discover(bot);
    const servers = Array.from(
      new Set(
        registry.entries.filter((e) => e.server.startsWith(googlePrefix)).map((e) => e.server),
      ),
    );
    const mail = yield* gmail.accounts(bot.id);
    const calendars = [...(yield* calendar.accounts(bot.id))];
    const legacyMailbox = [...mail.accounts];
    const mailbox = [...mail.accounts];
    const routes = new Map<string, string>();
    const oauthGmailModes = new Map<string, "read" | "draft" | "send">();
    for (const server of servers) {
      const [, service, rawEmail] = server.split("/");
      const email = rawEmail?.trim().toLowerCase();
      if (!email) continue;
      const has = (name: string) =>
        registry.entries.some((e) => e.server === server && e.name === name);
      if (service === "gmail") {
        const oauthMode = has("gmail_send_email")
          ? ("send" as const)
          : has("gmail_create_draft")
            ? ("draft" as const)
            : ("read" as const);
        const existingOAuthMode = oauthGmailModes.get(email);
        if (
          existingOAuthMode === undefined ||
          GMAIL_MODE_RANK[oauthMode] > GMAIL_MODE_RANK[existingOAuthMode]
        ) {
          routes.set(email, server);
          oauthGmailModes.set(email, oauthMode);
        }
        const existingIndex = mailbox.findIndex((a) => a.email.trim().toLowerCase() === email);
        const existing = existingIndex >= 0 ? mailbox[existingIndex] : undefined;
        if (existing) {
          if (GMAIL_MODE_RANK[oauthMode] > GMAIL_MODE_RANK[existing.mode]) {
            mailbox[existingIndex] = { email, mode: oauthMode };
          }
        } else {
          mailbox.push({ email, mode: oauthMode });
        }
      }
      if (service === "calendar" && has("calendar_list_events")) {
        const legacy = calendars.findIndex((a) => a.kind === "google" && a.label === email);
        if (legacy >= 0) calendars.splice(legacy, 1);
        const id = "oauth:" + hashToolInput({ server }).slice(0, 24);
        routes.set(id, server);
        calendars.push({
          id,
          label: email,
          kind: "google",
          mode: has("calendar_create_event") ? "add" : "read",
        });
      }
    }
    return { registry, legacyMailbox, mailbox, calendars, routes };
  });
  const resolve = Effect.fn("AccountRegistry.resolve")(function* (bot: MatterBot, args: Request) {
    const { registry, routes, legacyMailbox, calendars } = yield* accounts(bot);
    const targets =
      "email" in args
        ? [args.email]
        : "calendarId" in args
          ? [args.calendarId]
          : [...args.ids].sort();
    const name = args.op === "calendar_find_free" ? "calendar_list_events" : args.op;
    const readOnly = [
      "gmail_read_thread",
      "gmail_search_messages",
      "calendar_list_events",
    ].includes(name);
    const routeKey = (id: string) => ("email" in args ? id.trim().toLowerCase() : id);
    const policies = [];
    for (const id of targets) {
      const key = routeKey(id);
      const server = routes.get(key);
      const tool = server
        ? registry.entries.find((e) => e.server === server && e.name === name)
        : undefined;
      if (tool && server) {
        policies.push({ server, binding: registry.binding(tool), mode: tool.mode });
      } else if (!("email" in args) && server) {
        return yield* unavailable();
      } else {
        const account =
          "email" in args
            ? legacyMailbox.find((a) => a.email.trim().toLowerCase() === key)
            : calendars.find((a) => a.id === id);
        if (
          !account ||
          (args.op === "gmail_send_email" && account.mode !== "send") ||
          (args.op === "gmail_create_draft" && account.mode === "read") ||
          (args.op === "calendar_create_event" && account.mode !== "add")
        )
          return yield* unavailable();
        policies.push({
          server: ("email" in args ? "Gmail/" : "Calendar/") + id,
          binding: hashToolInput({
            ...account,
            source: yield* "email" in args
              ? gmail.accountKey(bot.id, id)
              : calendar.accountKey(bot.id, id),
          }),
          mode: readOnly ? "allow" : "ask",
        });
      }
    }
    if (!policies.length || new Set(targets).size !== targets.length) return yield* unavailable();
    const entry = scopeTool(policies.map((p) => p.server).join(", "), {
      name,
      readOnly,
      mode: policies.some((p) => p.mode === "ask") ? "ask" : "allow",
    });
    const binding = policies.length === 1 ? policies[0]!.binding : hashToolInput({ policies });
    const google = Effect.fn("AccountRegistry.google")(function* (
      id: string,
      params: Record<string, unknown>,
      options?: GoogleOptions,
    ) {
      const server = routes.get(routeKey(id));
      const tool = server
        ? registry.entries.find((e) => e.server === server && e.name === name)
        : undefined;
      if (!tool) return yield* unavailable();
      return (yield* registry.execute(tool, params, options)) as Record<string, unknown>;
    });
    const invoke = Effect.gen(function* () {
      if ("email" in args) {
        const oauthServer = routes.get(routeKey(args.email));
        const hasOAuthTool =
          oauthServer !== undefined &&
          registry.entries.some((e) => e.server === oauthServer && e.name === name);
        if (!hasOAuthTool) {
          if (args.op === "gmail_search_messages") return yield* gmail.search(bot.id, args);
          if (args.op === "gmail_read_thread") return yield* gmail.read(bot.id, args);
          return yield* (args.op === "gmail_create_draft" ? gmail.draft : gmail.send)(bot.id, args);
        }
        if (args.op === "gmail_search_messages") {
          const response = yield* google(
            args.email,
            { query: args.query },
            { offset: args.offset },
          );
          return yield* Effect.try({ try: () => googlePage(response, args.email), catch: fail });
        }
        if (args.op === "gmail_read_thread") {
          const response = yield* google(args.email, {
            threadId: args.threadId.replace(/^thread-f:/, ""),
          });
          return yield* Effect.try({
            try: () => googleThread(response, args.email, args.threadId),
            catch: fail,
          });
        }
        let options: GoogleOptions = {};
        if (args.replyToThreadId) {
          const reader = registry.entries.find(
            (e) => e.server === oauthServer && e.name === "gmail_read_thread" && e.mode === "allow",
          );
          if (!reader) return yield* unavailable();
          const data = yield* registry.execute(reader, {
            threadId: args.replyToThreadId.replace(/^thread-f:/, ""),
          });
          options = {
            reply: yield* Effect.try({
              try: () => googleReply(data as Record<string, unknown>, args),
              catch: fail,
            }),
          };
        }
        yield* google(args.email, { to: args.to, subject: args.subject, text: args.text }, options);
        return { status: args.op === "gmail_create_draft" ? "draft" : "sent" };
      }
      if (args.op === "calendar_create_event") {
        if (!routes.has(args.calendarId))
          return yield* calendar.addEvent(bot.id, args.calendarId, args);
        return yield* google(
          args.calendarId,
          {
            calendarId: "primary",
            summary: args.title,
            start: args.start,
            end: args.end,
          },
          args,
        );
      }
      if (args.to <= args.from || args.to - args.from > 62 * 86400000) return yield* unavailable();
      const ids = args.ids.filter((id) => !routes.has(id));
      const data = ids.length
        ? yield* calendar.events(bot.id, { ...args, ids })
        : { events: [], unavailable: [] };
      const events = [...data.events];
      const selected = calendars.filter((a) => args.ids.includes(a.id));
      for (const a of selected) {
        if (!routes.has(a.id)) continue;
        const response = yield* google(a.id, {
          calendarId: "primary",
          timeMin: DateTime.formatIso(DateTime.makeUnsafe(args.from)),
          timeMax: DateTime.formatIso(DateTime.makeUnsafe(args.to)),
        });
        if (response.nextPageToken) return yield* unavailable();
        const rows = yield* decodeRows(response.items ?? []);
        for (const row of rows) {
          const event = parseGoogleEvent(row, a.label);
          if (event) events.push({ ...event, calendar: a.id });
        }
      }
      events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      if (args.op === "calendar_find_free") {
        const checked = selected
          .filter((a) => !data.unavailable.some((u) => u.id === a.id))
          .map((a) => a.id);
        if (!checked.length || args.dayEnd <= args.dayStart) return yield* unavailable();
        return {
          slots: freeSlots(busyRanges(events, args.timeZone), args),
          checked,
          unavailable: data.unavailable,
        };
      }
      return {
        calendars: selected,
        events: events.slice(0, 300),
        unavailable: data.unavailable,
        ...(events.length > 300
          ? { note: "Only the first 300 events; ask for a shorter range." }
          : {}),
      };
    });
    return { entry, binding, invoke };
  });
  yield* cards.registerEffect("account", (raw, card, bot, action) => {
    let dispatched = false;
    return Effect.gen(function* () {
      const { args, key, run, binding, outside = true } = yield* decodeStored(raw);
      if (!bot.enabled || bot.archivedAt || card.runId !== run) return yield* unavailable();
      let current = args;
      if (
        card.kind === "email_draft" &&
        (args.op === "gmail_send_email" ||
          (args.op === "gmail_create_draft" && action.action === "save_draft"))
      ) {
        const { to, cc, bcc, attachments, subject, text } = card.payload;
        if (!to[0] || to.length !== 1 || cc.length || bcc?.length || attachments?.length)
          return yield* unavailable();
        current = {
          ...args,
          to: to[0],
          subject,
          text,
          ...(action.action === "save_draft" ? { op: "gmail_create_draft" as const } : {}),
        };
      } else if (card.kind === "event" && args.op === "calendar_create_event") {
        if (card.payload.calendar?.id !== args.calendarId) return yield* unavailable();
        const { calendar: _calendar, ...details } = card.payload;
        current = {
          op: args.op,
          calendarId: args.calendarId,
          title: card.title ?? "Event",
          ...details,
        };
      } else if (card.kind !== "confirm" || card.revision !== 1) return yield* unavailable();
      const route = yield* resolve(bot, current);
      if ((action.action === "save_draft" ? yield* resolve(bot, args) : route).binding !== binding)
        return yield* unavailable();
      const value = yield* gate.execute(
        { ...route, bot: bot.id, run, args: current, outside },
        key,
        Effect.suspend(() => {
          dispatched = true;
          return route.invoke;
        }),
        unavailable,
        { cardId: card.id, always: card.kind === "confirm" && !!action.alwaysAllow },
      );
      return encode(value).slice(0, 4000);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CardSendFailed({
            cause,
            message: isConnectorFailure(cause)
              ? cause.message
              : dispatched
                ? "Account action unavailable. Verify the outcome before retrying."
                : "This account action isn't available, so nothing was sent or changed.",
            uncertain: isConnectorFailure(cause) ? cause.uncertain : dispatched,
          }),
      ),
    );
  });
  const call = Effect.fn("AccountRegistry.call")(function* (
    bot: MatterBot,
    threadId: ThreadId,
    args: Request,
    card?: { content: MatterBotCardContent; title: string | null; reviewOnly?: boolean },
  ) {
    const run = (yield* threads.getThreadShell(threadId))?.activeRunId;
    if (!run) return yield* unavailable();
    const origin = (yield* threads.getThreadRecords(threadId, ["runs"], {
      runIds: [run],
    })).runs.find((r) => r.id === run);
    if (!origin?.activeAttemptId) return yield* unavailable();
    const { entry, binding, invoke } = yield* resolve(bot, args);
    const reviewOnly = card?.reviewOnly === true;
    const key = gate.occurrence(
      threadId,
      origin.activeAttemptId,
      run,
      reviewOnly ? "review:" + entry.id : entry.id,
      args,
    );
    return yield* gate.execute(
      { entry, binding, run, args, bot: bot.id, outside: outsideOrigin(origin), reviewOnly },
      key,
      invoke,
      () =>
        Effect.gen(function* () {
          const effect = {
            type: "account",
            input: { key, binding, run, args, outside: outsideOrigin(origin) },
          };
          const body = encode({ server: entry.server, tool: entry.name, arguments: args });
          if (!card && body.length > 7900) return yield* unavailable();
          return yield* cards.create({
            bot,
            threadId,
            expectedRunId: run,
            effect,
            ...(card
              ? { title: card.title, content: card.content }
              : {
                  title: "Approve connector action",
                  content: {
                    kind: "confirm",
                    payload: {
                      body: "~~~json\n" + body + "\n~~~",
                      tone: "danger",
                      confirmLabel: "Allow once",
                      alwaysLabel: "Always allow",
                      cancelLabel: "Deny",
                    },
                  },
                }),
          });
        }),
    );
  }, Effect.mapError(fail));
  return {
    accounts: (bot: MatterBot) =>
      accounts(bot).pipe(
        Effect.map(({ mailbox, calendars }) => ({ mailbox, calendars })),
        Effect.mapError(fail),
      ),
    call,
  };
});
const make = Effect.flatMap(makeRegistry, makeAccounts);
export class AccountRegistry extends Context.Service<
  AccountRegistry,
  Effect.Success<typeof make>
>()("t3/matter/bots/connectors/accountRegistry") {}
export const layer = Layer.effect(AccountRegistry, make);
