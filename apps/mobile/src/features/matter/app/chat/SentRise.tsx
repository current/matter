import { chatLiftEase } from "@t3tools/client-runtime/matter/chat-scroll";
import { useLayoutEffect, useState, type ReactNode } from "react";
import Animated, {
  makeMutable,
  ReduceMotion,
  runOnUI,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { movesToRest } from "../ui/restsBy";
import { withSteadyClock } from "../ui/steadyClock";

/** How long a sent message takes to rise from the composer to its place, as in Messages. */
export const SENT_RISE_MS = 290;

/**
 * A sent message rises from the composer, as in Messages. Below a full page the list's scroll does
 * it: the row joins behind the composer and the lift carries it. On a page with room to spare it
 * lands higher, so it starts that far down. It is drawn from its first frame and only its place
 * moves: Reanimated's `entering` keeps a view hidden until its first step, for good if that is lost.
 */
export function SentRise(props: {
  readonly rises: boolean;
  /** How far the page's end stands under the chat's: negative with room to spare. */
  readonly fromEnd: SharedValue<number>;
  readonly children: ReactNode;
}) {
  const [below] = useState(() => makeMutable(props.rises ? Math.max(0, -props.fromEnd.get()) : 0));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the rise on the UI thread with the commit that mounts the row
  useLayoutEffect(() => {
    runOnUI(() => {
      "worklet";
      movesToRest(
        below,
        withSteadyClock(
          withTiming(0, {
            duration: SENT_RISE_MS,
            easing: chatLiftEase,
            reduceMotion: ReduceMotion.Never,
          }),
          undefined,
          0,
          true,
        ),
      );
    })();
  }, [below]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: below.get() }] }));
  return (
    <Animated.View collapsable={false} style={style}>
      {props.children}
    </Animated.View>
  );
}
