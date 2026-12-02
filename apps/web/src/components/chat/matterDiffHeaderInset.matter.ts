import { MATTER_DIFF_COUNTS_CSS } from "~/lib/matterDiffContrast.matter";

// Under Native Mac a review comment's file header sits on its popover's text edges like the rows
// around it: Pierre's 16px inline padding, 44px minimum height and code fill (on the host and the
// header) live in its shadow root, which only CSS injected there can reach. Elsewhere upstream's
// header stays. Its counts take the diff inks like every other diff header's.
export const MATTER_DIFF_HEADER_INLINE_CSS =
  ":host-context(html[data-matter-native]),:host-context(html[data-matter-native]) [data-diffs-header=default]{background-color:transparent}:host-context(html[data-matter-native]) [data-diffs-header=default]{min-height:0;padding:0}" +
  MATTER_DIFF_COUNTS_CSS;
