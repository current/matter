import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { estimateBase64ByteSize } from "../../../../lib/base64";
import { removeDocumentPickerCacheFiles } from "../../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../lib/uuid";
import { matterBotsRequest } from "./matterBots";

export const MATTER_DESKTOP_FILE_BYTES = 8 * 1024 * 1024;
const MatterDesktopFilename = Schema.String.check(
  Schema.isMaxLength(160),
  Schema.isPattern(
    /^[^./\\:\p{C}\s][^/\\:\p{C}]*\.(?:txt|md|json|pdf|rtf|csv|tsv|odt|ods|odp|docx|xlsx|pptx|png|jpe?g|webp|gif)$/iu,
  ),
);
const MatterDesktopFile = Schema.Struct({
  name: MatterDesktopFilename,
  bytes: Schema.Int,
  updatedAt: Schema.String,
});
export type MatterDesktopFile = typeof MatterDesktopFile.Type;
const MatterDesktopDocuments = Schema.Struct({
  files: Schema.Array(MatterDesktopFile),
  truncated: Schema.Boolean,
});
const MatterDesktopTransfer = Schema.Struct({
  name: MatterDesktopFilename,
  data: Schema.String.check(Schema.isMaxLength(4 * Math.ceil(MATTER_DESKTOP_FILE_BYTES / 3))),
});

const isFilename = Schema.is(MatterDesktopFilename);
const isList = Schema.is(MatterDesktopDocuments);
const isTransfer = Schema.is(MatterDesktopTransfer);
const isReceipt = Schema.is(Schema.Struct({ name: MatterDesktopFilename, bytes: Schema.Int }));
const path = (botId: string) =>
  `/api/mattr/native-bots/${encodeURIComponent(botId)}/computer/documents`;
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
      const file = new File(asset.uri);
      const bytes = file.size;
      if (bytes > MATTER_DESKTOP_FILE_BYTES || (asset.size ?? 0) > MATTER_DESKTOP_FILE_BYTES)
        return "large" as const;
      const data = await file.base64();
      if (signal.aborted) return;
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
    } finally {
      await removeDocumentPickerCacheFiles(result.assets.map((asset) => asset.uri));
    }
  },

  async download(
    host: EnvironmentId,
    botId: string,
    document: MatterDesktopFile,
    signal: AbortSignal,
  ) {
    const { name, bytes } = document;
    if (signal.aborted) return;
    if (!isFilename(name) || bytes < 0 || bytes > MATTER_DESKTOP_FILE_BYTES)
      throw new Error("Invalid document");
    if (!(await Sharing.isAvailableAsync())) return "unavailable" as const;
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

    const directory = new Directory(Paths.cache, `matter-document-${uuidv4()}`);
    directory.create();
    try {
      const file = new File(directory, name);
      await file.write(reply.data, { encoding: "base64" });
      if (signal.aborted) return;
      if (file.size !== bytes) throw new Error("Incomplete download");
      const endHandoff = beginForegroundHandoff();
      try {
        await Sharing.shareAsync(file.uri, { dialogTitle: name });
      } finally {
        endHandoff();
      }
    } finally {
      if (directory.exists) directory.delete();
    }
  },
};
