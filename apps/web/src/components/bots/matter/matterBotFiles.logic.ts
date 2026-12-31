import type { AssetResource } from "@t3tools/contracts/assets";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterBotArtifact,
  MatterBotArtifactTurn,
} from "@t3tools/contracts/matterBotArtifacts";
import type {
  OrchestrationV2CheckpointScope,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { hostPreviewMimeTypeFromExtension, officePreviewKind } from "@t3tools/shared/filePreview";
import { GENERIC_MIME_TYPES } from "@t3tools/shared/image";
import { resolveMarkdownLinkPath } from "@t3tools/shared/fileLinks";
import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import {
  fileDisplayName,
  isHostPath,
  isNetworkPath,
  isWindowsDrivePath,
  normalizeFileMetadataPath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import type { Nodes } from "hast";
import { renderCodexInlineDirectivesAsMarkdown } from "../../../markdown/markdownText";
import { markdownTree } from "../../../markdown/wordsHast";

type HostFile = Extract<AssetResource, { _tag: "media-file" }>;

export type MatterBotFile = {
  threadId: ScopedThreadRef["threadId"];
  key: string;
  name: string;
  at: string;
  mimeType: string;
  sizeBytes: number;
  location: string;
  source: "upload" | "routine" | "attachment" | "linked" | "created" | "changed";
  asset: { environmentId: ScopedThreadRef["environmentId"] } & (
    | { attachmentId: string }
    | { resource: HostFile }
  );
};

export type MatterBotArtifactFile = {
  source: "artifact";
  key: string;
  name: string;
  at: string;
  artifact: MatterBotArtifact;
  version: number;
  messageId: MessageId;
};

export type BotArtifactPanel = "chat" | (ScopedThreadRef & { sessionId: string | null }) | null;

export function botArtifactOrigin(
  panel: BotArtifactPanel,
  filesThread: ScopedThreadRef | null,
  sessionId: string | null,
) {
  if (panel === null || panel === "chat") return panel;
  return panel.environmentId === filesThread?.environmentId &&
    panel.threadId === filesThread.threadId &&
    panel.sessionId === sessionId
    ? "files"
    : null;
}

type FileEntry = MatterBotFile | MatterBotArtifactFile;
export type BotFileType = MatterBotArtifact["kind"] | `file:${string}`;
export type BotFileSource = "all" | "bot" | "uploads";

export function botFileFormat({ name, mimeType }: Pick<MatterBotFile, "name" | "mimeType">) {
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1) : "";
  if (/^[a-z0-9][a-z0-9+-]{0,15}$/i.test(extension)) return extension.toUpperCase();
  const mime = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const office = officePreviewKind({ name, mimeType: mime });
  if (office) return office.toUpperCase();
  if (mime === "text/plain") return "TXT";
  if (mime === "text/markdown") return "MD";
  if (mime === "image/svg+xml") return "SVG";
  if (GENERIC_MIME_TYPES.has(mime)) return "";
  return /^[a-z]+\/([a-z0-9]{1,16})$/.exec(mime)?.[1]?.toUpperCase() ?? "";
}

export function matchesBotFileFilter(
  entry: FileEntry,
  source: BotFileSource,
  type: BotFileType | "all",
) {
  if (source !== "all" && (source === "uploads") !== (entry.source === "upload")) return false;
  if (type === "all") return true;
  return entry.source === "artifact"
    ? type === entry.artifact.kind
    : type === `file:${botFileFormat(entry)}`;
}

export function matterBotArtifactFiles(
  { threadId }: ScopedThreadRef,
  botId: string,
  rows: readonly OrchestrationV2ProjectedTurnItem[],
  cards:
    | ReadonlyMap<string, readonly { item: MatterBotArtifact; turn: MatterBotArtifactTurn }[]>
    | undefined,
): MatterBotArtifactFile[] {
  if (!cards?.size) return [];
  const entries = new Map<string, MatterBotArtifactFile>();
  // Turn cards sit on the last reply in the run, excluding asynchronous updates.
  for (const { item, visibility, sourceThreadId } of rows) {
    if (
      visibility !== "local" ||
      sourceThreadId !== threadId ||
      item.threadId !== threadId ||
      item.type !== "assistant_message" ||
      item.parentItemId !== null ||
      item.delivery === "async" ||
      item.status !== "completed" ||
      item.streaming ||
      !item.runId
    )
      continue;
    for (const { item: artifact, turn } of cards.get(item.runId) ?? []) {
      if (
        artifact.botId !== botId ||
        turn.runId !== item.runId ||
        turn.version < 1 ||
        turn.version > artifact.version
      )
        continue;
      const key = "artifact:" + artifact.id + ":" + turn.version;
      entries.set(key, {
        source: "artifact",
        key,
        name: turn.title,
        at: DateTime.formatIso(item.completedAt ?? item.updatedAt),
        artifact,
        version: turn.version,
        messageId: item.messageId,
      });
    }
  }
  return [...entries.values()];
}

// Completed messages keep their identity while other items stream.
const links = new WeakMap<OrchestrationV2TurnItem, string[]>();

function replyPaths(item: Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>) {
  const cached = links.get(item);
  if (cached) return cached;
  const paths: string[] = [];
  if (item.text.includes("[")) {
    const tree = markdownTree(renderCodexInlineDirectivesAsMarkdown(item.text), { skipHtml: true });
    const pending: Nodes[] = [tree];
    while (pending.length) {
      const node = pending.pop()!;
      if (node.type === "element") {
        const href =
          node.tagName === "a"
            ? node.properties.href
            : node.tagName === "img"
              ? node.properties.src
              : null;
        if (typeof href === "string" && !/^file:(?!\/)/i.test(href)) {
          const link = parseMarkdownFileLink(href);
          if (link) paths.push(link.path);
        }
      }
      if ("children" in node) {
        for (let i = node.children.length - 1; i >= 0; i--) pending.push(node.children[i]!);
      }
    }
  }
  links.set(item, paths);
  return paths;
}

function hostFilePath(raw: string, root: string | undefined) {
  if (
    !raw ||
    raw !== raw.trim() ||
    /[\p{Cc}\p{Bidi_Control}]/u.test(raw) ||
    isNetworkPath(raw) ||
    raw.includes("://") ||
    /[\\/]$/.test(raw) ||
    /(^|[\\/])\.\.([\\/]|$)/.test(raw) ||
    (!isWindowsDrivePath(raw) && /^[a-z][\w+.-]*:/i.test(raw)) ||
    /(^|[\\/])\.$/.test(raw)
  )
    return null;
  const path = isHostPath(raw) ? raw : root && resolveMarkdownLinkPath(raw, root);
  return path && isHostPath(path) && !isNetworkPath(path) && path.length <= 1024 ? path : null;
}

export function matterBotFiles(
  { environmentId, threadId }: ScopedThreadRef,
  rows: readonly OrchestrationV2ProjectedTurnItem[],
  cwd: string | undefined,
  scopes: readonly OrchestrationV2CheckpointScope[],
): MatterBotFile[] {
  const files = new Map<string, MatterBotFile>();
  const roots = new Map(
    scopes
      .filter((scope) => scope.threadId === threadId && scope.kind === "root_run")
      .map((scope) => [scope.id, scope.cwd]),
  );

  const record = (
    item: OrchestrationV2TurnItem,
    raw: string,
    source: "created" | "changed" | "linked" | "deleted",
    root = cwd,
  ) => {
    const path = hostFilePath(raw, root);
    if (!path) return;
    const key = "path:" + normalizeFileMetadataPath(path);
    if (source === "deleted") {
      files.delete(key);
      return;
    }
    const relative = workspaceRelativeFilePath(path, cwd);
    // Explicit links can name a host export outside the project. Tool edits must belong to it.
    if (source !== "linked" && (!relative || /(^|[\\/])(\.|node_modules[\\/])/.test(relative)))
      return;
    const name = fileDisplayName(path);
    const extension = name.slice(name.lastIndexOf("."));
    const mimeType = hostPreviewMimeTypeFromExtension(extension);
    const previous = files.get(key);
    files.set(key, {
      threadId,
      key,
      at: DateTime.formatIso(item.completedAt ?? item.updatedAt),
      name,
      location: relative ?? path,
      sizeBytes: 0,
      mimeType: mimeType ?? "application/octet-stream",
      source:
        previous?.source === "created" || (source === "linked" && previous)
          ? previous.source
          : source,
      asset: {
        environmentId,
        resource: {
          _tag: "media-file",
          threadId,
          path,
          // A missing file on a remote bot must never fall back to this Mac.
          hostOnly: true,
          ...(mimeType ? {} : { disposition: "attachment" as const }),
        },
      },
    });
  };

  const attach = (item: OrchestrationV2TurnItem, attachments: readonly ChatAttachment[]) => {
    for (const attachment of attachments) {
      if (attachment.type !== "image" && attachment.type !== "file") continue;
      const key = "attachment:" + attachment.id;
      files.set(key, {
        threadId,
        key,
        at: DateTime.formatIso(item.completedAt ?? item.updatedAt),
        name: attachment.name,
        sizeBytes: attachment.sizeBytes,
        mimeType: attachment.mimeType,
        source:
          item.type === "assistant_message"
            ? "attachment"
            : item.type === "user_message" && item.scheduledTaskId
              ? "routine"
              : "upload",
        location: "",
        asset: { environmentId, attachmentId: attachment.id },
      });
    }
  };

  for (const { item, visibility, sourceThreadId } of rows) {
    if (visibility !== "local" || sourceThreadId !== threadId || item.threadId !== threadId)
      continue;
    if (item.type === "assistant_message" && !item.streaming) {
      attach(item, item.attachments ?? []);
      for (const path of replyPaths(item)) record(item, path, "linked");
    } else if (item.type === "user_message") {
      attach(item, item.attachments);
    } else if (item.type === "user_input_request" && item.questionAnswer) {
      for (const uploads of Object.values(item.questionAnswer.attachmentsByQuestionId))
        attach(item, uploads);
    } else if (
      item.type === "file_change" &&
      item.status === "completed" &&
      !item.toolNonExecutionKind
    ) {
      if (!item.changes?.length && !item.fileName.endsWith(" result"))
        record(item, item.fileName, "changed");
      for (const { operation, path, oldPath } of item.changes ?? []) {
        if (oldPath) record(item, oldPath, "deleted");
        if (operation === "delete" || operation === "remove") record(item, path, "deleted");
        else if (operation === "add" || operation === "create") record(item, path, "created");
        else if (["write", "modify", "move", "update", "rename", "edit"].includes(operation))
          record(item, path, "changed");
      }
    } else if (item.type === "checkpoint" && item.status === "completed") {
      const root = roots.get(item.scopeId);
      if (!root) continue;
      for (const file of item.files) {
        // A numstat summary also calls deletions "modified".
        if (file.kind === "deleted") record(item, file.path, "deleted", root);
        else if (file.kind === "added" || file.additions > 0)
          record(item, file.path, "changed", root);
      }
    }
  }
  return [...files.values()].sort((a, b) => b.at.localeCompare(a.at));
}
