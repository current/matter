import type { ReactNode } from "react";

import { MATTER_STATE_COLOR, type MatterState } from "./MStateMark";
import { MText, type MatterTextVariant } from "./MText";
import { MatterColors } from "./tokens";

const DOT_COLOR = {
  ...MATTER_STATE_COLOR,
  done: MatterColors.green,
  rest: MatterColors.tertiaryLabel,
} as const;

/**
 * A state in a line of words: its light, then what the caller says of it, in the needs ink only when
 * it waits on you. It is text where `MStateMark` is a view, so it wraps with the words around it and
 * VoiceOver reads those alone.
 */
export function MStateLine(props: {
  readonly state: MatterState | "done" | "rest";
  readonly variant?: MatterTextVariant;
  readonly children: ReactNode;
}) {
  const variant = props.variant ?? "rowDetail";
  return (
    <MText
      variant={variant}
      color={props.state === "needs" ? "needsInk" : "secondaryLabel"}
      accessibilityLabel={typeof props.children === "string" ? props.children : undefined}
    >
      {/* The system face, so the light is one size whatever the interface font. */}
      <MText
        variant={variant}
        style={{
          fontFamily: "System",
          fontSize: 9,
          letterSpacing: 0,
          color: DOT_COLOR[props.state],
        }}
      >
        {"\u25cf\u00a0\u00a0"}
      </MText>
      {props.children}
    </MText>
  );
}
