import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { JUMP_LIFT } from "./ChatLiveLine";
import { matterSpring, useMatterMotion } from "./chatMotion";
import { JumpToLatestButton } from "./JumpToLatestButton";

/** Its gap to the composer or the work capsule while no line shows. */
const REST_GAP = 8;

/**
 * The jump pill of a chat's dock. It stands in the working line's room while that is empty, and
 * rises over the line and everything above it, past the fade, once there is one.
 */
export function DockJump(props: {
  readonly pill: ChatScrollState["pill"];
  readonly onPress: () => void;
  readonly compact: boolean;
  /** Whether the line's room is taken. */
  readonly over: boolean;
  readonly room: number;
  /** What stands in the dock over the line's room. */
  readonly above: SharedValue<number>;
}) {
  const { over, room, above } = props;
  const { reduced } = useMatterMotion();
  const raised = useSharedValue(over ? 1 : 0);
  const shown = props.pill !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the pill's place on the UI thread as the line comes or goes; unseen, it is there already
  useEffect(() => {
    raised.set(shown ? matterSpring(over ? 1 : 0, reduced) : over ? 1 : 0);
  }, [over, raised, reduced, shown]);
  const place = useAnimatedStyle(() => {
    const top = room + above.get() + JUMP_LIFT;
    return { transform: [{ translateY: -(REST_GAP + raised.get() * (top - REST_GAP)) }] };
  });
  return (
    <Animated.View pointerEvents="box-none" style={[styles.jump, place]}>
      <JumpToLatestButton pill={props.pill} onPress={props.onPress} compact={props.compact} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  jump: { position: "absolute", bottom: 0, alignSelf: "center" },
});
