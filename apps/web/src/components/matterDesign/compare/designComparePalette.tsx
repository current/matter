import type { useGT } from "gt-react";
import { Columns2Icon } from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import type { DesignCompareCandidate } from "./designCompareStore";

/** The palette's Compare with build, while a canvas has a linked frame selected. */
export function designComparePaletteItem(
  gt: ReturnType<typeof useGT>,
  candidate: DesignCompareCandidate,
): CommandPaletteActionItem {
  return {
    kind: "action",
    value: "action:matter-design-compare",
    searchTerms: ["compare", "build", "design", "overlay", "live page", "preview", "matter design"],
    title: gt("Compare {frame} with build", { frame: candidate.title }),
    icon: <Columns2Icon className={ITEM_ICON_CLASS} />,
    run: async () => candidate.start(),
  };
}
