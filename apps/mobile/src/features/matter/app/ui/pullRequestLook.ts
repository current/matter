import type { MatterPullRequestState } from "@t3tools/client-runtime/matter/timeline-feed";

import type { MatterGlyphName } from "./matterGlyphs";
import type { MatterColorName } from "./tokens";

/** A pull request's glyph and ink by state, wherever one is named. */
export const PULL_REQUEST_LOOK = {
  open: { glyph: "pullRequests", ink: "runningInk" },
  draft: { glyph: "pullRequestDraft", ink: "secondaryLabel" },
  merged: { glyph: "pullRequestMerged", ink: "mergedInk" },
  closed: { glyph: "pullRequestClosed", ink: "errorInk" },
} as const satisfies Record<
  MatterPullRequestState,
  { readonly glyph: MatterGlyphName; readonly ink: MatterColorName }
>;
