import { turnItemOutputImages } from "@t3tools/client-runtime/work-log/item-detail";
import {
  resolveViewedImageAsset,
  toolGroupAction,
  type ViewedImageAsset,
} from "@t3tools/client-runtime/work-log/presentation";
import type { AssetResource } from "@t3tools/contracts/assets";
import type { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { fileIconPathForMimeType, viewedImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { collectToolFilePaths } from "@t3tools/shared/toolActivity";
import { toolOutputImages } from "@t3tools/shared/toolOutput";

import { toolEntry } from "./chatAiStatus";

const LIVE_STATUSES: ReadonlySet<OrchestrationV2TurnItem["status"]> = new Set([
  "pending",
  "running",
  "waiting",
]);

const PATH_ARGUMENT_KEYS: ReadonlySet<string> = new Set([
  "path",
  "file_path",
  "filePath",
  "relativePath",
  "filename",
  "fileName",
]);

export interface WorkStepViewedImage {
  readonly path: string;
  readonly asset: ViewedImageAsset;
}

export interface WorkStepOutputImage {
  readonly resource: Extract<AssetResource, { readonly _tag: "tool-output-image" }>;
  readonly name: string;
  readonly mimeType: string;
}

export type WorkStepOutputNoteKind =
  | "error"
  | "unavailable"
  | "loading"
  | "no-output-yet"
  | "no-output";

/**
 * The image file a completed tool step read, or null when live, failed, declined, or in an Aside
 * chat (which draws its own tool screenshots via `AsideToolShots`).
 */
export function workStepViewedImagePath(
  item: OrchestrationV2TurnItem,
  options?: { readonly external?: boolean },
): string | null {
  if (options?.external || item.type !== "dynamic_tool") return null;
  if (
    LIVE_STATUSES.has(item.status) ||
    item.status === "failed" ||
    item.toolNonExecutionKind === "declined"
  ) {
    return null;
  }
  const explicit = viewedImagePreviewPath(item.viewedImagePath);
  if (explicit !== undefined) return explicit;
  const isRead = toolGroupAction(toolEntry(item)) === "read" || item.toolName === "view_image";
  if (!isRead) return null;
  const candidate = collectToolFilePaths(item.input)[0];
  return viewedImagePreviewPath(candidate) ?? null;
}

export function resolveWorkStepViewedImage(
  item: OrchestrationV2TurnItem,
  input: {
    readonly external: boolean;
    readonly threadId: ThreadId;
    readonly workspaceRoot: string | null;
  },
): WorkStepViewedImage | null {
  const path = workStepViewedImagePath(item, { external: input.external });
  if (path === null) return null;
  const asset = resolveViewedImageAsset(path, {
    threadId: input.threadId,
    workspaceRoot: input.workspaceRoot,
  });
  return asset === null ? null : { path, asset };
}

export function workStepOutputImages(
  item: OrchestrationV2TurnItem,
  source: { readonly threadId: ThreadId; readonly itemId: TurnItemId },
  options?: { readonly external?: boolean; readonly hasViewedImage?: boolean },
): ReadonlyArray<WorkStepOutputImage> {
  if (options?.external || options?.hasViewedImage || item.type !== "dynamic_tool") return [];
  const resources = turnItemOutputImages(item);
  if (resources.length === 0) return [];
  const metadata = toolOutputImages(item.output);
  return resources.map((resource, index) => {
    const mimeType = metadata[index]?.mimeType ?? "image/png";
    const extension = fileIconPathForMimeType("image.png", mimeType).split(".").at(-1) ?? "png";
    return {
      resource: {
        ...resource,
        threadId: source.threadId,
        itemId: source.itemId,
      },
      name: `image-${resource.index + 1}.${extension}`,
      mimeType,
    };
  });
}

export function workStepHasImages(
  item: OrchestrationV2TurnItem,
  input: {
    readonly external: boolean;
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
    readonly workspaceRoot: string | null;
  },
): boolean {
  if (input.external || item.type !== "dynamic_tool") return false;
  return (
    resolveWorkStepViewedImage(item, input) !== null ||
    workStepOutputImages(item, { threadId: input.threadId, itemId: input.itemId }).length > 0
  );
}

/** Whether a tool call argument names the viewed image path, so tapping it opens the viewer. */
export function isViewedImagePathArgument(
  key: string,
  text: string,
  viewedImagePath: string,
): boolean {
  if (!PATH_ARGUMENT_KEYS.has(key)) return false;
  const candidate = viewedImagePreviewPath(text);
  if (candidate === undefined) return false;
  if (candidate === viewedImagePath) return true;
  const normalized = candidate.replace(/^\.\//, "");
  return normalized.length > 0 && viewedImagePath.endsWith(`/${normalized}`);
}

/**
 * Which fallback note to show when a tool or command has no text output. Suppresses "No output."
 * (and fetch placeholders) once the step already renders an image.
 */
export function workStepOutputNoteKind(input: {
  readonly text: string | null;
  readonly hasMedia: boolean;
  readonly fetches: boolean;
  readonly fetched: boolean;
  readonly hasResponse: boolean;
  readonly error: string | null;
  readonly live: boolean;
}): WorkStepOutputNoteKind | null {
  if (input.text || input.hasMedia) return null;
  if (input.error) return "error";
  if (input.fetches && !input.fetched) return input.hasResponse ? "unavailable" : "loading";
  return input.live ? "no-output-yet" : "no-output";
}
