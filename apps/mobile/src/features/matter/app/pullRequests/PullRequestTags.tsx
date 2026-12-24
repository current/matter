import { pullRequestLabelColor } from "../../../pull-requests/pullRequestList";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

/** A label's colour as Files shows a tag's: a dot before its name. */
export function PullRequestTagDot(props: { readonly color: string | null }) {
  return (
    <MText
      variant="rowDetail"
      style={{
        fontSize: 10,
        letterSpacing: 0,
        color: pullRequestLabelColor(props.color) ?? MatterColors.tertiaryLabel,
      }}
    >
      {"\u25cf\u00a0"}
    </MText>
  );
}
