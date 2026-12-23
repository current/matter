import { requireNativeView, requireOptionalNativeModule } from "expo";
import { View, type ViewProps } from "react-native";

import type {
  VoiceOrbState,
  VoiceOrbStyle,
} from "../../../../../../../matter/voice-assistant/voiceOrbState";

interface NativeOrbProps extends ViewProps {
  readonly orbStyle: VoiceOrbStyle;
  readonly orbState: VoiceOrbState;
  readonly still: boolean;
  readonly sphereDiameter: number;
}

// The orb draws with Metal in the voice runtime's module and reads the voice levels there, so it
// moves with your voice on its own frame clock and never waits on JavaScript.
const NativeOrb =
  requireOptionalNativeModule("T3VoiceRuntime") === null
    ? null
    : requireNativeView<NativeOrbProps>("T3VoiceRuntime");

/**
 * Voice Mode's orb. `size` is the box it may draw in (halo and swell included); the sphere takes
 * `size / ORB_MARGIN` of it (less for Glass marble's wide glow). Hidden from VoiceOver: the state label beside it says the same.
 */
export function VoiceOrb(props: {
  readonly style: VoiceOrbStyle;
  readonly state: VoiceOrbState;
  readonly size: number;
  readonly still?: boolean;
}) {
  // The wave runs wider than the others' square, over the same room.
  const spill =
    props.style === "siri-wave"
      ? Math.round((props.size * (props.size >= 64 && props.size < 160 ? 0.75 : 0.3)) / 2)
      : 0;
  const box = {
    width: props.size + 2 * spill,
    height: props.size,
    marginHorizontal: -spill,
  };
  if (!NativeOrb) return <View style={box} />;
  return (
    <NativeOrb
      orbStyle={props.style}
      orbState={props.state}
      still={props.still === true}
      sphereDiameter={Math.round(props.size / orbMargin(props.style))}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      // Paused reads as the same orb, faded and still, never as Muted's grey.
      style={[box, props.still === true ? { opacity: 0.6 } : null]}
    />
  );
}

/** The box around the sphere leaves room for the speaking halo and the hearing swell. */
export const ORB_MARGIN = 1.45;

// Glass marble's glow reaches 1.93 sphere diameters, so its sphere sits smaller in the same box.
const orbMargin = (style: VoiceOrbStyle) => (style === "glass-marble" ? 1.95 : ORB_MARGIN);
