import type { ColorValue } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

/** The flat Duo's landscape toggle: a window whose sidebar fills in while it shows. */
export function StageSidebarGlyph(props: { readonly open: boolean; readonly color: ColorValue }) {
  return (
    <Svg width={19.4} height={15.8} viewBox="0 0 19.4 15.8" accessible={false}>
      <Rect
        x={0.9}
        y={0.9}
        width={17.6}
        height={14}
        rx={1.6}
        fill="none"
        stroke={props.color}
        strokeWidth={1.8}
      />
      <Path d={props.open ? "M1 1h5.2v13.8H1z" : "M4.4 1h1.8v13.8H4.4z"} fill={props.color} />
    </Svg>
  );
}
