import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { JUMP_GAP } from "./DockGround";
import { JumpToLatestButton } from "./JumpToLatestButton";

/**
 * The jump pill of a chat's dock. It stands in the working line's row, whose line steps aside for
 * it; in a dock without that row it stands on top of everything there.
 */
export function DockJump(props: {
  readonly pill: ChatScrollState["pill"];
  readonly onPress: () => void;
  readonly compact: boolean;
  /** The dock has no row for the line. */
  readonly rowless: boolean;
  /** What stands in the dock over the row's place. */
  readonly above: SharedValue<number>;
}) {
  const { rowless, above } = props;
  const place = useAnimatedStyle(() => ({
    transform: [{ translateY: rowless ? -above.get() : 0 }],
  }));
  return (
    <Animated.View pointerEvents="box-none" style={[styles.jump, place]}>
      <JumpToLatestButton pill={props.pill} onPress={props.onPress} compact={props.compact} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  jump: { position: "absolute", bottom: JUMP_GAP, alignSelf: "center" },
});
