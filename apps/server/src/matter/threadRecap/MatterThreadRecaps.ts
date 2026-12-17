import {
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
  MatterThreadRecap,
  MatterThreadRecapErrorCode,
  type MatterThreadRecapResponse,
  type OrchestrationV2TurnItem,
  type ThreadId,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ClaudeCloudSessionsApi from "../../cloud/ClaudeCloudSessionsApi.ts";
import * as ServerConfig from "../../config.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as MatterPredictionRunner from "../composerPredictions/MatterPredictionRunner.ts";
import { buildRecapTranscript, recapMessages, recapTask, sanitizeRecap } from "./recapText.ts";

const RECAPS_FILENAME = "matter-thread-recaps.json";
const MAX_STORED_RECAPS = 200;
const ATTEMPT_TIMEOUT = Duration.seconds(60);

const StoredRecapsFile = Schema.Struct({
  version: Schema.Literal(1),
  recaps: Schema.Array(MatterThreadRecap),
});
type StoredRecapsFile = typeof StoredRecapsFile.Type;
const StoredRecapsJson = fromJsonStringPretty(StoredRecapsFile);
const decodeStoredRecaps = Schema.decodeUnknownOption(StoredRecapsJson);
const encodeStoredRecaps = Schema.encodeEffect(StoredRecapsJson);

export class MatterThreadRecapError extends Schema.TaggedError<MatterThreadRecapError>()(
  "MatterThreadRecapError",
  { reason: MatterThreadRecapErrorCode },
) {}

/** Which turn item a recap covers: a new item, or one still running finishing, outdates it. */
function recapItemKey(items: ReadonlyArray<OrchestrationV2TurnItem>): string | null {
  const last = items.at(-1);
  if (last === undefined) return null;
  return last.status === "completed" ? last.id : `${last.id}:${last.status}`;
}

/** Thread recaps: generated only on request, cached per thread and latest turn item. */
export class MatterThreadRecaps extends Context.Service<
  MatterThreadRecaps,
  {
    /** The cached recap, if any, and whether it still covers the thread's latest item. */
    readonly get: (
      threadId: ThreadId,
    ) => Effect.Effect<MatterThreadRecapResponse, MatterThreadRecapError>;
    /** The current recap, made now unless the cached one still covers the latest item. */
    readonly generate: (
      threadId: ThreadId,
    ) => Effect.Effect<MatterThreadRecapResponse, MatterThreadRecapError>;
  }
>()("t3/matter/threadRecap/MatterThreadRecaps") {}

const fail = (reason: MatterThreadRecapErrorCode) => new MatterThreadRecapError({ reason });

const make = Effect.gen(function* () {
  const serverConfig = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const runner = yield* MatterPredictionRunner.MatterPredictionRunner;
  const scope = yield* Effect.scope;
  // Cloud chats (`claude-cloud:<session>`) have no projection: their transcript comes from the
  // sessions API, where the server has the Claude Cloud add-on wired in.
  const cloudSessions = yield* Effect.serviceOption(ClaudeCloudSessionsApi.ClaudeCloudSessionsApi);
  const filePath = path.join(serverConfig.stateDir, RECAPS_FILENAME);
  const writeLock = yield* Semaphore.make(1);
  // Read lazily, so a server that never makes a recap never touches the file.
  let stored: Map<ThreadId, MatterThreadRecap> | null = null;
  const inflight = new Map<
    ThreadId,
    Deferred.Deferred<MatterThreadRecapResponse, MatterThreadRecapError>
  >();

  const load = Effect.gen(function* () {
    if (stored !== null) return stored;
    const raw = yield* fileSystem.readFileString(filePath).pipe(Effect.option);
    // A cache: an unreadable file only costs regenerating, so it starts empty.
    const decoded = Option.isSome(raw)
      ? Option.getOrUndefined(decodeStoredRecaps(raw.value))
      : undefined;
    stored = new Map((decoded?.recaps ?? []).map((recap) => [recap.threadId, recap]));
    return stored;
  });

  const save = Effect.fn("MatterThreadRecaps.save")(function* (recap: MatterThreadRecap) {
    yield* writeLock.withPermit(
      Effect.gen(function* () {
        const recaps = yield* load;
        recaps.delete(recap.threadId);
        recaps.set(recap.threadId, recap);
        for (const key of recaps.keys()) {
          if (recaps.size <= MAX_STORED_RECAPS) break;
          recaps.delete(key);
        }
        const encoded = yield* encodeStoredRecaps({ version: 1, recaps: [...recaps.values()] });
        yield* writeFileStringAtomically({ filePath, contents: `${encoded}\n` }).pipe(
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(Path.Path, path),
        );
      }),
    );
  });

  const readCloudThread = Effect.fn("MatterThreadRecaps.readCloudThread")(function* (
    sessionId: string,
  ) {
    if (Option.isNone(cloudSessions) || sessionId === "") return yield* fail("not_found");
    const transcript = yield* cloudSessions.value
      .getTranscript({ sessionId })
      .pipe(Effect.mapError(() => fail("failed")));
    const items = transcript.turnItems;
    return { instanceId: transcript.session.instanceId, items, itemKey: recapItemKey(items) };
  });

  const readThread = Effect.fn("MatterThreadRecaps.readThread")(function* (threadId: ThreadId) {
    if (threadId.startsWith(CLAUDE_CLOUD_THREAD_ID_PREFIX)) {
      return yield* readCloudThread(threadId.slice(CLAUDE_CLOUD_THREAD_ID_PREFIX.length));
    }
    const thread = yield* projectionStore
      .findThread(threadId)
      .pipe(Effect.mapError(() => fail("failed")));
    if (thread === null || thread.deletedAt !== null) return yield* fail("not_found");
    const items = yield* projectionStore
      .getTurnStartHistory(threadId)
      .pipe(Effect.mapError(() => fail("failed")));
    return { instanceId: thread.providerInstanceId, items, itemKey: recapItemKey(items) };
  });

  const get = Effect.fn("MatterThreadRecaps.get")(function* (threadId: ThreadId) {
    const { itemKey } = yield* readThread(threadId);
    const recap = (yield* load).get(threadId) ?? null;
    return { recap, current: recap !== null && recap.lastItemId === itemKey };
  });

  const make = Effect.fn("MatterThreadRecaps.make")(function* (threadId: ThreadId) {
    const { instanceId, items, itemKey } = yield* readThread(threadId);
    const cached = (yield* load).get(threadId);
    if (cached !== undefined && cached.lastItemId === itemKey) {
      return { recap: cached, current: true };
    }
    const transcript = buildRecapTranscript(recapMessages(items));
    if (transcript === null || itemKey === null) return yield* fail("nothing_to_recap");
    const routes = yield* runner.routes({ threadInstanceId: instanceId });
    if (routes.length === 0) return yield* fail("no_account");
    for (const route of routes) {
      const raw = yield* runner
        .run({ route, threadId, task: recapTask(transcript) })
        .pipe(Effect.timeoutOption(ATTEMPT_TIMEOUT), Effect.option);
      const content = Option.isSome(raw) ? sanitizeRecap(Option.getOrNull(raw.value)) : null;
      if (content === null) continue;
      const recap: MatterThreadRecap = {
        ...content,
        threadId,
        lastItemId: itemKey,
        generatedAt: DateTime.formatIso(yield* DateTime.now),
      };
      yield* save(recap).pipe(
        Effect.catchCause((cause) => Effect.logWarning("Could not save a thread recap", cause)),
      );
      return { recap, current: true };
    }
    return yield* fail("failed");
  });

  // One generation per thread at a time, in the service's scope: a client that closes the
  // dialog doesn't waste the call, and the next open finds the result cached.
  const generate = (threadId: ThreadId) =>
    Effect.suspend(() => {
      const running = inflight.get(threadId);
      if (running !== undefined) return Deferred.await(running);
      const result = Deferred.makeUnsafe<MatterThreadRecapResponse, MatterThreadRecapError>();
      inflight.set(threadId, result);
      return make(threadId).pipe(
        // Cleared before waiters resume, so a request right after this one starts afresh.
        Effect.onExit((exit) =>
          Effect.sync(() => inflight.delete(threadId)).pipe(
            Effect.andThen(Deferred.done(result, exit)),
          ),
        ),
        Effect.forkIn(scope),
        Effect.andThen(Deferred.await(result)),
      );
    });

  return MatterThreadRecaps.of({ get, generate });
});

export const layerService = Layer.effect(MatterThreadRecaps, make);

export const layer = layerService.pipe(Layer.provide(MatterPredictionRunner.layer));
