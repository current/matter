import * as Schema from "effect/Schema";

import {
  PREVIEW_VIEWPORT_MAX_AREA,
  PREVIEW_VIEWPORT_MAX_DIMENSION,
  PREVIEW_VIEWPORT_MIN_DIMENSION,
} from "../preview.ts";

export const DESIGN_FRAME_LIVE_URL_MAX_LENGTH = 2048;

/** An http(s) URL with a host, or a route of the running app ("/settings", never "//host"). */
export function isDesignFrameLiveUrl(value: string): boolean {
  if (value.length === 0 || value.length > DESIGN_FRAME_LIVE_URL_MAX_LENGTH) return false;
  if (/\s/.test(value)) return false;
  if (value.startsWith("/")) return !value.startsWith("//");
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    return new URL(value).host.length > 0;
  } catch {
    return false;
  }
}

/** The page of the running app a frame is built as, for comparing the build with the design. */
export const DesignFrameLiveUrl = Schema.String.check(
  Schema.makeFilter(isDesignFrameLiveUrl, {
    expected: `an http(s) URL or a route starting with "/", at most ${DESIGN_FRAME_LIVE_URL_MAX_LENGTH} characters`,
  }),
);

/**
 * Where a frame's live page is: an absolute link as is, a route against the origin of `base`
 * (the preview tab's page). Null when a route has no http(s) page to resolve against.
 */
export function resolveDesignFrameLiveUrl(link: string, base: string | null): string | null {
  if (!link.startsWith("/")) return link;
  if (!base || !/^https?:\/\//i.test(base)) return null;
  try {
    return new URL(link, new URL(base).origin).href;
  } catch {
    return null;
  }
}

/** A hugging frame is a long page: the live page is compared at one screen of it. */
const HUG_COMPARE_HEIGHT = 1000;

/** The preview viewport a frame is compared at: its width, and its height unless it hugs. */
export function designCompareViewport(frame: {
  readonly width: number;
  readonly height: number;
  readonly heightMode?: "hug" | undefined;
}) {
  const clamp = (value: number) =>
    Math.min(PREVIEW_VIEWPORT_MAX_DIMENSION, Math.max(PREVIEW_VIEWPORT_MIN_DIMENSION, value));
  const width = clamp(frame.width);
  const height = clamp(
    frame.heightMode === "hug" ? Math.min(frame.height, HUG_COMPARE_HEIGHT) : frame.height,
  );
  return { width, height: Math.min(height, Math.floor(PREVIEW_VIEWPORT_MAX_AREA / width)) };
}
