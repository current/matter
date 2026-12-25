import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { StyleSheet } from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { animateComposerValue } from "../composer/composerMotion";
import { MatterSpace } from "../ui/tokens";
import { useMatterMotion } from "./chatMotion";
import { CHAT_BAND } from "./ChatLiveLine";
import { SIDE_CHAT_PAD } from "./ChatWorkPill";
import { JUMP_GAP } from "./DockGround";
import { DOCK_ARROW } from "./dockKeyboard";
import { COMPACT_DISC, JumpToLatestButton } from "./JumpToLatestButton";

/**
 * The jump pill of a chat's dock. It stands in the working line's row, whose line steps aside for
 * it; in a dock without that row it stands on top of everything there. As the keyboard takes a
 * short page it closes to a round arrow at the end of the one row left over the message box.
 */
export function DockJump(props: {
  readonly pill: ChatScrollState["pill"];
  readonly onPress: () => void;
  readonly compact: boolean;
  /** The dock has no row for the line. */
  readonly rowless: boolean;
  /** What stands in the dock over the row's place. */
  readonly above: SharedValue<number>;
  /** How far the keyboard has come up on a short page. */
  readonly typing: SharedValue<number>;
  /** How much of the line's row makes way for the agents pill's, which the arrow then stands in. */
  readonly yields: SharedValue<number>;
  readonly row: SharedValue<{ readonly width: number; readonly height: number }>;
  readonly margin: number;
  readonly sideChats: boolean;
  /** The capsule whose row the arrow ends. */
  readonly capsule: number;
  /** That capsule comes down from over the line's row, rather than standing under it. */
  readonly over: boolean;
}) {
  const { rowless, above, typing, yields, row, margin, sideChats, capsule, over } = props;
  const size = props.compact ? COMPACT_DISC : MatterSpace.hit;
  const scale = Math.min(1, DOCK_ARROW.size / size);
  const { reduced } = useMatterMotion();
  // UIKit carries the pill to its place on the keyboard's own curve, but would redraw its glass at
  // the new width at once, so the words close on a spring of their own.
  const round = useSharedValue(0);
  useAnimatedReaction(
    () => typing.get(),
    (next, before) => {
      if (next !== before) round.set(before === null ? next : animateComposerValue(next, reduced));
    },
  );
  const place = useAnimatedStyle(() => {
    const at = typing.get();
    // Down from its own centre to the line's, or on to the pill's.
    const own = JUMP_GAP + size / 2;
    const toLine = own - (CHAT_BAND.gap + (row.get().height - CHAT_BAND.gap) / 2);
    const toPill = over
      ? own - (JUMP_GAP + capsule / 2)
      : own + capsule / 2 + (sideChats ? SIDE_CHAT_PAD : 0);
    return {
      transform: [
        { translateX: at * Math.max(0, row.get().width / 2 - margin - (size * scale) / 2) },
        {
          translateY: rowless ? -above.get() : at * (toLine + yields.get() * (toPill - toLine)),
        },
        { scale: 1 - at * (1 - scale) },
      ],
    };
  });
  return (
    <Animated.View pointerEvents="box-none" style={[styles.jump, place]}>
      <JumpToLatestButton
        pill={props.pill}
        onPress={props.onPress}
        compact={props.compact}
        round={round}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  jump: { position: "absolute", bottom: JUMP_GAP, alignSelf: "center" },
});
