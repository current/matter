import { OrchestrationV2TurnItemJson, type MatterDecision } from "@t3tools/contracts";
import { toolOutputImages } from "@t3tools/shared/toolOutput";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(OrchestrationV2TurnItemJson));
const privateName =
  /(?:^|[/_.-])(?:credentials?|secrets?|passwords?|tokens?|id_rsa|private[-_]?key)(?:[/_.-]|$)|\.(?:key|pem|p12|pfx)$/i;
function relativePath(value: string, root: string | null) {
  const path = value.replaceAll("\\", "/");
  const prefix = root?.replaceAll("\\", "/").replace(/\/$/, "");
  const relative =
    prefix && path.startsWith(prefix + "/")
      ? path.slice(prefix.length + 1)
      : path.replace(/^\.\//, "");
  return relative.length <= 1024 &&
    !/[\0-\x1f:%?#~]/.test(relative) &&
    !privateName.test(relative) &&
    relative.split("/").every((part) => part && !part.startsWith("."))
    ? relative
    : null;
}

function turnVisuals(items: readonly OrchestrationV2TurnItemJson[], root: string | null) {
  const media: NonNullable<MatterDecision["media"]>[number][] = [];
  const files = new Map<string, { path: string; additions: number; deletions: number }>();
  let previewPath: string | undefined;
  const previewLines: string[] = [];
  const add = (image: (typeof media)[number]) => {
    if (media.length < 3 && !media.some((other) => JSON.stringify(other) === JSON.stringify(image)))
      media.push(image);
  };
  for (const item of items) {
    if (item.type === "file_change") {
      const path = relativePath(item.fileName, root);
      if (!path) continue;
      const lines = item.diffStr
        ? item.diffStr
            .split("\n")
            .filter((line) => /^[+-]/.test(line) && !/^(?:---|\+\+\+) /.test(line))
        : [
            ...(item.oldStr
              ? item.oldStr
                  .trimEnd()
                  .split("\n")
                  .map((line) => "-" + line)
              : []),
            ...(item.newStr
              ? item.newStr
                  .trimEnd()
                  .split("\n")
                  .map((line) => "+" + line)
              : []),
          ];
      const current = files.get(path) ?? { path, additions: 0, deletions: 0 };
      current.additions += item.additions ?? lines.filter((l) => l.startsWith("+")).length;
      current.deletions += item.deletions ?? lines.filter((l) => l.startsWith("-")).length;
      files.set(path, current);
      if (
        !previewLines.length &&
        lines.length &&
        !item.changes?.some((change) => !relativePath(change.path, root))
      ) {
        previewPath = path;
        previewLines.push(
          ...lines
            .slice(0, 6)
            .filter(
              (line) => !/secret|password|token|api[_-]?key|authorization|private key/i.test(line),
            )
            .map((line) => line.slice(0, 150)),
        );
      }
    } else if (media.length < 3 && item.type === "dynamic_tool") {
      const path = item.viewedImagePath && relativePath(item.viewedImagePath, root);
      if (path && /\.(?:png|jpe?g|gif|webp|avif)$/i.test(path))
        add({ _tag: "workspace-file", path });
      else
        toolOutputImages(item.output).forEach((_, index) =>
          add({ _tag: "tool-output-image", itemId: item.id, index }),
        );
    } else if (item.type === "user_message" || item.type === "assistant_message") {
      for (const a of item.attachments ?? []) {
        if (/^image\/(?:png|jpeg|gif|webp|avif)$/i.test(a.mimeType) && relativePath(a.name, null))
          add({ _tag: "attachment", attachmentId: a.id, fileName: a.name, mimeType: a.mimeType });
      }
    }
  }
  const all = [...files.values()];
  const diffSummary = all.length
    ? {
        files: all.slice(0, 3),
        totalFiles: all.length,
        totalAdditions: all.reduce((sum, f) => sum + f.additions, 0),
        totalDeletions: all.reduce((sum, f) => sum + f.deletions, 0),
        ...(previewPath ? { previewLines, previewPath } : {}),
      }
    : undefined;
  return { media, diffSummary };
}

export const enrichDecision = Effect.fn("DecisionInbox.enrich")(function* (
  sql: SqlClient.SqlClient,
  item: MatterDecision,
) {
  const [context] = yield* sql<{
    title: string | null;
    root: string | null;
    branch: string | null;
    provider: string;
    run_id: string | null;
    additions: number | null;
    deletions: number | null;
    files: number | null;
  }>`
    SELECT p.title, COALESCE(json_extract(t.payload_json,'$.worktreePath'),p.workspace_root) root,
      json_extract(t.payload_json,'$.branch') branch, COALESCE(r.provider,t.default_provider) provider,r.run_id,
      json_extract(link.value,'$.snapshot.additions') additions,json_extract(link.value,'$.snapshot.deletions') deletions,
      json_extract(link.value,'$.snapshot.changedFiles') files
    FROM orchestration_v2_projection_threads t LEFT JOIN projection_projects p USING(project_id)
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.run_id=COALESCE(
      (SELECT run_id FROM orchestration_v2_projection_turn_items WHERE thread_id=t.thread_id AND turn_item_id=${item.sourceAnchor}),
      (SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id ORDER BY ordinal DESC LIMIT 1))
    LEFT JOIN json_each(t.payload_json,'$.pullRequests') link ON CAST(json_extract(link.value,'$.number') AS TEXT)=${item.source.kind === "merge_settle" ? item.sourceAnchor : null}
    WHERE t.thread_id=${item.targetThreadId}`;
  if (!context) return item;
  const privateRequest =
    item.source.kind === "secret_request" || item.source.kind === "link_request";
  const rows =
    privateRequest || item.source.kind === "merge_settle" || !context.run_id
      ? []
      : yield* sql<{ payload_json: string }>`
    SELECT payload_json FROM orchestration_v2_projection_turn_items
    WHERE thread_id=${item.targetThreadId} AND run_id=${context.run_id} AND status='completed'
      AND (type='file_change' OR (type IN ('user_message','assistant_message') AND json_array_length(payload_json,'$.attachments')>0)
        OR (type='dynamic_tool' AND (json_extract(payload_json,'$.viewedImagePath') IS NOT NULL OR payload_json LIKE '%image/%')))
    ORDER BY ordinal DESC LIMIT 48`;
  const visuals = turnVisuals(
    rows.flatMap((row) => {
      const result = decode(row.payload_json);
      return result._tag === "Some" ? [result.value] : [];
    }),
    context.root,
  );
  const diffSummary =
    context.additions !== null && context.deletions !== null
      ? {
          files: [],
          totalFiles: context.files ?? 0,
          totalAdditions: context.additions,
          totalDeletions: context.deletions,
        }
      : visuals.diffSummary;
  const category = item.visualCategory ?? "question";
  return {
    ...item,
    meta: {
      projectName: context.title ?? item.projectId,
      ...(context.branch ? { branch: context.branch } : {}),
      providerDriver: context.provider,
      waitingSinceMs: Date.parse(item.createdAt) || 0,
    },
    visualCategory:
      category !== "question"
        ? category
        : visuals.media.length
          ? "ui"
          : diffSummary
            ? "code"
            : "question",
    media: visuals.media,
    ...(diffSummary ? { diffSummary } : {}),
  } satisfies MatterDecision;
});
