import type { PullRequestLabel } from "@t3tools/contracts";

import { pullRequestLabelColor } from "../../../pull-requests/pullRequestList";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

/**
 * The host's labels as Files shows tags: a dot in the label's colour before its name, inline with
 * the words around it. A row has room for the first and how many follow.
 */
export function PullRequestTags(props: { readonly labels: readonly PullRequestLabel[] }) {
  const [first] = props.labels;
  if (first === undefined) return null;
  const rest = props.labels.length - 1;
  return (
    <>
      {"\u00a0· "}
      <PullRequestTagDot color={first.color} />
      {first.name}
      {rest > 0 ? `\u00a0+${rest}` : null}
    </>
  );
}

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
