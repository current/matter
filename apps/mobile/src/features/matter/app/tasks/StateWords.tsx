import type { ReactNode } from "react";

import { MATTER_STATE_COLOR } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

export type StateTone = "running" | "needs" | "failed" | "done" | "quiet";

const DOT = {
  running: MATTER_STATE_COLOR.running,
  needs: MATTER_STATE_COLOR.needs,
  failed: MATTER_STATE_COLOR.failed,
  done: MatterColors.green,
  quiet: MatterColors.tertiaryLabel,
} as const;

/**
 * A state as the Mac's chips say it: a dot in the state's colour, then quiet words, in the amber
 * ink only when it waits on you. It is text where `MStateMark` is a view, so it sits inside a line
 * two of other words and wraps with them.
 */
export function StateWords(props: { readonly tone: StateTone; readonly children: ReactNode }) {
  return (
    <MText variant="rowDetail" color={props.tone === "needs" ? "needsInk" : "secondaryLabel"}>
      <MText variant="rowDetail" style={{ fontSize: 9, letterSpacing: 0, color: DOT[props.tone] }}>
        {"\u25cf\u00a0\u00a0"}
      </MText>
      {props.children}
    </MText>
  );
}
