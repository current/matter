import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import { OrchestrationV2TurnItemJson } from "@t3tools/contracts/orchestrationV2";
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

const encodeTargets = Schema.encodeSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        thread: Schema.String,
        anchor: Schema.String,
        merge: Schema.Boolean,
      }),
    ),
  ),
);
const encodeRuns = Schema.encodeSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);
const hasVisuals = (item: MatterDecision) =>
  !["secret_request", "link_request", "merge_settle"].includes(item.source.kind);
export const enrichDecisions = Effect.fn("DecisionInbox.enrich")(function* (
  sql: SqlClient.SqlClient,
  items: readonly MatterDecision[],
) {
  if (!items.length) return [];
  const targets = items.map((item) => ({
    thread: item.targetThreadId,
    anchor: item.sourceAnchor,
    merge: item.source.kind === "merge_settle",
  }));
  const contexts = yield* sql<{
    idx: number;
    title: string | null;
    root: string | null;
    branch: string | null;
    provider: string;
    run_id: string | null;
    additions: number | null;
    deletions: number | null;
    files: number | null;
  }>`
    SELECT target.key idx,p.title, COALESCE(json_extract(t.payload_json,'$.worktreePath'),p.workspace_root) root,
      json_extract(t.payload_json,'$.branch') branch, COALESCE(r.provider,t.default_provider) provider,r.run_id,
      json_extract(link.value,'$.snapshot.additions') additions,json_extract(link.value,'$.snapshot.deletions') deletions,
      json_extract(link.value,'$.snapshot.changedFiles') files
    FROM json_each(${encodeTargets(targets)}) target
    CROSS JOIN orchestration_v2_projection_threads t ON t.thread_id=json_extract(target.value,'$.thread')
    LEFT JOIN projection_projects p USING(project_id)
    LEFT JOIN orchestration_v2_projection_runs r ON r.thread_id=t.thread_id AND r.run_id=COALESCE(
      (SELECT run_id FROM orchestration_v2_projection_turn_items WHERE thread_id=t.thread_id AND turn_item_id=json_extract(target.value,'$.anchor')),
      (SELECT run_id FROM orchestration_v2_projection_runs WHERE thread_id=t.thread_id ORDER BY ordinal DESC LIMIT 1))
    LEFT JOIN json_each(t.payload_json,'$.pullRequests') link ON json_extract(target.value,'$.merge')
      AND CAST(json_extract(link.value,'$.number') AS TEXT)=json_extract(target.value,'$.anchor')`;
  const byIndex = new Map(contexts.map((c) => [c.idx, c]));
  const runs = new Map<string, string>();
  for (const context of contexts) {
    const item = items[context.idx];
    if (item && context.run_id && hasVisuals(item)) runs.set(context.run_id, item.targetThreadId);
  }
  const visualsByRun = new Map<string, ReturnType<typeof turnVisuals>>();
  const rows = runs.size
    ? yield* sql<{ run_id: string; payload_json: string }>`
    SELECT i.run_id,i.payload_json FROM json_each(${encodeRuns([...runs])}) target
    CROSS JOIN orchestration_v2_projection_turn_items i ON i.turn_item_id IN (
    SELECT turn_item_id FROM orchestration_v2_projection_turn_items
    WHERE thread_id=json_extract(target.value,'$[1]') AND run_id=json_extract(target.value,'$[0]') AND status='completed'
      AND (type='file_change' OR (type IN ('user_message','assistant_message') AND json_array_length(payload_json,'$.attachments')>0)
        OR (type='dynamic_tool' AND (json_extract(payload_json,'$.viewedImagePath') IS NOT NULL OR payload_json LIKE '%image/%')))
    ORDER BY ordinal DESC LIMIT 48) ORDER BY i.ordinal DESC`
    : [];
  const byRun = new Map<string, OrchestrationV2TurnItemJson[]>();
  for (const row of rows) {
    const result = decode(row.payload_json);
    if (result._tag !== "Some") continue;
    const group = byRun.get(row.run_id) ?? [];
    group.push(result.value);
    byRun.set(row.run_id, group);
  }
  return items.map((item, index) => {
    const context = byIndex.get(index);
    if (!context) return item;
    const run = context.run_id;
    let visuals: ReturnType<typeof turnVisuals> = { media: [], diffSummary: undefined };
    if (run && hasVisuals(item)) {
      visuals = visualsByRun.get(run) ?? turnVisuals(byRun.get(run) ?? [], context.root);
      visualsByRun.set(run, visuals);
    }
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
});
