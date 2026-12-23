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

const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface StateFileEntries {
  /** The key holding the file's list, or its object of entries. */
  readonly key: string;
  /** Throws on an entry this build can't read. */
  readonly decode: (entry: unknown) => unknown;
}

type Unreadable = ReadonlyArray<unknown> | JsonObject | null;

/**
 * Leaves out the entries this build can't read, so one unknown value doesn't cost the rest.
 * `unreadable` goes back in the file with `keepUnreadableEntries` on every save.
 */
export function readableEntries(
  json: JsonObject,
  { key, decode }: StateFileEntries,
): { readonly json: JsonObject; readonly unreadable: Unreadable } {
  const readable = (entry: unknown) => Option.isSome(Option.liftThrowable(decode)(entry));
  const container = json[key];
  if (Array.isArray(container)) {
    const unreadable = container.filter((entry) => !readable(entry));
    if (unreadable.length === 0) return { json, unreadable: null };
    return { json: { ...json, [key]: container.filter(readable) }, unreadable };
  }
  if (!isRecord(container)) return { json, unreadable: null };
  const entries = Object.entries(container);
  const unreadable = entries.filter(([, entry]) => !readable(entry));
  if (unreadable.length === 0) return { json, unreadable: null };
  return {
    json: { ...json, [key]: Object.fromEntries(entries.filter(([, entry]) => readable(entry))) },
    unreadable: Object.fromEntries(unreadable),
  };
}

export function keepUnreadableEntries(contents: string, key: string, unreadable: Unreadable) {
  const json = unreadable === null ? null : Option.getOrNull(parseObject(contents));
  if (json === null) return contents;
  const container = json[key];
  const kept = Array.isArray(unreadable)
    ? [...(Array.isArray(container) ? container : []), ...unreadable]
    : // What this build saved under the same key is newer.
      { ...unreadable, ...(isRecord(container) ? container : {}) };
  return `${JSON.stringify({ ...json, [key]: kept }, null, 2)}\n`;
}

/** Whether a newer Matter wrote this text, as after a downgrade. Such a file is never touched. */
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
  /** Entries this build can't read are left out of the value and stay in the file. */
  readonly entries?: StateFileEntries;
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
    if (text === null) return { value: options.empty, corrupt: false, unreadable: null };
    if (isNewerStateFile(text)) return yield* new StateFileError({ file, reason: "newer_version" });
    const parsed = Option.map(parseObject(text), (json) =>
      options.entries ? readableEntries(json, options.entries) : { json, unreadable: null },
    );
    const decoded = Option.flatMap(parsed, ({ json, unreadable }) =>
      Option.map(Option.liftThrowable(options.decode)(json), (value) => ({ value, unreadable })),
    );
    if (Option.isNone(decoded)) return { value: options.empty, corrupt: true, unreadable: null };
    return { ...decoded.value, corrupt: false };
  });

  // The atomic write keeps the mode of the file it replaces, so an open one is narrowed first.
  const prepare = Effect.gen(function* () {
    const { corrupt, unreadable } = yield* load;
    yield* fs.chmod(filePath, 0o600).pipe(Effect.ignore);
    if (!corrupt) return unreadable;
    const stamp = DateTime.formatIso(yield* DateTime.now).replaceAll(":", "-");
    const aside = `${filePath}.corrupt-${stamp}`;
    yield* fs.rename(filePath, aside).pipe(Effect.mapError(fail("write_failed")));
    yield* Effect.logWarning(`${file} is unreadable; moved it to ${path.basename(aside)}.`);
    return null;
  });

  return {
    read: load.pipe(
      Effect.tap(({ unreadable }) =>
        unreadable === null
          ? Effect.void
          : Effect.logWarning(
              `${file} has ${Object.keys(unreadable).length} entries this version can't read; they stay in the file.`,
            ),
      ),
      Effect.map(({ value }) => value),
    ),
    write: Effect.fn("StateFile.write")(function* (contents: string) {
      const unreadable = yield* prepare;
      yield* writeFileStringAtomically({
        filePath,
        contents: options.entries
          ? keepUnreadableEntries(contents, options.entries.key, unreadable)
          : contents,
      }).pipe(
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
