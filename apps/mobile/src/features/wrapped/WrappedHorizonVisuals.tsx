import { WRAPPED_START as START } from "@t3tools/client-runtime/state/wrapped";
import {
  MATTER_MARK_ASPECT,
  MATTER_MARK_PATH,
  MATTER_MARK_VIEW_BOX,
} from "@t3tools/shared/matterMark";
import { View } from "react-native";
import Svg, { Defs, G, LinearGradient, Mask, Path, Rect, Stop } from "react-native-svg";

/** Matter’s mark on its own reflection, as tall as the T3 was. */
export function T3Reflection({ width }: { readonly width: number }) {
  const height = Math.min(181, Math.round(width * 0.4465));
  const mark = Math.round(height * MATTER_MARK_ASPECT);
  const depth = Math.round(height * 0.86);
  return (
    <View>
      <View style={{ paddingHorizontal: 24 }}>
        <Svg width={mark} height={height} viewBox={MATTER_MARK_VIEW_BOX}>
          <Path d={MATTER_MARK_PATH} fillRule="evenodd" fill={START.accent} />
        </Svg>
      </View>
      <View
        style={{
          borderTopWidth: 3,
          borderTopColor: START.accent,
          experimental_backgroundImage: `linear-gradient(${START.water}, ${START.bg} 85%)`,
          paddingHorizontal: 24,
          height: depth,
          overflow: "hidden",
        }}
      >
        <Svg width={mark} height={height} viewBox={MATTER_MARK_VIEW_BOX}>
          <Defs>
            <LinearGradient id="depth" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#fff" stopOpacity="0.42" />
              <Stop offset="0.72" stopColor="#fff" stopOpacity="0" />
            </LinearGradient>
            <Mask id="fade">
              <Rect x="0" y="0" width="648" height="712" fill="url(#depth)" />
            </Mask>
          </Defs>
          <G mask="url(#fade)">
            <Path
              d={MATTER_MARK_PATH}
              fillRule="evenodd"
              fill={START.accent}
              transform="translate(0, 712) scale(1, -1)"
            />
          </G>
        </Svg>
      </View>
    </View>
  );
}
