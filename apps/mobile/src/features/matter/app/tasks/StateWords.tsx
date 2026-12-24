import type { ReactNode } from "react";

import { useOrchestrateNeedsInk } from "../orchestrate/OrchestrateMark";
import { MText, type MTextProps } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

export type StateTone = "running" | "needs" | "failed" | "done" | "quiet";

const DOT = {
  running: MatterColors.green,
  needs: MatterColors.orange,
  failed: MatterColors.red,
  done: MatterColors.green,
  quiet: MatterColors.tertiaryLabel,
} as const;

/**
 * A state as the Mac's chips say it: a dot in the state's colour, then quiet words, in the amber
 * ink only when it waits on you. It is text, so it sits inside a line of other words and wraps.
 */
export function StateWords(props: {
  readonly tone: StateTone;
  readonly variant?: MTextProps["variant"];
  readonly children: ReactNode;
}) {
  const needsInk = useOrchestrateNeedsInk();
  return (
    <MText
      variant={props.variant ?? "subheadline"}
      color="secondaryInk"
      style={props.tone === "needs" ? { color: needsInk } : null}
    >
      <MText
        variant={props.variant ?? "subheadline"}
        style={{ fontSize: 9, letterSpacing: 0, color: DOT[props.tone] }}
      >
        {"\u25cf\u00a0\u00a0"}
      </MText>
      {props.children}
    </MText>
  );
}
