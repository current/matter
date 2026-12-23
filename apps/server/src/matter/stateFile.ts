import * as NodeServices from "@effect/platform-node/NodeServices";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/** The version every Matter state file is written with. A format older builds can't read must raise it. */
const STATE_FILE_VERSION = 1;

export class StateFileError extends Schema.TaggedError<StateFileError>()("StateFileError", {
  file: Schema.String,
  reason: Schema.Literals(["read_failed", "newer_version", "write_failed"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    if (this.reason === "newer_version")
      return `${this.file} was saved by a newer version of Matter. Update Matter to use it.`;
    return `Could not ${this.reason === "read_failed" ? "read" : "save"} ${this.file}.`;
  }
}

export const isStateFileError = Schema.is(StateFileError);

type JsonObject = Readonly<Record<string, unknown>>;
const parseObject = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
);

/** Whether text this build can't decode says it was written by a newer one, as after a downgrade. */
export const isNewerStateFile = (text: string) =>
  Option.exists(
    parseObject(text),
    ({ version }) => typeof version === "number" && version > STATE_FILE_VERSION,
  );

export interface StateFile<A> {
  /**
   * The saved value, or `empty` when the file is missing or can't be decoded. Any other failure
   * fails, so a caller can't mistake a file it couldn't read for an empty one and save over it.
   */
  readonly read: Effect.Effect<A, StateFileError>;
  /** Replaces the file atomically, owner-only. A file that can't be decoded is moved aside first. */
  readonly write: (contents: string) => Effect.Effect<void, StateFileError>;
  /** Deletes the file; one that can't be decoded is moved aside instead. */
  readonly remove: Effect.Effect<void, StateFileError>;
}

/**
 * One owner-only JSON file in the state directory. Callers serialize a read and the write based on
 * it themselves. Logs name the file only: decode errors can quote the keys it holds.
 */
export const make = Effect.fnUntraced(function* <A>(options: {
  readonly filePath: string;
  readonly empty: A;
  /** Throws when the object isn't this file's. */
  readonly decode: (json: JsonObject) => A;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { filePath } = options;
  const file = path.basename(filePath);
  const fail = (reason: StateFileError["reason"]) => (cause: unknown) =>
    new StateFileError({ file, reason, cause });

  const load = Effect.gen(function* () {
    const text = yield* fs.readFileString(filePath).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)),
      Effect.mapError(fail("read_failed")),
    );
    if (text === null) return { value: options.empty, corrupt: false };
    const decoded = Option.flatMap(parseObject(text), Option.liftThrowable(options.decode));
    if (decoded._tag === "Some") return { value: decoded.value, corrupt: false };
    if (isNewerStateFile(text)) return yield* new StateFileError({ file, reason: "newer_version" });
    return { value: options.empty, corrupt: true };
  });

  // The atomic write keeps the mode of the file it replaces, so an open one is narrowed first.
  const prepare = Effect.gen(function* () {
    const { corrupt } = yield* load;
    yield* fs.chmod(filePath, 0o600).pipe(Effect.ignore);
    if (!corrupt) return;
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
    const aside = `${filePath}.corrupt-${stamp}`;
    yield* fs.rename(filePath, aside).pipe(Effect.mapError(fail("write_failed")));
    yield* Effect.logWarning(`${file} is unreadable; moved it to ${path.basename(aside)}.`);
  });

  return {
    read: load.pipe(Effect.map(({ value }) => value)),
    write: Effect.fn("StateFile.write")(function* (contents: string) {
      yield* prepare;
      yield* writeFileStringAtomically({ filePath, contents }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.mapError(fail("write_failed")),
      );
    }, Effect.uninterruptible),
    remove: prepare.pipe(
      Effect.andThen(
        fs.remove(filePath, { force: true }).pipe(Effect.mapError(fail("write_failed"))),
      ),
      Effect.uninterruptible,
    ),
  } satisfies StateFile<A>;
});

/** For services that otherwise work with Node's own file API. */
export const makeNode = <A>(options: Parameters<typeof make<A>>[0]) =>
  make(options).pipe(Effect.provide(NodeServices.layer));
