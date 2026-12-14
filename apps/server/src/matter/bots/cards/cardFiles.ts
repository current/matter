import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const SAFE_BOT = /^[A-Za-z0-9-]{1,80}$/;
const SHA = /^[a-f0-9]{64}$/;

export class CardFileError extends Schema.TaggedError<CardFileError>()("CardFileError", {
  message: Schema.String,
}) {}

/**
 * Bytes of files on email draft cards, content-addressed per bot under the state dir, so the file
 * the user saw on a card is the file that goes out.
 */
export const makeCardFiles = (
  stateDir: string,
  fs: FileSystem.FileSystem["Service"],
  path: Path.Path["Service"],
  digest: Digest.Digest["Service"],
) => {
  const root = path.join(stateDir, "matter-bot-card-files");
  const fail = (cause: unknown) => new CardFileError({ message: String(cause).slice(0, 300) });
  const fileOf = (botId: string, id: string) =>
    SAFE_BOT.test(botId) && SHA.test(id)
      ? Effect.succeed(path.join(root, botId, id))
      : Effect.fail(new CardFileError({ message: "Bad card file reference." }));
  return {
    put: Effect.fn("MatterBotCardFiles.put")(function* (botId: string, bytes: Uint8Array) {
      const id = yield* digest.digestHex(Digest.sha256, bytes).pipe(Effect.mapError(fail));
      const file = yield* fileOf(botId, id);
      if (yield* fs.exists(file).pipe(Effect.mapError(fail))) return id;
      yield* fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(Effect.mapError(fail));
      // Same id, same bytes: two writers of one file can share the temp name.
      const temp = `${file}.tmp`;
      yield* fs.writeFile(temp, bytes, { mode: 0o600 }).pipe(Effect.mapError(fail));
      yield* fs.rename(temp, file).pipe(Effect.mapError(fail));
      return id;
    }),
    /** The file's bytes, or null when this bot has no such file. */
    read: Effect.fn("MatterBotCardFiles.read")(function* (botId: string, id: string) {
      const file = yield* fileOf(botId, id);
      if (!(yield* fs.exists(file).pipe(Effect.mapError(fail)))) return null;
      return yield* fs.readFile(file).pipe(Effect.mapError(fail));
    }),
  };
};
export type CardFiles = ReturnType<typeof makeCardFiles>;
