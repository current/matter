import {
  MATTER_MARK_PATH,
  MATTER_MARK_ASPECT,
  MATTER_MARK_VIEW_BOX,
} from "@t3tools/shared/matterMark";
import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg
      accessibilityLabel="Matter"
      height={props.height}
      width={props.height * MATTER_MARK_ASPECT}
      viewBox={MATTER_MARK_VIEW_BOX}
    >
      <ThemedPath
        d={MATTER_MARK_PATH}
        fillRule="evenodd"
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
      />
    </Svg>
  );
}
