import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import type { ClaudeCloudError } from "../ClaudeCloudService.ts";

const Owed = Schema.Struct({
  sessionId: Schema.String,
  instanceId: ProviderInstanceId,
  /** The interrupt's own id, so sending it again does nothing new. */
  id: Schema.String,
  /** A deleted chat's session is archived as well. */
  archive: Schema.Boolean,
  /** The chat was unarchived, so its session comes back; there is nothing in it to stop. */
  unarchive: Schema.optionalKey(Schema.Boolean),
});
export type ClaudeCloudOwed = typeof Owed.Type;

const OwedJson = Schema.fromJsonString(Schema.Array(Owed));
const decode = Schema.decodeUnknownOption(OwedJson);
const encode = Schema.encodeSync(OwedJson);

const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;

/** What Claude couldn't be told about yet, kept on disk and sent once it answers. */
export const makeClaudeCloudOutbox = Effect.fn("ClaudeCloudOutbox.make")(function* (input: {
  readonly file: string;
  readonly send: (owed: ClaudeCloudOwed) => Effect.Effect<void, ClaudeCloudError>;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const scope = yield* Effect.scope;
  const owed = new Map(
    yield* fileSystem.readFileString(input.file).pipe(
      Effect.map((raw) =>
        Option.getOrElse(decode(raw), () => []).map((entry) => [entry.sessionId, entry] as const),
      ),
      Effect.orElseSucceed(() => []),
    ),
  );
  const lock = yield* Semaphore.make(1);
  const save = Effect.suspend(() =>
    writeFileStringAtomically({ filePath: input.file, contents: encode([...owed.values()]) }),
  ).pipe(
    Effect.provide(services),
    Effect.catchCause((cause) => Effect.logWarning("claude-cloud.owed-stops-not-saved", { cause })),
  );

  const settle = (sessionId: string) =>
    lock.withPermit(
      Effect.gen(function* () {
        const entry = owed.get(sessionId);
        if (entry === undefined) return;
        yield* input.send(entry).pipe(
          // A session that is gone has nothing left to stop.
          Effect.catchIf(
            (error) => error.code === "not_found",
            () => Effect.void,
          ),
          Effect.catchIf(
            (error) => error.refused === true,
            (error) =>
              Effect.logWarning("claude-cloud.owed-refused", { sessionId, detail: error.message }),
          ),
        );
        // Something else may have come to be owed while this was sent.
        if (owed.get(sessionId) === entry) owed.delete(sessionId);
        yield* save;
      }),
    );

  const keepAt = Effect.fn("ClaudeCloudOutbox.keepAt")(
    function* (sessionId: string) {
      for (let wait = FIRST_RETRY_MS; ; wait = Math.min(MAX_RETRY_MS, wait * 2)) {
        if (!owed.has(sessionId)) return;
        const settled = yield* settle(sessionId).pipe(Effect.result);
        if (settled._tag === "Success") return;
        yield* Effect.sleep(wait);
      }
    },
    Effect.forkIn(scope),
    Effect.asVoid,
  );

  yield* Effect.forEach([...owed.keys()], keepAt, { discard: true });

  return {
    settle,
    owesUnarchive: (sessionId: string) => owed.get(sessionId)?.unarchive === true,
    /** The chat changed its mind; waits for one being sent, so what comes next lands after it. */
    drop: (sessionId: string) =>
      lock.withPermit(Effect.suspend(() => (owed.delete(sessionId) ? save : Effect.void))),
    add: Effect.fnUntraced(function* (entry: ClaudeCloudOwed) {
      const known = owed.get(entry.sessionId);
      // An archived session has nothing to stop, so a stop never takes the unarchive's place.
      if (known?.unarchive === true && !entry.archive) return;
      owed.set(entry.sessionId, {
        ...entry,
        archive: entry.unarchive !== true && (entry.archive || known?.archive === true),
      });
      yield* save;
      yield* keepAt(entry.sessionId);
    }),
  } as const;
});
