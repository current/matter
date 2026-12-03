import type { ScopedThreadRef } from "@t3tools/contracts";
import { StyleSheet, View, useColorScheme, type LayoutChangeEvent } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";

import { AiStatusRow } from "./cards/AiStatusRow";
import { CHAT_GROUND_RGB } from "./chatColors";

/**
 * The AI status row, pinned just above the composer rather than drawn as the list's last row.
 * The list places its rows from JS a few frames after they change size, so a status row inside
 * it blinked out or slid under the composer whenever a row arrived or grew; here it holds still
 * while the transcript moves behind it, and the list keeps a lane of the same height free.
 */
export function ChatStatusLane(props: {
  readonly thread: ScopedThreadRef;
  /** The composer's height over the list's end. */
  readonly inset: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly margin: number;
  readonly columnWidth: number;
  readonly onMeasure: (height: number) => void;
}) {
  const page = useColorScheme() === "dark" ? CHAT_GROUND_RGB.dark : CHAT_GROUND_RGB.light;
  const above = useAnimatedStyle(() => ({ bottom: props.inset.value }));
  const measure = (event: LayoutChangeEvent) => props.onMeasure(event.nativeEvent.layout.height);
  return (
    <KeyboardStickyView
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      offset={{ closed: 0, opened: props.keyboardOffset }}
    >
      <Animated.View pointerEvents="none" style={[styles.lane, above]}>
        {/* Text scrolled up behind the row fades out under it, as it does behind the composer. */}
        <View
          style={[
            styles.backdrop,
            {
              experimental_backgroundImage: `linear-gradient(to bottom, rgba(${page}, 0) 0%, rgba(${page}, 0.96) 16%, rgb(${page}) 26%)`,
            },
          ]}
        />
        <View style={{ paddingHorizontal: props.margin }}>
          <View style={[styles.column, { width: props.columnWidth }]} onLayout={measure}>
            <AiStatusRow thread={props.thread} />
          </View>
        </View>
      </Animated.View>
    </KeyboardStickyView>
  );
}

const styles = StyleSheet.create({
  lane: { position: "absolute", left: 0, right: 0 },
  backdrop: { ...StyleSheet.absoluteFill },
  column: { alignSelf: "center", paddingBottom: 4 },
});
