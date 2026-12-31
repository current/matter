import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterBotComputerState,
  MatterDesktopFilename,
  MatterDesktopTransfer,
  matterBotMainThreadId,
  type MatterBotWithActivity,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import {
  DOCUMENT_ARCHIVE_MIME,
  documentArchiveName,
  documentArchiveSelection,
  readDocumentArchiveResponse,
} from "@t3tools/shared/matterDocumentArchive";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { matterApiFetch, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { botChatBelongsTo } from "./matterBotTopics.logic";
import type { BotDocuments } from "./useBotDocuments";
import type { MatterBotFile } from "./matterBotFiles.logic";

const validName = Schema.is(MatterDesktopFilename);
const decodeTransfer = Schema.decodeUnknownSync(MatterDesktopTransfer);
const decodeComputer = Schema.decodeUnknownSync(MatterBotComputerState);

export function validDocumentName(name: string) {
  return validName(name) && new TextEncoder().encode(name).length <= 240;
}

export function botDocumentThread(
  main: ScopedThreadRef | null,
  topic: string | undefined,
  selected: ScopedThreadRef | null,
) {
  if (!main || !selected || selected.environmentId !== main.environmentId) return null;
  if (topic === undefined) return selected.threadId === main.threadId ? selected : null;
  return selected.threadId === topic && topic.startsWith("matter-topic-") ? selected : null;
}

export function ownsBotDocuments(
  bot: Pick<
    MatterBotWithActivity,
    "id" | "mainThreadId" | "enabled" | "archivedAt" | "grants" | "projectId" | "topicsSupported"
  >,
  botId: string,
  thread: ScopedThreadRef,
  shell: EnvironmentThreadShell | null,
  mainShell: EnvironmentThreadShell | null,
) {
  const main = { environmentId: thread.environmentId, threadId: matterBotMainThreadId(botId) };
  return (
    bot.id === botId &&
    bot.enabled &&
    bot.archivedAt === null &&
    bot.grants.browser &&
    bot.grants.desktopApps === true &&
    bot.mainThreadId === main.threadId &&
    mainShell?.id === main.threadId &&
    botChatBelongsTo(mainShell, main, bot.projectId) &&
    shell?.id === thread.threadId &&
    (thread.threadId === main.threadId || bot.topicsSupported === true) &&
    botChatBelongsTo(shell, main, mainShell.projectId)
  );
}

export function documentSource(
  file: MatterBotFile,
  thread: ScopedThreadRef,
  canReadFiles: boolean,
): AssetResource | null {
  const { asset, name, sizeBytes } = file;
  if (
    asset.environmentId !== thread.environmentId ||
    file.threadId !== thread.threadId ||
    !validDocumentName(name) ||
    !Number.isSafeInteger(sizeBytes) ||
    sizeBytes < 0 ||
    sizeBytes > MATTER_DESKTOP_FILE_BYTES
  )
    return null;
  if ("attachmentId" in asset) {
    return {
      _tag: "attachment",
      attachmentId: asset.attachmentId,
      fileName: name,
      mimeType: file.mimeType,
      disposition: "attachment",
    };
  }
  return canReadFiles && asset.resource.hostOnly && asset.resource.threadId === thread.threadId
    ? { ...asset.resource, disposition: "attachment" }
    : null;
}

// Workspace files have no size in the timeline. Bound the stream even without Content-Length.
export async function readDocumentSource(response: Response, expectedBytes?: number) {
  if (response.status !== 200 || !response.body) throw new Error("Unavailable file");
  if (Number(response.headers.get("content-length")) > MATTER_DESKTOP_FILE_BYTES) {
    await response.body.cancel();
    throw new RangeError("Document too large");
  }
  let size = 0;
  const bounded = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > MATTER_DESKTOP_FILE_BYTES) throw new RangeError("Document too large");
        controller.enqueue(chunk);
      },
    }),
  );
  const bytes = new Uint8Array(await new Response(bounded).arrayBuffer());
  if (expectedBytes !== undefined && bytes.length !== expectedBytes)
    throw new Error("File changed");
  return { data: Base64.encode(bytes), bytes: bytes.length };
}

export function documentBytes(file: MatterDesktopFile, payload: unknown) {
  const transfer = decodeTransfer(payload);
  if (
    !validDocumentName(file.name) ||
    transfer.name !== file.name ||
    file.bytes < 0 ||
    file.bytes > MATTER_DESKTOP_FILE_BYTES
  )
    throw new Error("File changed");
  const result = Base64.decode(transfer.data);
  if (Result.isFailure(result) || result.success.length !== file.bytes)
    throw new Error("File changed");
  return new Uint8Array(result.success);
}

export async function documentController(
  target: { config: MatterApiConfig; path: string },
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const state = decodeComputer(await matterApiRequest(target.config, target.path, { signal }));
  return state.mode === "desktop" && state.desktopApps ? state.controller : null;
}

export async function downloadDocumentArchive(
  target: Pick<BotDocuments, "config" | "path" | "validate">,
  controller: "bot" | "you",
  files: readonly MatterDesktopFile[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!documentArchiveSelection(files).valid) return "invalid";
  const response = await matterApiFetch(target.config, target.path + "/documents/archive", {
    method: "POST",
    headers: { "content-type": "application/json", accept: DOCUMENT_ARCHIVE_MIME },
    body: JSON.stringify({ files }),
    signal,
  });
  if (
    signal.aborted ||
    response.redirected ||
    (response.url && new URL(response.url).origin !== new URL(target.config.baseUrl).origin) ||
    response.status !== 200
  ) {
    void response.body?.cancel().catch(() => undefined);
    signal.throwIfAborted();
    if (response.status === 409) return "changed";
    if (response.status === 413) return "limit";
    if (response.status === 401 || response.status === 403) return "access";
    throw new Error("Unavailable archive");
  }
  const bytes = await readDocumentArchiveResponse(response, signal, files);
  const [current, allowed] = await Promise.all([
    documentController(target, signal),
    target.validate(signal),
  ]);
  signal.throwIfAborted();
  if (!allowed || current !== controller) return "access";
  downloadBlob(new Blob([bytes], { type: DOCUMENT_ARCHIVE_MIME }), documentArchiveName());
  return "started";
}

export async function copyDocument(
  target: Pick<BotDocuments, "config" | "path" | "validate" | "thread">,
  file: MatterBotFile,
  canReadFiles: boolean,
  prepare: () => Promise<string | null>,
  signal: AbortSignal,
) {
  if (!documentSource(file, target.thread, canReadFiles)) return "source";
  const url = await prepare();
  signal.throwIfAborted();
  if (!url || new URL(url).origin !== new URL(target.config.baseUrl).origin) return "source";
  const response = await fetch(url, { signal, redirect: "error", credentials: "omit" });
  const { data, bytes } = await readDocumentSource(
    response,
    "attachmentId" in file.asset ? file.sizeBytes : undefined,
  );
  if (!(await target.validate(signal, "resource" in file.asset))) return "access";
  const receipt = await matterApiRequest<{ name: string; bytes: number }>(
    target.config,
    target.path + "/documents/upload",
    { method: "POST", body: { name: file.name, data }, signal },
  );
  return receipt.name === file.name && receipt.bytes === bytes ? "copied" : "unconfirmed";
}
