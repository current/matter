// oxlint-disable effecttsgo/node-builtin-import -- `cp` clones files where the disk can.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as GlobalFlag from "effect/cli/GlobalFlag";

import * as BootService from "../cloud/bootService.ts";
import { expandHomePath } from "../os-jank.ts";
import { holdServerOwnershipLock } from "../serverOwnership.ts";
import { projectLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as CliService from "./service.ts";

/** Written again by the next server, or true only of the one that wrote it. */
const LEFT_OUT = /^(logs|debug|server-owner.*|server-runtime\.json)$/;

export class BackupError extends Schema.TaggedError<BackupError>()("BackupError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const isBackupError = Schema.is(BackupError);

/** Copies the whole state folder. The caller holds its lock, so no file changes under the copy. */
async function copyStateDirectory(stateDir: string, destination: string): Promise<void> {
  const source = await NodeFSP.realpath(stateDir);
  const partial = `${destination}.partial`;
  await NodeFSP.mkdir(NodePath.dirname(destination), { recursive: true });
  const parent = await NodeFSP.realpath(NodePath.dirname(destination));
  if (`${parent}${NodePath.sep}`.startsWith(`${source}${NodePath.sep}`))
    throw new BackupError({ detail: "Choose a folder outside the data folder for the backup." });
  if (NodeFS.existsSync(destination))
    throw new BackupError({ detail: `${destination} already exists. Choose a new folder.` });
  await NodeFSP.mkdir(partial, { mode: 0o700 }).catch((cause: NodeJS.ErrnoException) => {
    throw cause.code === "EEXIST"
      ? new BackupError({ detail: `Remove ${partial}, left by a backup that was cut off.` })
      : cause;
  });
  try {
    await NodeFSP.cp(source, partial, {
      recursive: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
      mode: NodeFS.constants.COPYFILE_FICLONE,
      filter: async (path) => {
        if (path === source) return true;
        if (NodePath.dirname(path) === source && LEFT_OUT.test(NodePath.basename(path)))
          return false;
        const stat = await NodeFSP.lstat(path);
        return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
      },
    });
    await NodeFSP.rename(partial, destination);
  } catch (cause) {
    await NodeFSP.rm(partial, { recursive: true, force: true });
    throw cause;
  }
}

export const backupCommand = Command.make("backup", {
  ...projectLocationFlags,
  destination: Argument.String("folder").pipe(
    Argument.withDescription("A new folder for the copy, outside the data folder."),
  ),
}).pipe(
  Command.withDescription(
    "Copy chats, settings, bots and files into a new folder. Quit the desktop app first. Pauses and restarts the background service as needed.",
  ),
  Command.withHandler((flags) =>
    Effect.gen(function* () {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      const destination = NodePath.resolve(yield* expandHomePath(flags.destination));
      yield* Effect.gen(function* () {
        const service = yield* BootService.BootService;
        yield* service.withStopped(
          holdServerOwnershipLock(config.serverRuntimeStatePath).pipe(
            Effect.andThen(
              Effect.tryPromise({
                try: () => copyStateDirectory(config.stateDir, destination),
                catch: (cause) =>
                  isBackupError(cause)
                    ? cause
                    : new BackupError({ detail: `Could not write ${destination}.`, cause }),
              }).pipe(Effect.uninterruptible),
            ),
            Effect.scoped,
          ),
        );
      }).pipe(Effect.provide(Layer.mergeAll(CliService.layer(config))));
      yield* Console.log(
        `Saved to ${destination}. It holds your sign-ins and keys, so keep it private.\nTo restore it, quit Matter, move ${config.stateDir} aside and copy this folder there.`,
      );
    }),
  ),
);
