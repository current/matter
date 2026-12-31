// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/effect-try-without-catch, effecttsgo/unknown-in-effect-catch, effecttsgo/any-unknown-in-error-context -- Promise-based atomic file writes, ported with the store.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const UNSUPPORTED_DIRECTORY_SYNC_CODES = new Set(["EINVAL", "ENOTSUP", "EBADF"]);
// oxlint-disable-next-line t3code/no-global-process-runtime -- a promise helper outside Effect
const supportsPosixPermissions = () => process.platform !== "win32";

async function syncDirectoryEntry(directoryPath: string): Promise<void> {
  if (!supportsPosixPermissions()) return;
  const handle = await NodeFSP.open(
    directoryPath,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW,
  );
  try {
    await handle.sync().catch((cause) => {
      const code = (cause as NodeJS.ErrnoException).code;
      if (!code || !UNSUPPORTED_DIRECTORY_SYNC_CODES.has(code)) throw cause;
    });
  } finally {
    await handle.close();
  }
}

async function ensurePrivateDirectory(directoryPath: string): Promise<void> {
  const missingDirectories: Array<string> = [];
  let existingDirectory = NodePath.resolve(directoryPath);
  while (true) {
    try {
      const stat = await NodeFSP.lstat(existingDirectory);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error(`Atomic write parent is not a real directory: ${existingDirectory}`);
      }
      if (supportsPosixPermissions() && (stat.mode & 0o022) !== 0) {
        throw new Error(
          `Atomic write parent directory is group/other writable: ${existingDirectory}`,
        );
      }
      break;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
      missingDirectories.unshift(existingDirectory);
      const parent = NodePath.dirname(existingDirectory);
      if (parent === existingDirectory) throw cause;
      existingDirectory = parent;
    }
  }
  for (const missingDirectory of missingDirectories) {
    let created = false;
    try {
      await NodeFSP.mkdir(missingDirectory, { mode: PRIVATE_DIRECTORY_MODE });
      created = true;
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
    }
    const stat = await NodeFSP.lstat(missingDirectory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error(`Atomic write parent is not a real directory: ${missingDirectory}`);
    }
    if (created && supportsPosixPermissions()) {
      // This exact entry was atomically created by this call, so repairing the
      // umask-filtered mode cannot follow a pre-existing final symlink.
      await NodeFSP.chmod(missingDirectory, PRIVATE_DIRECTORY_MODE);
    } else if (supportsPosixPermissions() && (stat.mode & 0o022) !== 0) {
      throw new Error(`Atomic write parent directory is group/other writable: ${missingDirectory}`);
    }
    await syncDirectoryEntry(NodePath.dirname(missingDirectory));
  }
  const privateFlags = supportsPosixPermissions()
    ? NodeFS.constants.O_DIRECTORY | NodeFS.constants.O_NOFOLLOW
    : 0;
  const handle = await NodeFSP.open(directoryPath, NodeFS.constants.O_RDONLY | privateFlags);
  try {
    const stat = await handle.stat();
    if (!stat.isDirectory()) {
      throw new Error(`Atomic write parent path is not a directory: ${directoryPath}`);
    }
    if (supportsPosixPermissions() && (stat.mode & 0o022) !== 0) {
      throw new Error(`Atomic write parent directory is group/other writable: ${directoryPath}`);
    }
  } finally {
    await handle.close();
  }
}

function assertSameRegularFile(
  descriptorStat: NodeFS.Stats,
  pathStat: NodeFS.Stats,
  tempPath: string,
): void {
  if (!descriptorStat.isFile() || !pathStat.isFile() || pathStat.isSymbolicLink()) {
    throw new Error(`Atomic write temporary path is not a regular file: ${tempPath}`);
  }
  if (
    supportsPosixPermissions() &&
    (descriptorStat.dev !== pathStat.dev || descriptorStat.ino !== pathStat.ino)
  ) {
    throw new Error(`Atomic write temporary path identity changed: ${tempPath}`);
  }
}

/** Writes and fsyncs a fully verified temp file next to the final NodePath. */
async function writeDurableTempFile(
  directoryPath: string,
  tempPath: string,
  contents: string | Uint8Array,
  mode: number,
): Promise<void> {
  await ensurePrivateDirectory(directoryPath);

  const noFollowFlag = supportsPosixPermissions() ? NodeFS.constants.O_NOFOLLOW : 0;
  const handle = await NodeFSP.open(
    tempPath,
    NodeFS.constants.O_WRONLY | NodeFS.constants.O_CREAT | NodeFS.constants.O_EXCL | noFollowFlag,
    mode,
  );
  let descriptorStat: NodeFS.Stats | undefined;
  try {
    if (supportsPosixPermissions()) await handle.chmod(mode);
    await handle.writeFile(contents);
    await handle.sync();
    descriptorStat = await handle.stat();
  } finally {
    await handle.close();
  }

  if (!descriptorStat) {
    throw new Error(`Failed to inspect atomic write temporary file: ${tempPath}`);
  }
  const pathStat = await NodeFSP.lstat(tempPath);
  assertSameRegularFile(descriptorStat, pathStat, tempPath);
}

const withTempFile = <A>(
  filePath: string,
  run: (tempPath: string) => Promise<A>,
): Effect.Effect<A, unknown> =>
  Effect.sync(() => `${filePath}.${process.pid}.${NodeCrypto.randomUUID()}.tmp`).pipe(
    Effect.flatMap((tempPath) =>
      Effect.uninterruptible(
        Effect.tryPromise({
          try: () => run(tempPath),
          catch: (cause) => cause,
        }).pipe(
          Effect.ensuring(
            Effect.tryPromise(() => NodeFSP.rm(tempPath, { force: true })).pipe(
              Effect.ignore({ log: true }),
            ),
          ),
        ),
      ),
    ),
  );

export const writeFileStringAtomically = (input: {
  readonly filePath: string;
  readonly contents: string | Uint8Array;
  readonly mode?: number;
  /** Revalidate mutation authority after preparing the file, immediately before publication. */
  readonly beforeCommit?: () => Promise<void>;
}) => {
  const directoryPath = NodePath.dirname(input.filePath);
  const mode = input.mode ?? PRIVATE_FILE_MODE;

  return withTempFile(input.filePath, async (tempPath) => {
    await writeDurableTempFile(directoryPath, tempPath, input.contents, mode);
    await input.beforeCommit?.();
    await NodeFSP.rename(tempPath, input.filePath);
    await syncDirectoryEntry(directoryPath);
  });
};

/**
 * Only ever creates the file: the complete temp file is hard-linked into place, which fails
 * if the path exists. `false` means another writer won and the caller reads its contents;
 * a reader never sees a partial file.
 */
export const createFileStringExclusively = (input: {
  readonly filePath: string;
  readonly contents: string | Uint8Array;
  readonly mode?: number;
}) => {
  const directoryPath = NodePath.dirname(input.filePath);
  const mode = input.mode ?? PRIVATE_FILE_MODE;

  return withTempFile(input.filePath, async (tempPath) => {
    await writeDurableTempFile(directoryPath, tempPath, input.contents, mode);
    try {
      await NodeFSP.link(tempPath, input.filePath);
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw cause;
    }
    await syncDirectoryEntry(directoryPath);
    return true;
  });
};
