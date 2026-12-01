import { useGT } from "gt-react";
import { CodeIcon } from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { openCanvasHandoff, useCanvasHandoffStore } from "./canvasHandoffStore";

/** The command palette's "Build in code" while an editor has one frame or layer selected. */
export function useCanvasHandoffPaletteItem(): CommandPaletteActionItem | null {
  const gt = useGT();
  const available = useCanvasHandoffStore((state) => state.available);
  if (!available) return null;
  return {
    kind: "action",
    value: "action:matter-design-build-in-code",
    searchTerms: [
      "build in code",
      "implement design",
      "handoff",
      "design to code",
      "matter design",
    ],
    title: gt("Build selected design in code"),
    icon: <CodeIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      openCanvasHandoff(available);
    },
  };
}
