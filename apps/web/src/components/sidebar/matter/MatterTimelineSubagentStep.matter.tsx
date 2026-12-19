/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from matter/timeline-sidebar.css, which loads outside Tailwind. */
import { MatterLiveText } from "../../matter/MatterLiveText";

/** A subagent row's step: swaps and glints as `MatterLiveText` does. */
export function MatterSubagentStepText(props: {
  readonly text: string;
  readonly live: boolean;
  readonly tone: string;
  readonly hold?: boolean;
}) {
  return (
    <MatterLiveText
      className="mts-step"
      text={props.text}
      live={props.live}
      hold={props.hold === true}
      data-tone={props.tone}
      aria-hidden
    />
  );
}
