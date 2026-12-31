import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  MatterBotComputerState,
  MatterDesktopFilename,
  MatterDesktopDocuments,
  MatterDesktopTransfer,
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import {
  DOCUMENT_ARCHIVE_MIME,
  documentArchiveName,
  documentArchiveSelection,
  readDocumentArchiveResponse,
} from "@t3tools/shared/matterDocumentArchive";
import * as Schema from "effect/Schema";
import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { estimateBase64ByteSize } from "../../../../lib/base64";
import { removeDocumentPickerCacheFiles } from "../../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../lib/uuid";
import { refreshAssetUrl } from "../../../../state/assets";
import type { BotConversationFile } from "../bots/botConversationFiles";
import { matterBotsDownload, matterBotsRequest } from "./matterBots";

const validName = Schema.is(MatterDesktopFilename);
const isFilename = (name: string) =>
  validName(name) && new TextEncoder().encode(name).length <= 240;
const isComputer = Schema.is(MatterBotComputerState);
const isList = Schema.is(MatterDesktopDocuments);
const isTransfer = Schema.is(MatterDesktopTransfer);
const isReceipt = Schema.is(Schema.Struct({ name: MatterDesktopFilename, bytes: Schema.Int }));
const computerPath = (botId: string) =>
  `/api/mattr/native-bots/${encodeURIComponent(botId)}/computer`;
const path = (botId: string) => computerPath(botId) + "/documents";
const transferTimeout = 90_000;

async function pick() {
  const endHandoff = beginForegroundHandoff();
  try {
    return await getDocumentAsync({
      multiple: false,
      copyToCacheDirectory: true,
      type: [
        "text/plain",
        "text/markdown",
        "application/json",
        "application/pdf",
        "application/rtf",
        "text/csv",
        "text/tab-separated-values",
        "application/vnd.oasis.opendocument.text",
        "application/vnd.oasis.opendocument.spreadsheet",
        "application/vnd.oasis.opendocument.presentation",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/gif",
      ],
    });
  } finally {
    endHandoff();
  }
}

async function uploadFile(
  host: EnvironmentId,
  botId: string,
  name: string,
  file: File,
  allowed: () => boolean,
) {
  const bytes = file.size;
  if (bytes > MATTER_DESKTOP_FILE_BYTES) return "large" as const;
  const data = await file.base64();
  if (!allowed()) return "changed" as const;
  if (estimateBase64ByteSize(data) !== bytes) throw new Error("Incomplete document");
  const reply = await matterBotsRequest<unknown>(host, {
    method: "POST",
    path: path(botId) + "/upload",
    timeoutMs: transferTimeout,
    body: { name, data },
  });
  if (!isReceipt(reply) || reply.name !== name || reply.bytes !== bytes)
    throw new Error("Invalid upload receipt");
  return "uploaded" as const;
}

async function deliverDocument<T>(
  name: string,
  data: string | Uint8Array,
  bytes: number,
  allowed: () => boolean,
  attach?: (file: File) => Promise<T>,
) {
  const directory = new Directory(Paths.cache, `matter-document-${uuidv4()}`);
  directory.create();
  try {
    const file = new File(directory, name);
    if (typeof data === "string") await file.write(data, { encoding: "base64" });
    else await file.write(data);
    if (!allowed()) return;
    if (file.size !== bytes) throw new Error("Incomplete download");
    if (attach) return await attach(file);
    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(file.uri, { dialogTitle: name });
    } finally {
      endHandoff();
    }
  } finally {
    if (directory.exists) directory.delete();
  }
}

export const botDocuments = {
  async list(host: EnvironmentId, botId: string) {
    const reply = await matterBotsRequest<unknown>(host, { method: "GET", path: path(botId) });
    if (
      !isList(reply) ||
      reply.files.some((file) => file.bytes < 0 || !Number.isFinite(Date.parse(file.updatedAt)))
    ) {
      throw new Error("Invalid document list");
    }
    return reply;
  },

  async upload(host: EnvironmentId, botId: string, signal: AbortSignal) {
    if (signal.aborted) return;
    const result = await pick();
    if (result.canceled) return;
    try {
      const asset = result.assets[0];
      if (!asset || signal.aborted) return;
      const { name } = asset;
      if (!isFilename(name)) return "unsupported" as const;
      if ((asset.size ?? 0) > MATTER_DESKTOP_FILE_BYTES) return "large" as const;
      return await uploadFile(host, botId, name, new File(asset.uri), () => !signal.aborted);
    } finally {
      await removeDocumentPickerCacheFiles(result.assets.map((asset) => asset.uri));
    }
  },

  async copyFromChat(
    { environmentId: host, threadId }: ScopedThreadRef,
    botId: string,
    source: BotConversationFile,
    signal: AbortSignal,
    stillAllowed: () => boolean,
  ) {
    const allowed = () =>
      !signal.aborted &&
      source.environmentId === host &&
      source.threadId === threadId &&
      stillAllowed();
    if (!allowed()) return "changed" as const;
    if (
      source.resource._tag === "media-file" &&
      (!source.resource.hostOnly || source.resource.threadId !== threadId)
    )
      return "changed" as const;
    if (!isFilename(source.name)) return "unsupported" as const;
    if (source.sizeBytes > MATTER_DESKTOP_FILE_BYTES) return "large" as const;
    const state = await matterBotsRequest<unknown>(host, {
      method: "GET",
      path: computerPath(botId),
    });
    if (!allowed()) return "changed" as const;
    if (!isComputer(state) || !state.desktopApps) return "unavailable" as const;
    if (state.controller === "another-device") return "controlled" as const;
    const url = await refreshAssetUrl(host, source.resource, signal);
    if (!url || !allowed()) return "changed" as const;

    // Workspace links carry no byte count. Stop a large download before reading it as base64.
    const directory = new Directory(Paths.cache, `matter-document-${uuidv4()}`);
    directory.create();
    const download = new AbortController();
    const cancel = () => download.abort();
    signal.addEventListener("abort", cancel);
    try {
      const file = new File(directory, "source");
      try {
        await File.downloadFileAsync(url, file, {
          signal: download.signal,
          onProgress: ({ totalBytes, bytesWritten }) => {
            if (Math.max(totalBytes, bytesWritten) > MATTER_DESKTOP_FILE_BYTES) cancel();
          },
        });
      } catch (error) {
        if (!download.signal.aborted) throw error;
      }
      if (!allowed()) return "changed" as const;
      if (download.signal.aborted || file.size > MATTER_DESKTOP_FILE_BYTES) return "large" as const;
      if (!file.exists || (source.resource._tag === "attachment" && source.sizeBytes !== file.size))
        return "changed" as const;
      const result = await uploadFile(host, botId, source.name, file, allowed);
      if (result === "uploaded" && !allowed()) return "unconfirmed" as const;
      return result;
    } finally {
      signal.removeEventListener("abort", cancel);
      if (directory.exists) directory.delete();
    }
  },

  async download<T = void>(
    host: EnvironmentId,
    botId: string,
    document: MatterDesktopFile,
    signal: AbortSignal,
    attach?: (file: File) => Promise<T>,
  ) {
    const { name, bytes } = document;
    if (signal.aborted) return;
    if (!isFilename(name) || bytes < 0 || bytes > MATTER_DESKTOP_FILE_BYTES)
      throw new Error("Invalid document");
    if (!attach && !(await Sharing.isAvailableAsync())) return "unavailable" as const;
    if (signal.aborted) return;
    const reply = await matterBotsRequest<unknown>(host, {
      method: "POST",
      path: path(botId) + "/download",
      timeoutMs: transferTimeout,
      body: { name },
    });
    if (signal.aborted) return;
    if (
      !isTransfer(reply) ||
      reply.name !== name ||
      reply.data.length % 4 !== 0 ||
      estimateBase64ByteSize(reply.data) !== bytes ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(reply.data)
    )
      return "changed" as const;

    return deliverDocument(name, reply.data, bytes, () => !signal.aborted, attach);
  },

  /** Deletes the file as listed; one saved over it since is refused with a 409. */
  async remove(host: EnvironmentId, botId: string, file: MatterDesktopFile) {
    if (!file.revision) return "changed" as const;
    await matterBotsRequest<unknown>(host, {
      method: "POST",
      path: path(botId) + "/delete",
      body: { name: file.name, revision: file.revision },
    });
    return "deleted" as const;
  },

  async shareArchive(
    host: EnvironmentId,
    botId: string,
    files: readonly MatterDesktopFile[],
    signal: AbortSignal,
    stillAllowed: () => boolean,
  ) {
    const allowed = () => !signal.aborted && stillAllowed();
    if (!allowed()) return;
    if (!documentArchiveSelection(files).valid) return "changed" as const;
    if (!(await Sharing.isAvailableAsync())) return "unavailable" as const;
    if (!allowed()) return;
    const data = await matterBotsDownload(host, {
      path: path(botId) + "/archive",
      postJson: { files },
      accept: DOCUMENT_ARCHIVE_MIME,
      timeoutMs: transferTimeout,
      signal,
      read: (response, bodySignal) => readDocumentArchiveResponse(response, bodySignal, files),
    });
    if (!allowed()) return;
    return deliverDocument<void>(documentArchiveName(), data, data.byteLength, allowed);
  },
};
