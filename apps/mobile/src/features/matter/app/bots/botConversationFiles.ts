import type { AssetResource } from "@t3tools/contracts/assets";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import type {
  OrchestrationV2CheckpointScope,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { renderCodexInlineDirectivesAsMarkdown } from "@t3tools/shared/codexMarkdownDirectives";
import { resolveMarkdownLinkPath } from "@t3tools/shared/fileLinks";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { parseMarkdownFileLink } from "@t3tools/shared/markdownLinks";
import { remarkKeepWindowsPaths } from "@t3tools/shared/markdownWindowsPaths";
import {
  fileDisplayName,
  isHostPath,
  isNetworkPath,
  isWindowsDrivePath,
  normalizeFileMetadataPath,
  workspaceRelativeFilePath,
} from "@t3tools/shared/path";
import * as DateTime from "effect/DateTime";
import type { RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";

export interface BotConversationFile {
  key: string;
  name: string;
  location: string;
  mimeType: string;
  sizeBytes: number;
  at: number;
  source: "upload" | "routine" | "attachment" | "linked" | "created" | "changed";
  environmentId: ScopedThreadRef["environmentId"];
  threadId: ScopedThreadRef["threadId"];
  resource: Extract<AssetResource, { _tag: "attachment" | "media-file" }>;
}

type Reply = { messageId: MessageId; at: number };

// The list is bot-wide. Keep only turn references, never the current title or document excerpt.
export function botArtifactReferences(botId: string, artifacts: readonly MatterBotArtifact[]) {
  return artifacts.flatMap((artifact) => {
    if (artifact.botId !== botId) return [];
    return (artifact.turns ?? []).map(({ runId, version, title }) => ({
      id: artifact.id,
      kind: artifact.kind,
      runId,
      version,
      name: title,
      source: "artifact" as const,
      key: `artifact:${artifact.id}:${version}`,
    }));
  });
}

export function botConversationArtifacts(
  replies: ReadonlyMap<string, Reply>,
  references: ReturnType<typeof botArtifactReferences>,
) {
  return references.flatMap(({ runId, ...revision }) => {
    const reply = replies.get(runId);
    return reply ? [{ ...revision, ...reply }] : [];
  });
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkKeepWindowsPaths);
// Completed replies keep their identity as more activity arrives.
const replyLinks = new WeakMap<OrchestrationV2TurnItem, string[]>();

function linkedPaths(item: Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>) {
  if (!item.text.includes("[")) return [];
  const cached = replyLinks.get(item);
  if (cached) return cached;
  const definitions = new Map<string, string>();
  const destinations: Array<{ url: string } | { identifier: string }> = [];
  const visit = (node: RootContent) => {
    if (node.type === "definition") {
      if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url);
    } else if (
      node.type === "link" ||
      node.type === "image" ||
      node.type === "linkReference" ||
      node.type === "imageReference"
    ) {
      destinations.push(node);
    }
    if ("children" in node) node.children.forEach(visit);
  };
  parser.parse(renderCodexInlineDirectivesAsMarkdown(item.text)).children.forEach(visit);
  const paths: string[] = [];
  for (const destination of destinations) {
    const href = "url" in destination ? destination.url : definitions.get(destination.identifier);
    if (!href || /^file:(?!\/)/i.test(href)) continue;
    const link = parseMarkdownFileLink(href);
    if (link) paths.push(link.path);
  }
  replyLinks.set(item, paths);
  return paths;
}

function hostPath(raw: string, root: string | undefined) {
  if (
    !raw ||
    raw !== raw.trim() ||
    /[\p{Cc}\p{Bidi_Control}]/u.test(raw) ||
    isNetworkPath(raw) ||
    raw.includes("://") ||
    /[\\/]$/.test(raw) ||
    /(^|[\\/])\.\.([\\/]|$)/.test(raw) ||
    /(^|[\\/])\.$/.test(raw) ||
    (!isWindowsDrivePath(raw) && /^[a-z][\w+.-]*:/i.test(raw))
  )
    return null;
  const path = isHostPath(raw) ? raw : root && resolveMarkdownLinkPath(raw, root);
  return path && isHostPath(path) && !isNetworkPath(path) && path.length <= 1024 ? path : null;
}

export function botConversationFiles(
  { environmentId, threadId }: ScopedThreadRef,
  rows: readonly OrchestrationV2ProjectedTurnItem[],
  cwd: string | undefined,
  scopes: readonly OrchestrationV2CheckpointScope[],
  activeRunId?: string | null,
) {
  const files = new Map<string, BotConversationFile>();
  const replies = new Map<string, Reply>();
  const roots = new Map(
    scopes
      .filter((scope) => scope.threadId === threadId && scope.kind === "root_run")
      .map((scope) => [scope.id, scope.cwd]),
  );
  let workAnchorId: OrchestrationV2ProjectedTurnItem["sourceItemId"] | undefined;

  const record = (
    item: OrchestrationV2TurnItem,
    raw: string,
    source: "linked" | "changed" | "created" | "deleted",
    root = cwd,
  ) => {
    const path = hostPath(raw, root);
    if (!path) return;
    const key = "path:" + normalizeFileMetadataPath(path);
    if (source === "deleted") {
      files.delete(key);
      return;
    }
    const relative = workspaceRelativeFilePath(path, cwd);
    // Only an explicit link can name an export outside the bot's workspace.
    if (source !== "linked" && (!relative || /(^|[\\/])(\.|node_modules[\\/])/.test(relative)))
      return;
    const name = fileDisplayName(path);
    const previous = files.get(key);
    files.set(key, {
      key,
      name,
      environmentId,
      threadId,
      location: relative ?? path,
      at: DateTime.toEpochMillis(item.completedAt ?? item.updatedAt),
      source:
        previous?.source === "created" || (previous && source === "linked")
          ? previous.source
          : source,
      sizeBytes: 0,
      mimeType:
        hostPreviewMimeTypeFromExtension(name.slice(name.lastIndexOf("."))) ??
        "application/octet-stream",
      resource: { _tag: "media-file", threadId, path, hostOnly: true, disposition: "attachment" },
    });
  };

  const attach = (item: OrchestrationV2TurnItem, attachments: readonly ChatAttachment[]) => {
    for (const attachment of attachments) {
      if (attachment.type !== "image" && attachment.type !== "file") continue;
      const { id, name, mimeType, sizeBytes } = attachment;
      const key = "attachment:" + id;
      files.set(key, {
        key,
        name,
        environmentId,
        threadId,
        mimeType,
        sizeBytes,
        location: "",
        at: DateTime.toEpochMillis(item.completedAt ?? item.updatedAt),
        source:
          item.type === "assistant_message"
            ? "attachment"
            : item.type === "user_message" && item.scheduledTaskId
              ? "routine"
              : "upload",
        resource: {
          _tag: "attachment",
          attachmentId: id,
          fileName: name,
          mimeType,
          disposition: "attachment",
        },
      });
    }
  };

  for (const { item, visibility, sourceThreadId, sourceItemId } of rows) {
    if (visibility !== "local" || sourceThreadId !== threadId || item.threadId !== threadId)
      continue;
    if (item.deferredWork) workAnchorId = sourceItemId;
    if (item.type === "user_message") attach(item, item.attachments);
    else if (item.type === "user_input_request" && item.questionAnswer) {
      for (const uploads of Object.values(item.questionAnswer.attachmentsByQuestionId))
        attach(item, uploads);
    } else if (item.type === "assistant_message") {
      // Like the chat's artifact card, target the last visible reply, never a progress update.
      if (
        item.runId &&
        item.runId !== activeRunId &&
        (item.text.trim() || item.attachments?.length)
      ) {
        if (!item.streaming && item.status === "completed") {
          replies.set(item.runId, {
            messageId: item.messageId,
            at: DateTime.toEpochMillis(item.completedAt ?? item.updatedAt),
          });
        } else {
          replies.delete(item.runId);
        }
      }
      if (item.streaming) continue;
      attach(item, item.attachments ?? []);
      for (const path of linkedPaths(item)) record(item, path, "linked");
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
        // Git numstat also reports deletions as modifications with no additions.
        if (file.kind === "deleted") record(item, file.path, "deleted", root);
        else if (file.kind === "added" || file.additions > 0)
          record(item, file.path, "changed", root);
      }
    }
  }
  return { files: [...files.values()], replies, workAnchorId };
}
