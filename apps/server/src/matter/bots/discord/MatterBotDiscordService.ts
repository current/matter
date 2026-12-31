// oxlint-disable effecttsgo/effect-fn-opportunity -- The heartbeat loop captures each socket connection.
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Socket from "effect/socket/Socket";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import {
  chunkMarkdown,
  makeChannelCore,
  makeChannelReplyFollower,
  isMatterBotChannelError,
  MatterBotChannelError,
  type ChannelConnectionHandlers,
  type ChannelConnectionPlan,
  type ChannelInbound,
  type ChannelPostTarget,
} from "../channels/channelCore.ts";
import * as Api from "./DiscordApi.ts";
import {
  discordInbound,
  parseDiscordGatewayFrame,
  type DiscordMessagePayload,
} from "./matterBotDiscordRouting.ts";

export { MatterBotChannelError as MatterBotDiscordError };

const TEXT_LIMIT = 2000;
// GUILDS | GUILD_MESSAGES | DIRECT_MESSAGES | MESSAGE_CONTENT. Message Content is privileged and
// must be switched on in Discord's developer portal for guild messages.
const INTENTS = (1 << 0) | (1 << 9) | (1 << 12) | (1 << 15);

interface GatewaySession {
  readonly token: string;
  readonly sessionId: string;
  readonly resumeUrl: string;
  readonly sequence: number | null;
}

const transport = (api: Api.DiscordApi["Service"]) => {
  const sessions = new Map<string, GatewaySession>();
  return {
    validateToken: (token: string) => api.getMe(token),
    sendText: Effect.fn("MatterBotDiscord.sendText")(function* (
      token: string,
      target: ChannelPostTarget,
      text: string,
    ) {
      const parts = chunkMarkdown(text, TEXT_LIMIT);
      let first: { id: string; conversationId: string } | null = null;
      for (const [index, part] of (parts.length ? parts : ["(empty)"]).entries()) {
        const sent = yield* api.createMessage(token, target.conversationId, {
          content: part,
          ...(index === 0 && target.replyToMessageId
            ? {
                message_reference: {
                  message_id: target.replyToMessageId,
                  channel_id: target.conversationId,
                  fail_if_not_exists: false,
                },
              }
            : {}),
        });
        first ??= { id: sent.id, conversationId: sent.channel_id };
      }
      return first!;
    }),
    start: Effect.fn("MatterBotDiscord.start")(function* (
      plan: ChannelConnectionPlan,
      handlers: ChannelConnectionHandlers,
    ) {
      const me = yield* api.getMe(plan.token);
      const gateway = yield* api.gatewayBot(plan.token);
      const savedSession = sessions.get(plan.botId);
      const resume = savedSession?.token === plan.token ? savedSession : undefined;
      const url = new URL(resume?.resumeUrl ?? gateway.url);
      url.searchParams.set("v", "10");
      url.searchParams.set("encoding", "json");
      return yield* connectDiscordGateway({
        api,
        url: url.toString(),
        token: plan.token,
        account: me,
        resume,
        inbound: (message) =>
          handlers.inbound(plan.botId, {
            ...message,
            eventId: `message:${message.messageId}`,
          }),
        connected: () => handlers.connected(plan.botId, me),
        session: (session) => Effect.sync(() => sessions.set(plan.botId, session)),
        invalidateSession: () => Effect.sync(() => sessions.delete(plan.botId)),
      }).pipe(
        Effect.mapError((error) => {
          if (isMatterBotChannelError(error)) return error;
          const intentMissing =
            typeof error === "object" &&
            error !== null &&
            "reason" in error &&
            typeof error.reason === "object" &&
            error.reason !== null &&
            "_tag" in error.reason &&
            error.reason._tag === "SocketCloseError" &&
            "code" in error.reason &&
            error.reason.code === 4014;
          return new MatterBotChannelError({
            reason: intentMissing ? "unauthorized" : "upstream",
            detail: intentMissing
              ? "Discord refused the gateway connection because Message Content Intent is unavailable. Turn it on under Bot → Privileged Gateway Intents in the developer portal; verified bots may need Discord approval first."
              : "The Discord gateway connection ended.",
          });
        }),
      );
    }),
  };
};

const connectDiscordGateway = Effect.fn("MatterBotDiscord.gateway")(function* (input: {
  api: Api.DiscordApi["Service"];
  url: string;
  token: string;
  account: Api.DiscordAccount;
  readonly resume: GatewaySession | undefined;
  inbound: (
    message: Omit<ChannelInbound, "eventId">,
  ) => Effect.Effect<boolean, MatterBotChannelError>;
  connected: () => Effect.Effect<void>;
  session: (session: GatewaySession) => Effect.Effect<void>;
  invalidateSession: () => Effect.Effect<void>;
}) {
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const socket = yield* Socket.makeWebSocket(input.url, { openTimeout: "20 seconds" });
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;
      const sequence = yield* Ref.make<number | null>(input.resume?.sequence ?? null);
      let currentSession = input.resume ?? null;
      const write = (value: unknown) => writer.write(JSON.stringify(value));
      const noteSession = (session: GatewaySession) => {
        currentSession = session;
        return input.session(session);
      };
      const heartbeat = Effect.gen(function* () {
        yield* write({ op: 1, d: yield* Ref.get(sequence) });
      });
      // oxlint-disable-next-line t3code/prefer-effect-fn -- Socket-scoped heartbeat loop.
      const heartbeatLoop = (milliseconds: number) =>
        Effect.gen(function* () {
          // Discord asks for jitter on the first heartbeat only.
          yield* Effect.sleep(Duration.millis(Math.floor(milliseconds * (yield* Random.next))));
          while (true) {
            yield* heartbeat;
            yield* Effect.sleep(Duration.millis(milliseconds));
          }
        }).pipe(Effect.forkScoped);
      const decoder = new TextDecoder();
      let heartbeatStarted = false;
      while (true)
        for (const frame of yield* reader.pull) {
          const parsed = parseDiscordGatewayFrame(
            typeof frame === "string" ? frame : decoder.decode(frame),
          );
          if (!parsed) continue;
          const messageCreate = parsed.op === 0 && parsed.t === "MESSAGE_CREATE";
          if (typeof parsed.s === "number") {
            yield* Ref.set(sequence, parsed.s);
            if (currentSession && !messageCreate) {
              const next = { ...currentSession, sequence: parsed.s };
              yield* noteSession(next);
            }
          }
          if (parsed.op === 10) {
            const interval = (parsed.d as { heartbeat_interval?: number } | undefined)
              ?.heartbeat_interval;
            if (input.resume) {
              yield* write({
                op: 6,
                d: {
                  token: input.token,
                  session_id: input.resume.sessionId,
                  seq: input.resume.sequence,
                },
              });
            } else {
              yield* Ref.set(sequence, null);
              yield* write({
                op: 2,
                d: {
                  token: input.token,
                  intents: INTENTS,
                  properties: { os: "unknown", browser: "matter", device: "matter" },
                },
              });
            }
            if (!heartbeatStarted && typeof interval === "number") {
              heartbeatStarted = true;
              yield* heartbeatLoop(interval);
            }
            continue;
          }
          if (parsed.op === 1) {
            yield* heartbeat;
            continue;
          }
          if (parsed.op === 7)
            return yield* new MatterBotChannelError({
              reason: "upstream",
              detail: "Discord asked the gateway client to reconnect.",
            });
          if (parsed.op === 9) {
            yield* input.invalidateSession();
            return yield* new MatterBotChannelError({
              reason: "unauthorized",
              detail: "Discord invalidated the gateway session.",
            });
          }
          if (parsed.op !== 0) continue;
          if (parsed.t === "READY") {
            const ready = parsed.d as
              | { session_id?: unknown; resume_gateway_url?: unknown }
              | undefined;
            if (typeof ready?.session_id === "string") {
              yield* noteSession({
                token: input.token,
                sessionId: ready.session_id,
                resumeUrl:
                  typeof ready.resume_gateway_url === "string"
                    ? ready.resume_gateway_url
                    : input.url,
                sequence: yield* Ref.get(sequence),
              });
            }
            yield* input.connected();
            continue;
          }
          if (parsed.t === "RESUMED") {
            yield* input.connected();
            continue;
          }
          if (parsed.t !== "MESSAGE_CREATE") continue;
          const inbound = discordInbound(parsed.d as DiscordMessagePayload, input.account.id);
          if (inbound) yield* input.inbound(inbound);
          // A resumable sequence advances only after deliberate handling or durable recording.
          // Otherwise the reconnect resumes earlier and Discord redelivers the message.
          if (typeof parsed.s === "number" && currentSession) {
            const next = { ...currentSession, sequence: parsed.s };
            yield* noteSession(next);
          }
        }
    }),
  ).pipe(Effect.provide(NodeSocket.layerWebSocketConstructor));
});

export const make = Effect.gen(function* () {
  const api = yield* Api.DiscordApi;
  return yield* makeChannelCore(
    {
      channel: "discord",
      addonId: "matter-discord",
      tokenFile: "matter-discord-secrets.json",
      label: "Discord",
      source: "discord",
      grant: "discord",
      postTool: "matter_bot_discord_post",
      tablePrefix: "matter_bot_discord",
      maxText: TEXT_LIMIT,
    },
    transport(api),
  );
});
export type MatterBotDiscord = Effect.Success<typeof make>;
export class MatterBotDiscordService extends Context.Service<
  MatterBotDiscordService,
  MatterBotDiscord
>()("t3/matter/bots/discord/MatterBotDiscordService") {}

/** The service, its per-bot gateway supervisors and its opt-in reply follower. */
export const layer = Layer.effect(
  MatterBotDiscordService,
  Effect.gen(function* () {
    const service = yield* make;
    // oxlint-disable-next-line t3code/no-unbounded-retry -- gateway supervisor for the server's life; the layer's scope ends it
    yield* service.watch.pipe(Effect.retry(Schedule.spaced("30 seconds")), Effect.forkScoped);
    yield* (yield* makeChannelReplyFollower("matter_bot_discord", service)).pipe(Effect.forkScoped);
    return service;
  }),
).pipe(Layer.provide(Api.layer));
