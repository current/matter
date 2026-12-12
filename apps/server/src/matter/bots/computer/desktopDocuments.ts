// @effect-diagnostics nodeBuiltinImport:off -- O_NOFOLLOW, lstat and exclusive links constrain transfers to ordinary files in the bot's directory.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopFilename,
  type MatterDesktopDocuments,
  type MatterDesktopFile,
  type MatterDesktopTransfer,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { MatterBotError } from "../MatterBotStore.ts";

const valid = Schema.is(MatterDesktopFilename);
const MAX_ENTRIES = 512;
const MAX_UPLOAD_FOLDER_BYTES = 128 * 1024 * 1024;

function checkName(name: string) {
  if (!valid(name) || Buffer.byteLength(name) > 240)
    throw new MatterBotError({ reason: "invalid_path" });
}

export async function desktopDocumentsDirectory(stateDir: string, bot: string, staging = false) {
  if (!/^[a-z0-9][a-z0-9-]{0,127}$/i.test(bot))
    throw new MatterBotError({ reason: "invalid_path" });
  let dir = stateDir;
  let created = false;
  for (const part of ["matter-bot-desktops", bot, "Documents"]) {
    dir = NodePath.join(dir, part);
    try {
      await NodeFSP.mkdir(dir, { mode: 0o700 });
      created = true;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      created = false;
    }
    if (!(await NodeFSP.lstat(dir)).isDirectory())
      throw new MatterBotError({ reason: "invalid_path" });
  }
  // A desktop can have files even when its bot never ran. Only a directory created by
  // a move allows grantless readback, until it is opened normally or mounted for apps.
  const marker = NodePath.join(NodePath.dirname(dir), ".document-move");
  if (!staging) {
    await NodeFSP.rm(marker, { force: true });
  } else if (created) {
    await NodeFSP.writeFile(marker, "", { flag: "wx", mode: 0o600 });
  } else {
    const stat = await NodeFSP.lstat(marker).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== 0)
      throw new MatterBotError({ reason: "forbidden" });
  }
  return dir;
}

export async function listDesktopDocuments(dir: string): Promise<MatterDesktopDocuments> {
  const files: MatterDesktopFile[] = [];
  let scanned = 0;
  const contents = await NodeFSP.opendir(dir);
  for await (const entry of contents) {
    if (++scanned > MAX_ENTRIES) break;
    if (!entry.isFile() || !valid(entry.name) || Buffer.byteLength(entry.name) > 240) continue;
    const stat = await NodeFSP.lstat(NodePath.join(dir, entry.name)).catch(
      (err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return null;
        throw err;
      },
    );
    if (stat?.isFile() && stat.nlink === 1)
      files.push({ name: entry.name, bytes: stat.size, updatedAt: stat.mtime.toISOString() });
  }
  files.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name));
  return { files, truncated: scanned > MAX_ENTRIES };
}

export async function stageDesktopDocument(dir: string, { name, data }: MatterDesktopTransfer) {
  checkName(name);
  if (data.length > 4 * Math.ceil(MATTER_DESKTOP_FILE_BYTES / 3))
    throw new MatterBotError({ reason: "limit" });
  const bytes = Buffer.from(data, "base64");
  if (bytes.toString("base64") !== data) throw new MatterBotError({ reason: "invalid_request" });
  const { files, truncated } = await listDesktopDocuments(dir);
  if (
    truncated ||
    files.length >= MAX_ENTRIES ||
    bytes.length > MATTER_DESKTOP_FILE_BYTES ||
    files.reduce((total, file) => total + file.bytes, bytes.length) > MAX_UPLOAD_FOLDER_BYTES
  )
    throw new MatterBotError({ reason: "limit" });
  // Stage outside the mounted directory. The link publishes the complete file without overwriting.
  const temporary = NodePath.join(NodePath.dirname(dir), ".upload-" + NodeCrypto.randomUUID());
  const discard = () => NodeFSP.rm(temporary, { force: true });
  try {
    await NodeFSP.writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) await discard();
    throw error;
  }
  return {
    discard,
    publish: async () => {
      await NodeFSP.link(temporary, NodePath.join(dir, name)).catch(
        (err: NodeJS.ErrnoException) => {
          if (err.code === "EEXIST") throw new MatterBotError({ reason: "conflict" });
          throw err;
        },
      );
      return { name, bytes: bytes.length };
    },
  };
}

export async function putDesktopDocument(dir: string, input: MatterDesktopTransfer) {
  const staged = await stageDesktopDocument(dir, input);
  try {
    return await staged.publish();
  } finally {
    await staged.discard();
  }
}

export async function getDesktopDocument(
  dir: string,
  name: string,
): Promise<MatterDesktopTransfer> {
  checkName(name);
  const flags = NodeFSP.constants;
  const handle = await NodeFSP.open(
    NodePath.join(dir, name),
    flags.O_RDONLY | flags.O_NOFOLLOW | flags.O_NONBLOCK,
  ).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT" || err.code === "ELOOP")
      throw new MatterBotError({ reason: "not_found" });
    throw err;
  });
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1) throw new MatterBotError({ reason: "not_found" });
    if (before.size > MATTER_DESKTOP_FILE_BYTES) throw new MatterBotError({ reason: "limit" });
    const bytes = Buffer.alloc(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) throw new MatterBotError({ reason: "conflict" });
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.size !== before.size || after.ctimeMs !== before.ctimeMs || after.nlink !== 1)
      throw new MatterBotError({ reason: "conflict" });
    return { name, data: bytes.toString("base64") };
  } finally {
    await handle.close();
  }
}
