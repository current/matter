// oxlint-disable effecttsgo/node-builtin-import -- Promise-based workspace writes for agent exports.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const isInside = (root: string, candidate: string) => {
  const relative = NodePath.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
};

/** A file name an export may take: one plain segment, no separators or dot names. */
export function exportFileNameProblem(name: string) {
  return name === "" || name === "." || name === ".." || /[/\\\0]/.test(name) || name.length > 200
    ? `fileName must be a plain file name (no folders), got "${name}".`
    : undefined;
}

/** A frame or layer title as a file name stem. */
export const exportFileStem = (label: string) =>
  label
    .normalize("NFKD")
    .replace(/[^\w\s.-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 80)
    .toLowerCase() || "export";

/** `name`, or `name-2.ext`, `name-3.ext`… when an earlier file in this export took it. */
export function uniqueFileNames(names: readonly string[]) {
  const taken = new Set<string>();
  return names.map((name) => {
    const extension = NodePath.extname(name);
    const stem = name.slice(0, name.length - extension.length);
    let candidate = name;
    for (let index = 2; taken.has(candidate.toLowerCase()); index++)
      candidate = `${stem}-${index}${extension}`;
    taken.add(candidate.toLowerCase());
    return candidate;
  });
}

/**
 * Writes export files into `directory` inside the workspace (created when missing). The
 * directory, its real path and every file must stay inside the workspace's real path; an
 * existing file is replaced only with `overwrite`, and never through a symlink. Every check runs
 * before the first write.
 */
export async function writeExportFiles(input: {
  workspaceRoot: string;
  directory: string;
  files: ReadonlyArray<{ name: string; bytes: Uint8Array }>;
  overwrite: boolean;
  /** Runs once every check passed, right before the first write. */
  beforeWrite?: () => Promise<void>;
}) {
  const root = await NodeFSP.realpath(input.workspaceRoot).catch(() => null);
  if (!root) throw new Error("This chat's workspace folder is missing.");
  const lexical = NodePath.resolve(input.workspaceRoot, input.directory);
  const aliased = NodePath.resolve(root, NodePath.relative(input.workspaceRoot, lexical));
  if (!isInside(NodePath.resolve(input.workspaceRoot), lexical) && !isInside(root, lexical))
    throw new Error(
      `directory must stay inside this chat's workspace (${input.workspaceRoot}); "${input.directory}" leaves it.`,
    );
  // The nearest existing folder decides where a new one lands, symlinks included.
  const wanted = isInside(root, lexical) ? lexical : aliased;
  let existing = wanted;
  while (!(await NodeFSP.stat(existing).catch(() => null))) existing = NodePath.dirname(existing);
  const realExisting = await NodeFSP.realpath(existing);
  if (!isInside(root, realExisting))
    throw new Error(`directory "${input.directory}" resolves outside this chat's workspace.`);
  const directory = NodePath.join(realExisting, NodePath.relative(existing, wanted));
  const targets = input.files.map((file) => ({
    ...file,
    path: NodePath.join(directory, file.name),
  }));
  const clashes: string[] = [];
  for (const target of targets) {
    const found = await NodeFSP.lstat(target.path).catch(() => null);
    if (!found) continue;
    if (!found.isFile())
      throw new Error(`${target.path} exists and is not a regular file; pick another name.`);
    if (!input.overwrite) clashes.push(NodePath.relative(root, target.path));
  }
  if (clashes.length > 0)
    throw new Error(
      `Not written: ${clashes.join(", ")} already exist${clashes.length === 1 ? "s" : ""}. Pass overwrite: true to replace, or another fileName or directory.`,
    );
  await input.beforeWrite?.();
  await NodeFSP.mkdir(directory, { recursive: true });
  if (!isInside(root, await NodeFSP.realpath(directory)))
    throw new Error(`directory "${input.directory}" resolves outside this chat's workspace.`);
  const written: Array<{ path: string; relativePath: string; bytes: number }> = [];
  for (const target of targets) {
    await NodeFSP.writeFile(target.path, target.bytes, { flag: input.overwrite ? "w" : "wx" });
    written.push({
      path: target.path,
      relativePath: NodePath.relative(root, target.path),
      bytes: target.bytes.byteLength,
    });
  }
  return written;
}
