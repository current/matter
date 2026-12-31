import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MatterBotReactionRequest,
  MatterRoomReactionRequest,
  type MatterBotReactions,
  type MatterRoomReactions,
} from "@t3tools/contracts/matterBotReactions";
import {
  MatterBotDiscussionCreateRequest,
  MatterBotRoomContextRequest,
  MatterBotRoomControlRequest,
  MatterBotRoomCreateRequest,
  MatterBotRoomGoalRequest,
  MatterBotRoomReadRequest,
  MatterBotRoomReceiptRequest,
  MatterBotRoomReplyRequest,
  MatterBotRoomSendRequest,
  MatterBotRoomUpdateRequest,
} from "@t3tools/contracts/matterBotRooms";
import {
  MatterBotPrimaryRequest,
  MatterBotTemplateApply,
} from "@t3tools/contracts/matterBotTemplates";
import {
  type MatterBotAssignments,
  type MatterBotFleetHealthResponse,
  MatterBotCreateRequest,
  MatterNewBotModelReview,
  MatterSetNewBotModel,
  MatterCreateWithDefault,
  MatterBotReminderRequest,
  MatterBotUpdateRequest,
  MatterBotRestoreRequest,
  MatterBotTopicCreateRequest,
  MatterBotApplyTopicModels,
  MatterBotMessageRequest,
  MatterBotMemoryWriteRequest,
  MatterBotScratchpadCreateRequest,
  MatterBotForgetRequest,
} from "@t3tools/contracts/matterNativeBots";
import { MatterRoutineRetryRequest } from "@t3tools/contracts/matterRoutineTriggers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../bots/matterHttp.ts";
import { RemoteDelegation } from "../../peer/RemoteDelegation.ts";
import { ServerEnvironmentIdentity } from "../../environment/ServerEnvironment.ts";
import * as Scheduled from "../../scheduledTasks/ScheduledTaskService.ts";
import * as Service from "./MatterBotService.ts";
import * as Store from "./MatterBotStore.ts";
import * as Templates from "./templates/matterBotTemplates.ts";

const isThreadId = Schema.is(ThreadId);
const body = <A, I>(schema: Schema.Codec<A, I>) => readJson(Schema.decodeUnknownEffect(schema));
const strictBody = <A, I>(schema: Schema.Codec<A, I>) =>
  readJson(Schema.decodeUnknownEffect(schema, { onExcessProperty: "error" }));
const errorBody = (e: Store.MatterBotError) => ({
  error: e.reason,
  ...(e.waitingOn ? { detail: e.waitingOn } : {}),
  ...(e.request ? { request: e.request } : {}),
});
const base = "/api/mattr/native-bots";
const roomsBase = "/api/mattr/native-bot-rooms";
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const environmentId = yield* (yield* ServerEnvironmentIdentity).getEnvironmentId;
    const bots = yield* Service.MatterBotService;
    const rooms = yield* bots.rooms;
    const store = yield* Store.MatterBotStore;
    const tasks = yield* Scheduled.ScheduledTaskService;
    const remoteDelegation = yield* RemoteDelegation;
    const templates = Templates.makeTemplates({ bots, store, tasks });
    const route = <R>(
      method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
      suffix: string,
      handler: (
        id: string,
        caller: { viewer: string; canOperate: boolean },
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Store.MatterBotError, R>,
    ) =>
      HttpRouter.add(
        method,
        suffix.startsWith("/rooms") ? `${roomsBase}${suffix.slice(6)}` : `${base}${suffix}`,
        Effect.gen(function* () {
          const session = yield* suffix === "/rooms/:id/replies" ||
          suffix === "/:id/topic-models" ||
          suffix.startsWith("/host/model-default") ||
          (method === "POST" &&
            (suffix === "/:id/reminders" ||
              suffix === "/:id/routines/retry" ||
              suffix === "/:id/reactions" ||
              suffix === "/rooms/:id/reactions")) ||
          suffix === "/rooms/:id/goals" ||
          suffix === "/rooms/:id/send-receipt"
            ? authenticate(AuthOrchestrationReadScope, AuthOrchestrationOperateScope)
            : authenticate(
                method === "GET" || suffix === "/rooms/:id/read"
                  ? AuthOrchestrationReadScope
                  : AuthOrchestrationOperateScope,
              );
          if (!(yield* bots.enabled)) return json({ error: "disabled" }, 404);
          const { id } = yield* HttpRouter.params;
          return yield* handler(id ?? "", {
            viewer: session.sessionId,
            canOperate: session.scopes.includes(AuthOrchestrationOperateScope),
          }).pipe(
            Effect.catchTags({
              MatterBotError: (e) =>
                Effect.succeed(
                  json(
                    errorBody(e),
                    {
                      disabled: 404,
                      not_found: 404,
                      conflict: 409,
                      replies_waiting: 409,
                      invalid_path: 400,
                      invalid_request: 400,
                      limit: 429,
                      forbidden: 403,
                      storage: 500,
                      thread: 409,
                      request_waiting: 409,
                      request_unknown: 409,
                      ...Store.SHARE_FAILURE_STATUS,
                    }[e.reason],
                  ),
                ),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    return Layer.mergeAll(
      route("GET", "", () =>
        Effect.gen(function* () {
          const archived = (yield* readQuery).get("archived") === "1";
          return json({ bots: yield* archived ? bots.retired() : bots.list() });
        }),
      ),
      route("GET", "/shared-memory", () =>
        Effect.gen(function* () {
          const path = (yield* readQuery).get("path");
          if (path !== null) return json(yield* store.readSharedMemory(path));
          return json({ files: yield* store.listSharedMemory() });
        }),
      ),
      route("PUT", "/shared-memory", () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotMemoryWriteRequest);
          return input ? json({ file: yield* store.writeSharedMemory(input) }) : INVALID_REQUEST;
        }),
      ),
      route("DELETE", "/shared-memory", () =>
        Effect.gen(function* () {
          const query = yield* readQuery;
          const path = query.get("path");
          if (!path) return INVALID_REQUEST;
          const rawRevision = query.get("expectedRevision");
          const expectedRevision =
            rawRevision !== null && /^\d+$/.test(rawRevision) ? Number(rawRevision) : undefined;
          if (rawRevision !== null && expectedRevision === undefined) return INVALID_REQUEST;
          const expectedSha256 = query.get("expectedSha256") ?? undefined;
          yield* store.removeSharedMemory(path, {
            ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            ...(expectedSha256 !== undefined ? { expectedSha256 } : {}),
          });
          return json({ ok: true });
        }),
      ),
      route("GET", "/host/status", () =>
        store
          .hostStatus()
          .pipe(
            Effect.map((status) =>
              json({ ...status, roomRouting: true, newBotModelSupported: true }),
            ),
          ),
      ),
      route("POST", "/host/model-default/review", () =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterNewBotModelReview);
          return input
            ? json(yield* (yield* bots.newBotModel).review(environmentId, input))
            : INVALID_REQUEST;
        }),
      ),
      route("PUT", "/host/model-default", () =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterSetNewBotModel);
          return input
            ? json(yield* (yield* bots.newBotModel).set(environmentId, input))
            : INVALID_REQUEST;
        }),
      ),
      route("POST", "/host/model-default/create", () =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterCreateWithDefault);
          return input
            ? json(yield* (yield* bots.newBotModel).createWithDefault(environmentId, input), 201)
            : INVALID_REQUEST;
        }),
      ),
      route("PUT", "/host/primary", () =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterBotPrimaryRequest);
          return input
            ? json({ primaryBotId: yield* bots.setPrimary(input.botId) })
            : INVALID_REQUEST;
        }),
      ),
      route("GET", "/:id/template", (id) =>
        templates.exportTemplate(id).pipe(Effect.map((result) => json(result))),
      ),
      route("POST", "/:id/template", (id) =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterBotTemplateApply);
          return input ? json(yield* templates.applyTemplate(id, input)) : INVALID_REQUEST;
        }),
      ),
      route("GET", "/health", (_, { canOperate }) =>
        Effect.gen(function* () {
          const health = yield* bots.fleetHealth();
          if (!canOperate) return json({ health });
          const retired = (yield* bots.retired()).flatMap(({ id, name, handle, archivedAt }) =>
            archivedAt ? [{ id, name, handle, archivedAt }] : [],
          );
          return json({
            health,
            restore: { environmentId, bots: retired },
          } satisfies MatterBotFleetHealthResponse);
        }),
      ),
      route("POST", "", () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotCreateRequest);
          return input ? json({ bot: yield* bots.create(input) }, 201) : INVALID_REQUEST;
        }),
      ),
      route("GET", "/:id", (id) =>
        Effect.gen(function* () {
          return json({ bot: yield* bots.withActivity(yield* bots.get(id)) });
        }),
      ),
      route("PATCH", "/:id", (id) =>
        Effect.gen(function* () {
          const patch = yield* body(MatterBotUpdateRequest);
          return patch ? json({ bot: yield* bots.update(id, patch) }) : INVALID_REQUEST;
        }),
      ),
      route("DELETE", "/:id", (id) => bots.archive(id).pipe(Effect.as(json({ ok: true })))),
      route("POST", "/:id/chat", (id) =>
        bots.prepareChat(id).pipe(Effect.map((threadId) => json({ environmentId, threadId }))),
      ),
      route("GET", "/:id/reactions", (botId, caller) =>
        Effect.gen(function* () {
          const ids = (yield* readQuery).getAll("threadId");
          const threadId = ids[0];
          if (ids.length !== 1 || !isThreadId(threadId)) return INVALID_REQUEST;
          return json({
            environmentId,
            ...(yield* bots.reactions(botId, threadId, caller)),
          } satisfies MatterBotReactions);
        }),
      ),
      route("POST", "/:id/reactions", (botId, caller) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotReactionRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          return json({
            environmentId,
            ...(yield* bots.reactions(botId, input.threadId, caller, input)),
          } satisfies MatterBotReactions);
        }),
      ),
      route("GET", "/:id/assignments", (botId) =>
        Effect.gen(function* () {
          const ids = (yield* readQuery).getAll("threadId");
          const threadId = ids[0];
          if (ids.length !== 1 || !isThreadId(threadId)) return INVALID_REQUEST;
          const assignments = yield* (yield* bots.assignments).list({
            environmentId,
            botId,
            threadId,
          });
          return json({
            environmentId,
            botId,
            threadId,
            assignments,
          } satisfies MatterBotAssignments);
        }),
      ),
      route("GET", "/:id/topic-models", (id, { viewer }) =>
        bots.topicModels(environmentId, viewer, id).pipe(Effect.map((result) => json(result))),
      ),
      route("POST", "/:id/topic-models", (id, { viewer }) =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterBotApplyTopicModels);
          if (!input) return INVALID_REQUEST;
          return json(yield* bots.applyTopicModels(environmentId, viewer, id, input));
        }),
      ),
      route("GET", "/:id/topics", (id) =>
        bots.topics(id).pipe(Effect.map((result) => json({ environmentId, ...result }))),
      ),
      route("POST", "/:id/topics", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotTopicCreateRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          return json({ environmentId, threadId: yield* bots.createTopic(id, input) });
        }),
      ),
      route("POST", "/:id/restore", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotRestoreRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          yield* bots.restore(id, input.expectedArchivedAt);
          return json({ ok: true });
        }),
      ),
      route("POST", "/:id/message", (id) =>
        Effect.gen(function* () {
          const input = yield* body(
            Schema.Struct({
              ...MatterBotMessageRequest.fields,
              expectedBotId: Schema.optionalKey(Schema.NonEmptyString),
              expectedThreadId: Schema.optionalKey(Schema.NonEmptyString),
            }),
          );
          if (
            input?.expectedBotId &&
            (input.source !== "voice" || !input.clientNonce || input.expectedBotId !== id)
          )
            return INVALID_REQUEST;
          return input
            ? json(
                yield* bots.message(
                  id,
                  input.text,
                  "user",
                  input.clientNonce,
                  input.source === "voice"
                    ? {
                        linkedRequests: remoteDelegation.requestsWaiting,
                        ...(input.expectedBotId ? { expectedBotId: input.expectedBotId } : {}),
                        ...(input.expectedThreadId
                          ? { expectedThreadId: input.expectedThreadId }
                          : {}),
                      }
                    : undefined,
                  // Talk is Main's alone.
                  input.source === "voice" ? undefined : input.topicId,
                ),
              )
            : INVALID_REQUEST;
        }),
      ),
      // What a spoken message would be refused for now, so Talk shows a wait only this host sees.
      // `after`: a version this route returned. The answer then waits (up to 25 s) for a change.
      route("GET", "/:id/voice-wait", (id) =>
        Effect.gen(function* () {
          const after = (yield* readQuery).get("after");
          const refusal =
            after === null
              ? yield* bots.voiceWaiting(id, remoteDelegation.requestsWaiting)
              : yield* bots.voiceWaitingAfter(id, remoteDelegation, after);
          return json({
            waiting: refusal ? errorBody(refusal) : null,
            version: Service.voiceWaitVersion(refusal),
          });
        }),
      ),
      route("GET", "/:id/recall", (id) =>
        Effect.gen(function* () {
          const query = (yield* readQuery).get("q");
          if (!query?.trim() || query.length > 2000) return INVALID_REQUEST;
          return json({
            hits: yield* bots.searchMemory(yield* bots.get(id), query, environmentId),
          });
        }),
      ),
      route("POST", "/:id/recall/forget", (id) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotForgetRequest);
          if (!input) return INVALID_REQUEST;
          yield* bots.forgetMemory(yield* bots.get(id), input);
          return json({ ok: true });
        }),
      ),
      route("GET", "/:id/memory", (id) =>
        Effect.gen(function* () {
          const query = yield* readQuery;
          const scope = query.get("scope") ?? "personal";
          if (scope !== "personal" && scope !== "shared") return INVALID_REQUEST;
          const path = query.get("path");
          if (scope === "shared") {
            yield* bots.get(id);
            if (path !== null) return json(yield* store.readSharedMemory(path));
            return json({ files: yield* store.listSharedMemory() });
          }
          if (path !== null) return json(yield* store.readMemory(id, path));
          const paths = yield* store.listMemory(id);
          return json({
            files: yield* Effect.forEach(paths, (p) =>
              store.readMemory(id, p).pipe(Effect.map((result) => result.file)),
            ),
          });
        }),
      ),
      route("PUT", "/:id/memory", (id) =>
        Effect.gen(function* () {
          const query = yield* readQuery;
          const scopeParam = query.get("scope");
          if (scopeParam !== null && scopeParam !== "personal" && scopeParam !== "shared")
            return INVALID_REQUEST;
          const input = yield* body(MatterBotMemoryWriteRequest);
          if (!input) return INVALID_REQUEST;
          const effectiveScope = input.scope ?? scopeParam ?? "personal";
          return json({
            file: yield* store.writeMemory(id, { ...input, scope: effectiveScope }),
          });
        }),
      ),
      route("GET", "/:id/scratchpad", (id) =>
        Effect.gen(function* () {
          const status = (yield* readQuery).get("status");
          if (
            status !== null &&
            status !== "open" &&
            status !== "waiting" &&
            status !== "done" &&
            status !== "parked"
          )
            return INVALID_REQUEST;
          yield* bots.get(id);
          return json({
            items: yield* (yield* bots.scratchpad).list(id, status ?? undefined),
          });
        }),
      ),
      route("POST", "/:id/scratchpad", (id) =>
        Effect.gen(function* () {
          const input = yield* strictBody(MatterBotScratchpadCreateRequest);
          if (!input) return INVALID_REQUEST;
          yield* bots.get(id);
          return json({ item: yield* (yield* bots.scratchpad).add(id, input) }, 201);
        }),
      ),
      route("GET", "/rooms", (_, { viewer }) =>
        Effect.gen(function* () {
          const archived = (yield* readQuery).get("archived") === "1";
          return json({ rooms: yield* archived ? rooms.listArchived() : rooms.list(viewer) });
        }),
      ),
      route("POST", "/rooms", () =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotRoomCreateRequest);
          return input ? json({ room: yield* rooms.create(input) }, 201) : INVALID_REQUEST;
        }),
      ),
      route("POST", "/rooms/:id/discussions", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotDiscussionCreateRequest, {
              onExcessProperty: "error",
            }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          return json({ environmentId, room: yield* rooms.createDiscussion(id, input) }, 201);
        }),
      ),
      route("GET", "/rooms/:id", (id, { viewer }) =>
        Effect.gen(function* () {
          const after = Number((yield* readQuery).get("after") ?? 0);
          return json(
            yield* rooms.detail(id, Number.isSafeInteger(after) && after > 0 ? after : 0, viewer),
          );
        }),
      ),
      route("POST", "/rooms/:id/reactions", (roomId, { viewer }) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterRoomReactionRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId || input.roomId !== roomId)
            return json({ error: "conflict" }, 409);
          return json({
            environmentId,
            roomId,
            reactions: yield* rooms.react(roomId, viewer, input),
          } satisfies MatterRoomReactions);
        }),
      ),
      route("POST", "/rooms/:id/read", (id, { viewer }) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotRoomReadRequest);
          return input
            ? json({ room: yield* rooms.markRead(id, viewer, input.throughSeq) })
            : INVALID_REQUEST;
        }),
      ),
      route("PATCH", "/rooms/:id", (id) =>
        Effect.gen(function* () {
          const patch = yield* body(MatterBotRoomUpdateRequest);
          return patch ? json({ room: yield* rooms.update(id, patch) }) : INVALID_REQUEST;
        }),
      ),
      route("DELETE", "/rooms/:id", (id) =>
        Effect.gen(function* () {
          // Without `force` a room with replies still owed answers 409, so the client asks first.
          yield* rooms.archive(id, (yield* readQuery).get("force") === "1");
          return json({ ok: true });
        }),
      ),
      route("POST", "/rooms/:id/messages", (id) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotRoomSendRequest);
          return input
            ? json({
                message: yield* rooms.send(
                  id,
                  input.text,
                  input.clientNonce,
                  input.recipientIds,
                  input.heldIds,
                  { retryRevision: input.retryRevision },
                ),
              })
            : INVALID_REQUEST;
        }),
      ),
      route("POST", "/rooms/:id/context", (id) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotRoomContextRequest);
          return input
            ? json({ message: yield* rooms.sendWithContext(id, input) })
            : INVALID_REQUEST;
        }),
      ),
      route("POST", "/rooms/:id/controls", (id) =>
        Effect.gen(function* () {
          const input = yield* body(MatterBotRoomControlRequest);
          return input ? json({ room: yield* rooms.control(id, input) }) : INVALID_REQUEST;
        }),
      ),
      route("POST", "/rooms/:id/goals", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotRoomGoalRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          return json({ environmentId, message: yield* rooms.startGoal(id, input) }, 201);
        }),
      ),
      route("POST", "/rooms/:id/replies", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotRoomReplyRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          const room = yield* rooms[input.action](id, input.expectedRevision);
          return json({ environmentId, room });
        }),
      ),
      route("POST", "/rooms/:id/send-receipt", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotRoomReceiptRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          if (input.environmentId !== environmentId) return json({ error: "conflict" }, 409);
          const messageId = yield* rooms.sendReceipt(id, input.clientNonce);
          return json({ environmentId, roomId: id, messageId });
        }),
      ),
      route("POST", "/rooms/:id/continue", (id) =>
        rooms.continue(id).pipe(Effect.map((room) => json({ room }))),
      ),
      route("POST", "/rooms/:id/restore", (id) =>
        rooms.unarchive(id).pipe(Effect.map((room) => json({ room }))),
      ),
      route("POST", "/rooms/:id/stop", (id) =>
        rooms.stop(id).pipe(Effect.map((room) => json({ room }))),
      ),
      route("GET", "/:id/reminders", (id) =>
        bots.reminders.pipe(
          Effect.flatMap((service) => service.request(environmentId, id)),
          Effect.map((result) => json(result)),
        ),
      ),
      route("POST", "/:id/reminders", (id) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterBotReminderRequest, { onExcessProperty: "error" }),
          );
          if (!input) return INVALID_REQUEST;
          return json(yield* (yield* bots.reminders).request(environmentId, id, input));
        }),
      ),
      route("POST", "/:id/routines/retry", (id, { viewer }) =>
        Effect.gen(function* () {
          const input = yield* readJson(
            Schema.decodeUnknownEffect(MatterRoutineRetryRequest, { onExcessProperty: "error" }),
          );
          if (
            !input ||
            input.environmentId !== environmentId ||
            input.botId !== id ||
            !tasks.retryWatchReply
          )
            return INVALID_REQUEST;
          yield* bots.get(id);
          const result = yield* tasks
            .retryWatchReply(input, viewer)
            .pipe(
              Effect.mapError((cause) => new Store.MatterBotError({ reason: "storage", cause })),
            );
          return json(result);
        }),
      ),
      route("GET", "/:id/routines", (id) =>
        Effect.gen(function* () {
          yield* bots.get(id);
          const result = yield* tasks
            .list()
            .pipe(
              Effect.mapError((cause) => new Store.MatterBotError({ reason: "storage", cause })),
            );
          return json({
            tasks: result.tasks
              .filter((t) => t.botId === id)
              .map(({ webhook: _endpoint, ...routine }) => routine),
          });
        }),
      ),
    );
  }),
).pipe(Layer.provide(Store.layer));
