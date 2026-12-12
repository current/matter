import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopDocuments,
  MatterDesktopFilename,
  MatterDesktopTransfer,
  type MatterBot,
  type MatterDesktopFile,
} from "@t3tools/contracts";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

const base = "/api/mattr/native-bots";
const path = (id: string) => `${base}/${encodeURIComponent(id)}/computer/documents/move`;
const maxEntries = 512;
export const documentsLimit = 128 * 1024 * 1024;

const DocumentRevision = Schema.Struct({
  name: MatterDesktopFilename,
  bytes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MATTER_DESKTOP_FILE_BYTES })),
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const TransferDocuments = Schema.Array(DocumentRevision).check(
  Schema.isMaxLength(maxEntries),
);
export type TransferDocuments = typeof TransferDocuments.Type;

const validSelection = Schema.is(TransferDocuments);
const isTransfer = Schema.is(MatterDesktopTransfer);
const isApiError = Schema.is(MatterApiError);
const isAvailable = Schema.is(Schema.Struct({ available: Schema.Boolean }));
const decodeList = Schema.decodeUnknownSync(MatterDesktopDocuments);

export class DocumentMoveError extends Error {
  constructor(
    readonly reason: "source" | "destination" | "conflict" | "limit",
    readonly file = "",
  ) {
    super("Could not verify Documents");
  }
}

function deadline(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(60_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export async function canReceiveDocuments(config: MatterApiConfig, signal?: AbortSignal) {
  const result = await matterApiRequest(config, base + "/computer/document-transfer", {
    signal: deadline(signal),
  });
  if (!isAvailable(result)) throw new DocumentMoveError("destination");
  return result.available;
}

export async function listMoveDocuments(config: MatterApiConfig, id: string, signal?: AbortSignal) {
  const list = decodeList(await matterApiRequest(config, path(id), { signal: deadline(signal) }));
  if (
    list.files.length > maxEntries ||
    new Set(list.files.map((file) => file.name)).size !== list.files.length ||
    list.files.some((file) => file.bytes < 0 || new TextEncoder().encode(file.name).length > 240)
  )
    throw new Error("Invalid Documents inventory");
  return list;
}

async function download(
  config: MatterApiConfig,
  id: string,
  file: Pick<MatterDesktopFile, "name" | "bytes">,
  side: "source" | "destination",
) {
  const { name, bytes } = file;
  const result = await matterApiRequest(config, path(id) + "/download", {
    method: "POST",
    body: { name },
    signal: deadline(),
  }).catch(() => {
    throw new DocumentMoveError(side, name);
  });
  if (!isTransfer(result) || result.name !== name) throw new DocumentMoveError(side, name);
  const decoded = Base64.decode(result.data);
  if (
    Result.isFailure(decoded) ||
    decoded.success.length !== bytes ||
    bytes > MATTER_DESKTOP_FILE_BYTES
  )
    throw new DocumentMoveError(side === "source" ? side : "conflict", name);
  const digest = bytesToHex(sha256(decoded.success));
  return { data: result.data, digest };
}

export async function selectDocument(config: MatterApiConfig, id: string, file: MatterDesktopFile) {
  const { digest } = await download(config, id, file, "source");
  return { name: file.name, bytes: file.bytes, sha256: digest };
}

export async function checkMoveDocuments(
  from: MatterApiConfig,
  to: MatterApiConfig,
  bot: MatterBot,
  selected: TransferDocuments,
) {
  if (
    !bot.grants.browser ||
    !bot.grants.desktopApps ||
    !validSelection(selected) ||
    new Set(selected.map((file) => file.name)).size !== selected.length
  )
    throw new DocumentMoveError("source");
  if (selected.reduce((sum, file) => sum + file.bytes, 0) > documentsLimit)
    throw new DocumentMoveError("limit");
  if (!(await canReceiveDocuments(to).catch(() => false)))
    throw new DocumentMoveError("destination");
  const list = await listMoveDocuments(from, bot.id).catch(() => {
    throw new DocumentMoveError("source");
  });
  const sizes = new Map(list.files.map((file) => [file.name, file.bytes]));
  for (const file of selected) {
    if (
      sizes.get(file.name) !== file.bytes ||
      (await download(from, bot.id, file, "source")).digest !== file.sha256
    )
      throw new DocumentMoveError("source", file.name);
  }
}

// An upload may have committed before a disconnect. Only create missing names, and
// read back every selected file even when the destination already had that name.
export async function transferDocuments(
  from: MatterApiConfig,
  to: MatterApiConfig,
  botId: string,
  targetId: string,
  selected: TransferDocuments,
  mode: "copy" | "verify",
  progress?: (verified: number, total: number) => void,
) {
  const list = await listMoveDocuments(to, targetId).catch(() => {
    throw new DocumentMoveError("destination");
  });
  if (list.truncated) throw new DocumentMoveError("limit");
  const existing = new Map(list.files.map((file) => [file.name, file.bytes]));
  let verified = 0;
  progress?.(verified, selected.length);
  for (const file of selected) {
    const { name } = file;
    if (existing.has(name) && existing.get(name) !== file.bytes)
      throw new DocumentMoveError("conflict", name);
    const original = await download(from, botId, file, "source");
    if (original.digest !== file.sha256) throw new DocumentMoveError("source", name);
    if (!existing.has(name)) {
      if (mode === "verify") throw new DocumentMoveError("destination", name);
      await matterApiRequest(to, path(targetId) + "/upload", {
        method: "POST",
        body: { name, data: original.data },
        signal: deadline(),
      }).catch((error: unknown) => {
        const status = isApiError(error) ? error.status : 0;
        throw new DocumentMoveError(
          status === 409 ? "conflict" : status === 413 ? "limit" : "destination",
          name,
        );
      });
    }
    const saved = await download(to, targetId, file, "destination");
    if (saved.digest !== file.sha256) throw new DocumentMoveError("conflict", name);
    progress?.(++verified, selected.length);
  }
}
