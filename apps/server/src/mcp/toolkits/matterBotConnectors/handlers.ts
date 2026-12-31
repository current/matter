import { compactT3McpToolOutput } from "@t3tools/shared/toolOutput";
import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";

import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as McpSchema from "effect/ai/McpSchema";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import { MatterBotCardService } from "../../../matter/bots/cards/MatterBotCardService.ts";
import { CardSendFailed } from "../../../matter/bots/cards/cardActions.ts";
import { makeRegistry, unavailable } from "../../../matter/bots/connectors/connectorRegistry.ts";
import { MatterBotCardContent } from "@t3tools/contracts/matterBotCards";
import {
  makeSecrets,
  SecretRequest,
  secretTool,
} from "../../../matter/bots/connectors/secretRequest.ts";
import { prefix, prepareArgs, scopeTool } from "../../../matter/bots/connectors/lazyToolCatalog.ts";
import { isConnectorFailure } from "../../../matter/bots/connectors/connectorFailure.ts";
import { outsideOrigin } from "../../../matter/bots/connectors/botToolGate.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";
import { activeBot } from "../matterBots/handlers.ts";

const input = Schema.Struct({
  id: Schema.String,
  key: Schema.String,
  binding: Schema.String,
  outside: Schema.optionalKey(Schema.Boolean),
  run: Schema.String,
  args: Schema.Record(Schema.String, Schema.Unknown),
});
const decodeSecret = Schema.decodeUnknownEffect(
  Schema.Struct({
    request: SecretRequest,
    revision: Schema.NullOr(Schema.String),
    key: Schema.String,
    run: Schema.String,
  }),
);
const credentialEntry = scopeTool("Matter vault", {
  name: secretTool.name,
  readOnly: false,
  mode: "ask",
});
const secretCall = (bot: string, run: string, args: typeof SecretRequest.Type) => ({
  bot,
  run,
  args,
  entry: credentialEntry,
  binding: args.destination,
  outside: true,
});
const decodeInput = Schema.decodeUnknownEffect(input);
const decodeRequest = Schema.decodeUnknownEffect(SecretRequest, {
  onExcessProperty: "error",
});
const decodeCard = Schema.decodeUnknownEffect(MatterBotCardContent);
const result = (value: unknown, isError = false) =>
  new McpSchema.CallToolResult({
    isError,
    content: [{ type: "text", text: JSON.stringify(value) }],
  });
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const registerConnectorEffect = Effect.fn("BotConnector.registerEffect")(function* (
  discover: Effect.Success<typeof makeRegistry>,
) {
  const cards = yield* MatterBotCardService;
  const gate = yield* cards.gate;
  yield* cards.registerEffect("connector", (raw, card, bot, request) =>
    Effect.gen(function* () {
      const { id, binding, run, args, key, outside = true } = yield* decodeInput(raw);
      if (!bot.enabled || bot.archivedAt || bot.id !== card.botId || card.runId !== run)
        return yield* unavailable();
      const registry = yield* discover(bot);
      const original = registry.entries.find((e) => e.id === id);
      const entry =
        request.action === "save_draft"
          ? registry.entries.find(
              (e) => e.server === original?.server && e.name === "gmail_create_draft",
            )
          : original;
      if (!entry || !original || binding !== registry.binding(original))
        return yield* unavailable();
      if (card.kind === "email_draft") {
        const p = card.payload;
        if (p.to.length !== 1 || p.cc.length || p.bcc?.length || p.attachments?.length)
          return yield* unavailable();
        Object.assign(args, { to: p.to[0], subject: p.subject, text: p.text });
      } else if (card.kind === "event") {
        if (
          card.payload.calendar?.id !== args.calendarId ||
          card.payload.attendees.length ||
          card.payload.location ||
          card.payload.description
        )
          return yield* unavailable();
        Object.assign(args, {
          summary: card.title ?? "Event",
          start: card.payload.start,
          end: card.payload.end,
        });
      } else if (card.kind !== "confirm" || card.revision !== 1) return yield* unavailable();
      const checked = prepareArgs(entry.inputSchema, args);
      if (!checked) return yield* unavailable();
      const response = yield* gate.execute(
        { bot: bot.id, run, entry, binding, args: checked, outside },
        key,
        registry.execute(entry, checked),
        unavailable,
        { cardId: card.id, always: card.kind === "confirm" && !!request.alwaysAllow },
      );
      return encode(response).slice(0, 4000);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CardSendFailed({
            cause,
            message: isConnectorFailure(cause)
              ? cause.message
              : "The connection changed or this action was already attempted. Check before retrying.",
            uncertain: isConnectorFailure(cause) ? cause.uncertain : true,
          }),
      ),
    ),
  );
});

export const source = Effect.gen(function* () {
  const bots = yield* MatterBotService;
  const cards = yield* MatterBotCardService;
  const threads = yield* ThreadManagementService;
  const sessions = yield* McpProviderSessions;
  const discover = yield* makeRegistry;
  const gate = yield* cards.gate;
  const secrets = yield* makeSecrets;
  yield* cards.registerEffect("secret", (raw, card, bot, request) =>
    Effect.gen(function* () {
      if (!bot.enabled || bot.archivedAt || card.kind !== "confirm" || card.revision !== 1)
        return yield* unavailable();
      const { request: data, revision, key, run } = yield* decodeSecret(raw);
      if (data.action !== card.payload.secretAction || card.runId !== run)
        return yield* unavailable();
      const value = yield* gate.execute(
        secretCall(bot.id, run, data),
        key,
        secrets.apply(bot.id, data, request.secret, revision),
        unavailable,
        { cardId: card.id, always: false },
      );
      return String(value);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CardSendFailed({
            cause,
            message: "Could not update the credential.",
            uncertain: false,
          }),
      ),
    ),
  );
  yield* registerConnectorEffect(discover);
  const current = Effect.gen(function* () {
    const scope = Option.getOrUndefined(yield* Effect.serviceOption(McpInvocationContext));
    const thread = scope?.thread;
    if (!thread || scope.client || thread.subagent || thread.sessionProfile !== "bot")
      return yield* unavailable();
    const bot = yield* activeBot(bots);
    if (!bot) return yield* unavailable();
    return { bot, thread, registry: yield* discover(bot) };
  });
  return {
    owns: (name: string) => name.startsWith(prefix) || name === secretTool.name,
    list: current.pipe(
      Effect.map(({ registry }) =>
        [...registry.tools, secretTool].map((tool) => new McpSchema.Tool(tool)),
      ),
      Effect.orElseSucceed(() => []),
    ),
    call: Effect.fn("BotConnector.call")(
      function* (name: string, payload: Record<string, unknown>) {
        const { thread, bot, registry } = yield* current;
        const session = yield* sessions.read(thread.threadId);
        const shell = yield* threads.getThreadShell(thread.threadId);
        const run = shell?.activeRunId;
        if (
          !run ||
          !session?.botScoped ||
          session.providerSessionId !== thread.providerSessionId ||
          session.providerInstanceId !== thread.providerInstanceId
        )
          return yield* unavailable();
        const { runs } = yield* threads.getThreadRecords(thread.threadId, ["runs"], {
          runIds: [run],
        });
        const origin = runs.find((r) => r.id === run);
        if (!origin?.activeAttemptId) return yield* unavailable();
        const base = { bot, threadId: thread.threadId, expectedRunId: run };
        const epoch = yield* sessions.toolResultEpoch(thread.threadId);
        const respond = Effect.fnUntraced(function* (value: unknown) {
          const response = result(value);
          const output = compactT3McpToolOutput(name, response);
          if (output)
            yield* sessions.recordToolResult(thread.threadId, name, payload, output, {
              providerSessionId: thread.providerSessionId,
              epoch,
            });
          return response;
        });
        if (name === secretTool.name) {
          const data = yield* decodeRequest(payload);
          const key = gate.occurrence(thread.threadId, origin.activeAttemptId, run, name, data);
          const value = yield* gate.execute(secretCall(bot.id, run, data), key, unavailable(), () =>
            Effect.gen(function* () {
              const { config, revision } = yield* secrets.resolve(bot.id, data);
              const label =
                data.action === "remove"
                  ? "Remove connection"
                  : data.action === "save"
                    ? "Save credential"
                    : "Replace credential";
              return yield* cards.create({
                ...base,
                title: label,
                content: {
                  kind: "confirm",
                  payload: {
                    body:
                      data.action === "remove"
                        ? "Remove this API connection and its saved credential?"
                        : "Enter the credential here. Matter stores it on this host and keeps it out of chat.",
                    preview: [{ label: "Endpoint", value: config.url }],
                    secretAction: data.action,
                    tone: "danger",
                    confirmLabel: label,
                    cancelLabel: "Cancel",
                  },
                },
                effect: { type: "secret", input: { request: data, revision, key, run } },
              });
            }),
          );
          return yield* respond(value);
        }
        const resolved = registry.resolve(name, payload);
        if (!resolved) return yield* unavailable();
        if ("result" in resolved) return result(resolved.result);
        const { entry, args } = resolved;
        const binding = registry.binding(entry);
        const key = gate.occurrence(thread.threadId, origin.activeAttemptId, run, entry.id, args);
        const value = yield* gate.execute(
          { bot: bot.id, run, entry, binding, args, outside: outsideOrigin(origin) },
          key,
          registry.execute(entry, args),
          () =>
            Effect.gen(function* () {
              const effect = {
                type: "connector",
                input: { id: entry.id, binding, run, args, key, outside: outsideOrigin(origin) },
              };
              if (entry.server.startsWith("Google/") && entry.name === "gmail_send_email") {
                const content = yield* decodeCard({
                  kind: "email_draft",
                  payload: {
                    from: { kind: "gmail", email: entry.server.split("/")[2] },
                    to: [args.to],
                    cc: [],
                    subject: args.subject,
                    text: args.text,
                  },
                });
                return yield* cards.create({ ...base, effect, content, title: null });
              }
              if (entry.server.startsWith("Google/") && entry.name === "calendar_create_event") {
                const content = yield* decodeCard({
                  kind: "event",
                  payload: {
                    start: args.start,
                    end: args.end,
                    timeZone: "UTC",
                    attendees: [],
                    calendar: { id: args.calendarId, label: args.calendarId },
                  },
                });
                return yield* cards.create({
                  ...base,
                  effect,
                  content,
                  title: String(args.summary),
                });
              }
              const body = encode({ server: entry.server, tool: entry.name, arguments: args });
              if (body.length > 7900) return yield* unavailable();
              return yield* cards.create({
                ...base,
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
                effect,
              });
            }),
        );
        return yield* respond(value);
      },
      Effect.catch((cause) =>
        Effect.succeed(
          result(
            isConnectorFailure(cause)
              ? cause.message
              : "Connector unavailable, denied or already attempted. Verify before retrying.",
            true,
          ),
        ),
      ),
    ),
  };
});
