import { PreviewSnapshot } from "@t3tools/contracts/matterDesign/previewSnapshot";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import {
  PREVIEW_SNAPSHOT_CHUNK_CHARS,
  previewSnapshotChunkExpression,
  previewSnapshotCleanupExpression,
  previewSnapshotStashExpression,
} from "@t3tools/shared/matterDesign/previewSnapshotCapture";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Names each capture's copy in the page, so two captures of one page never share it. */
let captures = 0;
export const nextSnapshotKey = () => `matterSnapshot_${(captures++).toString(36)}`;

/** The capture's JSON, images included; a page past it is refused rather than read. */
const MAX_SNAPSHOT_CHARS = 9_000_000;

const failure = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const decodeSnapshot = Schema.decodeUnknownEffect(Schema.fromJsonString(PreviewSnapshot));
const decodeStash = Schema.decodeUnknownEffect(Schema.Struct({ length: Schema.Int }));

/**
 * design_import_preview's capture through the preview's `evaluate`, whose results stop near
 * 64 KB: the page keeps the snapshot as ASCII JSON under `key`, the server reads it back in
 * base64 slices, and the page copy is deleted whatever happens.
 */
export const capturePreviewSnapshot = Effect.fn("MatterDesign.capturePreviewSnapshot")(function* <
  E,
>(
  evaluate: (expression: string, timeoutMs?: number) => Effect.Effect<unknown, E>,
  key: string,
  chunkChars = PREVIEW_SNAPSHOT_CHUNK_CHARS,
) {
  const read = Effect.gen(function* () {
    const stashed = yield* evaluate(previewSnapshotStashExpression(key), 30_000).pipe(
      Effect.flatMap((value) =>
        decodeStash(value).pipe(
          Effect.mapError(() =>
            failure("The page did not return a snapshot; reload the preview and try again."),
          ),
        ),
      ),
    );
    if (stashed.length > MAX_SNAPSHOT_CHARS)
      return yield* failure(
        "The page is too large to snapshot; scroll to a smaller part or close heavy media first.",
      );
    let json = "";
    for (let start = 0; start < stashed.length; start += chunkChars) {
      const part = yield* evaluate(
        previewSnapshotChunkExpression(key, start, Math.min(stashed.length, start + chunkChars)),
      );
      if (typeof part !== "string")
        return yield* failure("The page navigated away during the snapshot; try again.");
      json += Buffer.from(part, "base64").toString("latin1");
    }
    return yield* decodeSnapshot(json).pipe(
      Effect.mapError(() => failure("The page returned a snapshot Matter cannot read.")),
    );
  });
  return yield* read.pipe(
    Effect.ensuring(evaluate(previewSnapshotCleanupExpression(key)).pipe(Effect.ignore)),
  );
});
