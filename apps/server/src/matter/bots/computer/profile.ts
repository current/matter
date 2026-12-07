// @effect-diagnostics nodeBuiltinImport:off -- Chromium owns this on-disk profile.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const entry = (path: string) =>
  NodeFSP.lstat(path).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return null;
    throw cause;
  });

export async function botProfileDirectory(root: string, id: string, handle: string) {
  const directory = NodePath.join(root, "bot-profiles", id);
  if (await entry(directory)) return directory;
  await NodeFSP.mkdir(NodePath.dirname(directory), { recursive: true, mode: 0o700 });
  const previous = NodePath.join(root, "profiles", "bot-" + handle);
  const existing = await entry(previous);
  if (existing) {
    if (!existing.isDirectory() || (await entry(NodePath.join(previous, "SingletonLock")))) {
      throw new Error("Close the existing named browser profile before opening the bot computer.");
    }
    // Moving keeps cookies and other profile state together. The immutable ID survives handle changes.
    await NodeFSP.rename(previous, directory);
  }
  return directory;
}
