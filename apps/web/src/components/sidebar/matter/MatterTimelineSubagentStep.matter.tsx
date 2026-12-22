/* oxlint-disable shadcn/no-unknown-classes -- the `mts-*` classes come from matter/timeline-sidebar.css, which loads outside Tailwind. */
import { MatterStatusText } from "../../matter/MatterStatusText";

/** A subagent row's step: changes in place and glints as `MatterStatusText` does. */
export function MatterSubagentStepText(props: {
  readonly text: string;
  readonly live: boolean;
  readonly tone: string;
  readonly hold?: boolean;
}) {
  return (
    <MatterStatusText
      className="mts-step"
      text={props.text}
      live={props.live}
      hold={props.hold === true}
      band
      data-tone={props.tone}
    />
  );
}
