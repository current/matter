import { MATTER_DIFF_COUNTS_CSS } from "~/lib/matterDiffContrast.matter";

// Under Native Mac a review comment's file header sits on its popover's text edges: Pierre's
// padding, minimum height and code fill live in its shadow root, which only injected CSS reaches.
// Its code rounds like the popover's code blocks (the 8px tail cut as on the host), and its counts
// take the diff inks. Elsewhere upstream's header stays.
export const MATTER_DIFF_HEADER_INLINE_CSS =
  ":host-context(html[data-matter-native]),:host-context(html[data-matter-native]) [data-diffs-header=default]{background-color:transparent}:host-context(html[data-matter-native]) [data-diffs-header=default]{min-height:0;padding:0}:host-context(html[data-matter-native]) pre[data-diff]{clip-path:inset(0 0 8px round 8px)}" +
  MATTER_DIFF_COUNTS_CSS;
