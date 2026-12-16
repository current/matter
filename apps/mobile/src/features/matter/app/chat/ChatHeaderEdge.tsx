import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { ChatTile } from "../drawer/DrawerRows";
import { MSymbol } from "../ui/MSymbol";
import { useLayoutMargin } from "../ui/tokens";
import { BlurView } from "expo-blur";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { GlassLayer } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { useBarInset } from "../../../../components/ui/useBarInset";
import { IOS_NAV_BAR_HEIGHT } from "../../../../lib/layoutMetrics";

export function useSideStatusBar() {
  const edge = useNativeLayoutMetrics()?.verticalBarEdge;
  return edge === "left" || edge === "right";
}

export function RailChatTitle(props: {
  thread: ScopedThreadRef;
  dragging: SharedValue<boolean>;
  momentum: SharedValue<boolean>;
}) {
  const { thread, dragging, momentum } = props;
  const shell = useQuietThreadShell(thread);
  const project = useProject(
    shell?.projectId == null
      ? null
      : { environmentId: thread.environmentId, projectId: shell.projectId },
  );
  const navigation = useNavigation();
  const reader = useScreenReaderEnabled();
  const keyboard = useKeyboardState((state) => state.isVisible);
  const margin = useLayoutMargin();
  const top = Math.max(14, useBarInset() - IOS_NAV_BAR_HEIGHT);
  const motion = useAnimatedStyle(() => {
    const hide = !reader && (dragging.get() || momentum.get());
    return {
      transform: [
        {
          translateY: hide
            ? withTiming(-top - 64, { duration: 145 })
            : withDelay(330, withTiming(0, { duration: 185 })),
        },
      ],
    };
  });
  if (!shell?.title || (keyboard && !reader)) return null;
  return (
    <Animated.View style={[styles.title, { top, left: margin }, motion]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={shell.title}
        hitSlop={4}
        onPress={() => {
          Keyboard.dismiss();
          navigation.navigate(
            ...([
              "ThreadSettingsSheet",
              { ...thread, draftKey: scopedThreadKey(thread.environmentId, thread.threadId) },
            ] as never),
          );
        }}
      >
        <GlassLayer radius={19}>
          <View style={styles.row}>
            <ChatTile project={project ?? undefined} size={25} />
            <MText
              variant="subheadline"
              weight="600"
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
              style={{ flexShrink: 1 }}
            >
              {shell.title}
            </MText>
            <MSymbol name="chevron.right" size={10} weight="semibold" color="secondaryInk" />
          </View>
        </GlassLayer>
      </Pressable>
    </Animated.View>
  );
}

/** Keep contrast behind the title and clock without washing out the next line of text. */
export function ChatHeaderEdge(props: { readonly statusOnly?: boolean }) {
  const bar = useBarInset();
  const height = props.statusOnly ? bar - IOS_NAV_BAR_HEIGHT : bar;
  if (height <= 0) return null;
  return (
    <BlurView
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      tint="systemThinMaterial"
      style={[styles.edge, { height }]}
    />
  );
}

const styles = StyleSheet.create({
  title: { position: "absolute", maxWidth: "75%" },
  row: {
    minHeight: 38,
    paddingLeft: 6,
    paddingRight: 12,
    flexDirection: "row",
    gap: 7,
    alignItems: "center",
  },
  edge: { position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" },
});
