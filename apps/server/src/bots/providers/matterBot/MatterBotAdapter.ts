import {
  NO_BOT_PROVIDER_CAPABILITIES,
  type BotIdentity,
  type BotActivityState,
} from "@t3tools/contracts/matterBots";
import { matterBotRoleKey, type MatterBotActivity } from "@t3tools/contracts/matterNativeBots";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";
import * as Equal from "effect/Equal";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Router from "../../../matter/bots/MatterBotEventRouter.ts";
import * as Rooms from "../../../matter/bots/MatterBotRooms.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Env from "../../../environment/ServerEnvironment.ts";
import { BotProviderError, type BotProviderAdapter } from "../../BotProviderAdapter.ts";

const states: Record<MatterBotActivity, BotActivityState> = {
  idle: "idle",
  working: "working",
  waiting: "suspended",
  "needs-you": "waiting_for_approval",
  failed: "error",
  offline: "offline",
};
export const make = Effect.fn("MatterBotAdapter.make")(function* () {
  const bots = yield* Service.MatterBotService;
  const env = yield* Env.ServerEnvironmentIdentity;
  const events = yield* EventSink.EventSinkV2;
  const follow = yield* Router.make;
  const followRooms = yield* Rooms.makeRoomFollower(yield* bots.rooms);
  return {
    providerId: "matter",
    addonId: "matter-bots",
    displayName: "Matter Bots",
    transport: "direct-api",
    experimental: false,
    officialAppUrl: null,
    start: Effect.fn("MatterBotAdapter.start")(function* (ctx) {
      yield* follow.pipe(Effect.forkScoped);
      yield* followRooms.pipe(Effect.forkScoped);
      const environmentId = yield* env.getEnvironmentId;
      const listBots = bots.roster().pipe(
        Effect.map((entries) =>
          entries.map(({ bot, lastLine }): BotIdentity => {
            const conversationUrl = bot.mainThreadId
              ? hostedThreadLink({ environmentId, threadId: bot.mainThreadId })
              : null;
            return {
              providerId: "matter",
              remoteBotId: bot.id,
              accountScopeId: environmentId,
              name: bot.name,
              avatar:
                bot.avatar.kind === "mascot"
                  ? { kind: "parametric", shape: String(bot.avatar.shape), color: bot.avatar.color }
                  : { kind: "icon", icon: "bot" },
              status: states[bot.activity],
              unreadCount: 0,
              defaultConversationId: bot.mainThreadId,
              officialAppUrl: conversationUrl,
              metadata: {
                avatar: bot.avatar,
                handle: bot.handle,
                // Never the prompt itself: a fingerprint tells clients an unedited preset.
                roleKey: matterBotRoleKey(bot.rolePrompt),
                ...(lastLine ? { lastMessagePreview: lastLine } : {}),
                activity: bot.activity,
                ...(bot.primary ? { primary: true } : {}),
                ...(bot.signInSite ? { signInSite: bot.signInSite } : {}),
                ...(bot.signInAt ? { signInAt: bot.signInAt } : {}),
                environmentId,
                conversationUrl,
                mainThreadId: bot.mainThreadId,
              },
            };
          }),
        ),
        // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients match on the reason
        Effect.mapError(() => new BotProviderError({ providerId: "matter", reason: "failed" })),
      );
      let previous: readonly BotIdentity[] | undefined;
      // One read and publish at a time, so a poll's older read never lands after a newer one.
      const refreshLock = yield* Semaphore.make(1);
      const refresh = Effect.gen(function* () {
        const roster = yield* listBots;
        if (!Equal.equals(previous, roster)) {
          yield* ctx.emit({ type: "bots-changed", providerId: "matter", bots: roster });
          previous = roster;
        }
        return roster;
      }).pipe(refreshLock.withPermit);
      // A request, proposed plan or computer sign-in raised or answered changes Needs you at
      // once, as in the chat, and a run in a bot's chats starting or ending changes Working, not
      // at the next poll (up to 30 s while nothing works).
      const runStatus = new Map<string, string>();
      // Holds one wake-up, so a burst of changes during a read queues at most one more read.
      const changed = yield* Queue.sliding<void>(1);
      yield* events.latestSequence().pipe(
        Effect.flatMap((afterSequence) =>
          Stream.mergeAll(
            [
              events.stream({ afterSequence, eventType: "runtime-request.updated" }),
              events.stream({ afterSequence, eventType: "plan.updated" }),
              events.stream({ afterSequence, eventType: "run.updated" }).pipe(
                Stream.filterEffect(({ event }) => {
                  if (event.type !== "run.updated") return Effect.succeed(false);
                  const { id, status } = event.payload;
                  if (runStatus.get(id) === status) return Effect.succeed(false);
                  return bots.botForThread(event.threadId).pipe(
                    Effect.map((bot) => {
                      if (bot === null) return false;
                      if (Threads.isTerminalRunStatus(status)) runStatus.delete(id);
                      else runStatus.set(id, status);
                      return true;
                    }),
                    Effect.orElseSucceed(() => false),
                  );
                }),
              ),
            ],
            { concurrency: "unbounded" },
          ).pipe(
            Stream.merge(bots.computerHoldChanges),
            Stream.runForEach(() => Queue.offer(changed, undefined)),
          ),
        ),
        Effect.ignore,
        Effect.forkScoped,
      );
      yield* Queue.take(changed).pipe(
        Effect.andThen(refresh.pipe(Effect.ignore)),
        Effect.forever,
        Effect.forkScoped,
      );
      return {
        capabilities: {
          ...NO_BOT_PROVIDER_CAPABILITIES,
          agentDiscovery: true,
          avatarMetadata: true,
          conversationDiscovery: true,
          sync: "poll",
          activityEvents: true,
          routines: true,
        },
        status: Effect.succeed({ kind: "connected" } as const),
        listBots,
        listConversations: ({ botId }) =>
          listBots.pipe(
            Effect.map((entries) =>
              entries.flatMap((b) =>
                (!botId || b.remoteBotId === botId) && b.defaultConversationId
                  ? [
                      {
                        conversationId: b.defaultConversationId,
                        providerId: b.providerId,
                        accountScopeId: environmentId,
                        botId: b.remoteBotId,
                        participantBotIds: [b.remoteBotId],
                        kind: "direct" as const,
                        title: b.name,
                        parentConversationId: null,
                        unreadCount: 0,
                        lastActivityAt: null,
                        activityState: b.status,
                        officialAppUrl: b.officialAppUrl,
                      },
                    ]
                  : [],
              ),
            ),
          ),
        getMessages: () =>
          Effect.fail(new BotProviderError({ providerId: "matter", reason: "unsupported" })),
        poll: refresh.pipe(
          Effect.map((roster) => ({ active: roster.some((b) => b.status === "working") })),
        ),
      };
    }),
  } satisfies BotProviderAdapter;
});
