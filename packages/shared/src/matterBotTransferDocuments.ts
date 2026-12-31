import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopDocuments,
  MatterDesktopFilename,
  MatterDesktopTransfer,
  type MatterBot,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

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
const isAvailable = Schema.is(Schema.Struct({ available: Schema.Boolean }));
const decodeList = Schema.decodeUnknownSync(MatterDesktopDocuments);

export class DocumentMoveError extends Schema.TaggedError<DocumentMoveError>()(
  "DocumentMoveError",
  {
    reason: Schema.Literals(["source", "destination", "conflict", "limit"]),
    file: Schema.String,
  },
) {}

function moveError(reason: DocumentMoveError["reason"], file = "") {
  return new DocumentMoveError({ reason, file });
}

type DocumentRequest = {
  readonly method?: "POST";
  readonly body?: { readonly name: string; readonly data?: string };
};

export function createTransferDocuments<C>(
  request: (
    config: C,
    path: string,
    options: DocumentRequest & { readonly signal: AbortSignal },
  ) => Promise<unknown>,
  status: (error: unknown) => number,
) {
  async function send(
    config: C,
    route: string,
    { signal, ...options }: DocumentRequest & { readonly signal?: AbortSignal | undefined },
  ) {
    if (signal?.aborted) throw signal.reason ?? new Error("Request aborted");
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    // oxlint-disable-next-line effecttsgo/global-timers -- The transport needs a cancellable deadline on web and React Native.
    const timer = setTimeout(() => controller.abort(), 60_000);
    try {
      const result = await request(config, route, { ...options, signal: controller.signal });
      if (controller.signal.aborted) throw controller.signal.reason ?? new Error("Request aborted");
      return result;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  }

  async function canReceiveDocuments(config: C, signal?: AbortSignal) {
    const result = await send(config, base + "/computer/document-transfer", { signal });
    if (!isAvailable(result)) throw moveError("destination");
    return result.available;
  }

  async function listMoveDocuments(config: C, id: string, signal?: AbortSignal) {
    const list = decodeList(await send(config, path(id), { signal }));
    if (
      list.files.length > maxEntries ||
      new Set(list.files.map((file) => file.name)).size !== list.files.length ||
      list.files.some((file) => file.bytes < 0 || utf8ToBytes(file.name).length > 240)
    )
      throw new Error("Invalid Documents inventory");
    return list;
  }

  async function download(
    config: C,
    id: string,
    file: Pick<MatterDesktopFile, "name" | "bytes">,
    side: "source" | "destination",
  ) {
    const { name, bytes } = file;
    const result = await send(config, path(id) + "/download", {
      method: "POST",
      body: { name },
    }).catch(() => {
      throw moveError(side, name);
    });
    if (!isTransfer(result) || result.name !== name) throw moveError(side, name);
    const decoded = Base64.decode(result.data);
    if (
      Result.isFailure(decoded) ||
      decoded.success.length !== bytes ||
      bytes > MATTER_DESKTOP_FILE_BYTES
    )
      throw moveError(side === "source" ? side : "conflict", name);
    const digest = bytesToHex(sha256(decoded.success));
    return { data: result.data, digest };
  }

  async function selectDocument(config: C, id: string, file: MatterDesktopFile) {
    const { digest } = await download(config, id, file, "source");
    return { name: file.name, bytes: file.bytes, sha256: digest };
  }

  async function checkMoveDocuments(from: C, to: C, bot: MatterBot, selected: TransferDocuments) {
    if (
      !bot.grants.browser ||
      !bot.grants.desktopApps ||
      !validSelection(selected) ||
      new Set(selected.map((file) => file.name)).size !== selected.length
    )
      throw moveError("source");
    if (selected.reduce((sum, file) => sum + file.bytes, 0) > documentsLimit)
      throw moveError("limit");
    if (!(await canReceiveDocuments(to).catch(() => false))) throw moveError("destination");
    const list = await listMoveDocuments(from, bot.id).catch(() => {
      throw moveError("source");
    });
    const sizes = new Map(list.files.map((file) => [file.name, file.bytes]));
    for (const file of selected) {
      if (
        sizes.get(file.name) !== file.bytes ||
        (await download(from, bot.id, file, "source")).digest !== file.sha256
      )
        throw moveError("source", file.name);
    }
  }

  // An upload may have committed before a disconnect. Only create missing names, and
  // read back every selected file even when the destination already had that name.
  async function transferDocuments(
    from: C,
    to: C,
    botId: string,
    targetId: string,
    selected: TransferDocuments,
    mode: "copy" | "verify",
    progress?: (verified: number, total: number) => void,
  ) {
    const list = await listMoveDocuments(to, targetId).catch(() => {
      throw moveError("destination");
    });
    if (list.truncated) throw moveError("limit");
    const existing = new Map(list.files.map((file) => [file.name, file.bytes]));
    let verified = 0;
    progress?.(verified, selected.length);
    for (const file of selected) {
      const { name } = file;
      if (existing.has(name) && existing.get(name) !== file.bytes)
        throw moveError("conflict", name);
      const original = await download(from, botId, file, "source");
      if (original.digest !== file.sha256) throw moveError("source", name);
      if (!existing.has(name)) {
        if (mode === "verify") throw moveError("destination", name);
        await send(to, path(targetId) + "/upload", {
          method: "POST",
          body: { name, data: original.data },
        }).catch((error: unknown) => {
          const code = status(error);
          throw moveError(code === 409 ? "conflict" : code === 413 ? "limit" : "destination", name);
        });
      }
      const saved = await download(to, targetId, file, "destination");
      if (saved.digest !== file.sha256) throw moveError("conflict", name);
      progress?.(++verified, selected.length);
    }
  }

  return {
    canReceiveDocuments,
    listMoveDocuments,
    selectDocument,
    checkMoveDocuments,
    transferDocuments,
  };
}
