// oxlint-disable effecttsgo/node-builtin-import -- Chromium owns this on-disk profile.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const entry = (path: string) =>
  NodeFSP.lstat(path).catch((cause: NodeJS.ErrnoException) => {
    if (cause.code === "ENOENT") return null;
    throw cause;
  });

export async function botProfileDirectory(root: string, id: string) {
  const directory = NodePath.join(root, "bot-profiles", id);
  if (await entry(directory)) return directory;
  await NodeFSP.mkdir(NodePath.dirname(directory), { recursive: true, mode: 0o700 });
  // Legacy handles can change or be reused. The host operator binds the old profile to an immutable ID.
  const binding = NodePath.join(root, "legacy-bot-owners", id);
  if (!(await entry(binding))?.isFile()) return directory;
  const handle = (await NodeFSP.readFile(binding, "utf8")).trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(handle)) throw new Error("Invalid legacy bot profile handle.");
  const previous = NodePath.join(root, "profiles", "bot-" + handle);
  if (
    !(await entry(previous))?.isDirectory() ||
    (await entry(NodePath.join(previous, "SingletonLock")))
  )
    throw new Error("Verify the existing named browser profile is present and closed.");
  await NodeFSP.rename(previous, directory);
  return directory;
}
