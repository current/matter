import { useLocale } from "gt-react-native";

import { MText } from "../ui/MText";

/** Lines added and removed, in the diff's green and red. The row around it speaks them. */
export function PullRequestCounts(props: {
  readonly additions: number;
  readonly deletions: number;
}) {
  const locale = useLocale();
  return (
    <MText variant="rowTime" color="runningInk">
      {`+${props.additions.toLocaleString(locale)}\u00a0`}
      <MText variant="rowTime" color="errorInk">
        {`\u2212${props.deletions.toLocaleString(locale)}`}
      </MText>
    </MText>
  );
}
