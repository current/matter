// oxlint-disable effecttsgo/node-builtin-import -- Shared by stores built on Node's own file API.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

/** Flushes the rename itself; a filesystem without directory sync still has the flushed file. */
async function syncDirectory(directory: string) {
  // Windows can't open a directory.
  const handle = await NodeFSP.open(directory, "r").catch(() => null);
  await handle?.sync().catch(() => undefined);
  await handle?.close();
}

/** Replaces an owner-only file whole: after a power cut it holds the old bytes or the new ones. */
export async function writeFileDurably(file: string, contents: string | Uint8Array) {
  const directory = NodePath.dirname(file);
  const temp = NodePath.join(directory, `.write-${NodeCrypto.randomUUID()}`);
  try {
    await NodeFSP.writeFile(temp, contents, { flag: "wx", mode: 0o600, flush: true });
    await NodeFSP.rename(temp, file);
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
  await syncDirectory(directory);
}
