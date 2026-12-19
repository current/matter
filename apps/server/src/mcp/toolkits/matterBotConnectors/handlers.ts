import { McpProviderSessions } from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";

import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { McpSchema } from "effect/ai";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import { MatterBotCardService } from "../../../matter/bots/cards/MatterBotCardService.ts";
import { CardSendFailed } from "../../../matter/bots/cards/cardActions.ts";
import { makeRegistry, unavailable } from "../../../matter/bots/connectors/connectorRegistry.ts";
import { prefix } from "../../../matter/bots/connectors/lazyToolCatalog.ts";
import { makeGate, decision } from "../../../matter/bots/connectors/botToolGate.ts";
import { ThreadManagementService } from "../../../orchestration-v2/ThreadManagementService.ts";
import { McpInvocationContext } from "../../McpInvocationContext.ts";
import { activeBot } from "../matterBots/handlers.ts";

const input = Schema.Struct({
  id: Schema.String,
  binding: Schema.String,
  run: Schema.String,
  args: Schema.Record(Schema.String, Schema.Unknown),
});
const result = (value: unknown, isError = false) =>
  new McpSchema.CallToolResult({
    isError,
    content: [{ type: "text", text: JSON.stringify(value) }],
  });
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
export const source = Effect.gen(function* () {
  const bots = yield* MatterBotService;
  const cards = yield* MatterBotCardService;
  const threads = yield* ThreadManagementService;
  const sessions = yield* McpProviderSessions;
  const discover = yield* makeRegistry;
  const gate = yield* makeGate.pipe(Effect.orDie);
  yield* cards.registerEffect("connector", (raw, card, bot) =>
    Effect.gen(function* () {
      const { id, binding, run, args } = yield* Schema.decodeUnknownEffect(input)(raw);
      if (!bot.enabled || bot.archivedAt || bot.id !== card.botId || card.revision !== 1)
        return yield* unavailable();
      const registry = yield* discover(bot);
      const entry = registry.entries.find((e) => e.id === id);
      if (!entry || binding !== registry.binding(entry) || !(yield* gate.claim(run, id, args)))
        return yield* unavailable();
      const response = yield* registry.execute(entry, args);
      return encode(response).slice(0, 4000);
    }).pipe(
      Effect.mapError(
        (cause) =>
          new CardSendFailed({
            cause,
            message: "Connector action unavailable or already attempted. Check before retrying.",
            uncertain: true,
          }),
      ),
    ),
  );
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
    owns: (name: string) => name.startsWith(prefix),
    list: current.pipe(
      Effect.map(({ registry }) => registry.tools.map((tool) => new McpSchema.Tool(tool))),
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
        const resolved = registry.resolve(name, payload);
        if (!resolved) return yield* unavailable();
        if ("result" in resolved) return result(resolved.result);
        const { entry, args } = resolved;
        const action = decision(entry, yield* gate.tainted(run));
        if (action === "deny") return yield* unavailable();
        if (action === "ask") {
          const body = encode({ server: entry.server, tool: entry.name, arguments: args });
          if (body.length > 7900) return yield* unavailable();
          const card = yield* cards.create({
            bot,
            threadId: thread.threadId,
            title: "Approve connector action",
            content: {
              kind: "confirm",
              payload: {
                body: "~~~json\n" + body + "\n~~~",
                tone: "danger",
                confirmLabel: "Allow once",
                cancelLabel: "Deny",
              },
            },
            effect: {
              type: "connector",
              input: { id: entry.id, binding: registry.binding(entry), run, args },
            },
          });
          return result({ status: "awaiting_approval", cardId: card.id });
        }
        if (action === "write" && !(yield* gate.claim(run, entry.id, args)))
          return yield* unavailable();
        yield* gate.taint(run);
        return result(yield* registry.execute(entry, args));
      },
      Effect.orElseSucceed(() =>
        result("Connector unavailable, denied or already attempted. Verify before retrying.", true),
      ),
    ),
  };
});
