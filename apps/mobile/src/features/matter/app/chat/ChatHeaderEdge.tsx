import { useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { requireNativeView, requireOptionalNativeModule } from "expo";
import { createContext, use } from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ViewProps,
} from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useChatGround } from "./chatColors";
import {
  chatHeaderEdgeFallbackGradient,
  chatHeaderTitleVeil,
  railTitleTop,
  TITLE_HEIGHT,
  resolveChatHeaderEdgeHeight,
} from "./chatHeaderEdgeMetrics";
import { ChatEndContext } from "./ChatMotionHeight";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { ChatTile } from "../drawer/DrawerRows";
import { ProjectFace } from "../drawer/ProjectFace";
import { MSymbol } from "../ui/MSymbol";
import { useLayoutMargin } from "../ui/tokens";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { GlassLayer } from "../ui/GlassMaterial";
import { MText } from "../ui/MText";
import { useChatBarInset } from "./useChatBarInset";
import { RAIL_BLEED } from "../navigation/PageSlideLayout";
import { PageContentWidthContext, ShellChromeContext } from "../navigation/shellChrome";
import { useHomeNavigation } from "../navigation/homeNavigation";

interface NativeTopEdgeBlurProps extends ViewProps {
  readonly appearance: "light" | "dark";
  readonly groundColor: string;
  /** Blurs the words with no sharp copy under them. */
  readonly deep: boolean;
}

function resolveTopEdgeBlur() {
  try {
    const module = requireOptionalNativeModule<{
      readonly ViewPrototypes?: { readonly T3NativeControls_TopEdgeBlur?: unknown };
    }>("T3NativeControls");
    if (!module?.ViewPrototypes?.T3NativeControls_TopEdgeBlur) return null;
    return requireNativeView<NativeTopEdgeBlurProps>("T3NativeControls", "TopEdgeBlur");
  } catch {
    return null;
  }
}

const NativeTopEdgeBlur = Platform.OS === "ios" ? resolveTopEdgeBlur() : null;

export function useSideStatusBar() {
  const edge = useNativeLayoutMetrics()?.verticalBarEdge;
  return edge === "left" || edge === "right";
}

// The split shell draws and measures the bot capsule outside the chat stack.
export const BotTitleHeightContext = createContext<number | null>(null);

export function RailChatTitle(props: {
  onHeight: (height: number) => void;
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
  const end = use(ChatEndContext);
  const hidden = useSharedValue(false);
  const travel = useSharedValue(0);
  const margin = useLayoutMargin();
  const top = railTitleTop(useChatBarInset());
  const split = use(ShellChromeContext)?.sidebarFold != null;
  const slide = use(PageContentWidthContext);
  // Keep the title's layout origin fixed through React commits, including rapid reversals.
  const edge = slide?.contentEdge;
  const sidebarWidth = slide?.openPaneWidth == null ? 0 : slide.shellWidth - slide.openPaneWidth;
  const centred = useHomeNavigation() || split;
  useAnimatedReaction(
    () => ({
      y: Math.max(0, end?.scrollY.get() ?? 0),
      pinned: end?.pinned.get() ?? true,
      dragging: dragging.get(),
      momentum: momentum.get(),
      rising: end?.lifting.get() ?? false,
    }),
    (next, previous) => {
      if (reader || next.rising) hidden.set(false);
      if (reader || next.rising || !previous || (next.pinned && previous.pinned)) {
        travel.set(0);
        return;
      }
      const delta = next.y - previous.y;
      if (!next.dragging && !next.momentum) {
        if (previous.momentum || delta !== 0) travel.set(0);
        return;
      }
      const distance = next.dragging && !previous.dragging ? 0 : travel.get();
      // Momentum can finish a drag, but a spring back from an edge cannot reverse it.
      if (!next.dragging && distance * delta <= 0) return;
      const moved = distance * delta < 0 ? delta : distance + delta;
      travel.set(moved);
      if (Math.abs(moved) >= 8) hidden.set(moved > 0);
    },
  );
  // Keep timing out of the transform array so it cannot defer the horizontal update.
  const lift = useDerivedValue(() => {
    const hide = !reader && hidden.get();
    return withTiming(hide ? -top - 64 : 0, { duration: hide ? 145 : 185 });
  });
  const motion = useAnimatedStyle(() => ({
    transform: [
      { translateX: split && edge ? (sidebarWidth - edge.get()) / 2 : 0 },
      { translateY: lift.get() },
    ],
  }));
  if (!shell?.title) return <ChatHeaderEdge height={top + TITLE_HEIGHT} />;
  return (
    <>
      <ChatHeaderEdge height={top + TITLE_HEIGHT} />
      <Animated.View
        pointerEvents="box-none"
        onLayout={(event) => props.onHeight(Math.ceil(event.nativeEvent.layout.height))}
        style={[
          centred ? styles.centred : styles.title,
          split && edge && slide?.openPaneWidth != null
            ? { top, width: slide.openPaneWidth, left: 0 }
            : centred
              ? { top, left: margin, right: margin }
              : { top, left: margin },
          motion,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shell.title}
          hitSlop={4}
          style={
            split && slide?.openPaneWidth != null
              ? { maxWidth: slide.openPaneWidth * 0.7 }
              : centred
                ? styles.centredTitle
                : undefined
          }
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
          <GlassLayer radius={22} lightTint={0.62}>
            <View style={styles.row}>
              {centred ? (
                <ProjectFace project={project ?? undefined} size={25} />
              ) : (
                <ChatTile project={project ?? undefined} size={25} />
              )}
              <MText
                variant="subheadline"
                weight={centred ? undefined : "600"}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                style={{ flexShrink: 1 }}
              >
                {shell.title}
              </MText>
              {centred ? null : (
                <MSymbol name="chevron.right" size={10} weight="semibold" color="secondaryInk" />
              )}
            </View>
          </GlassLayer>
        </Pressable>
      </Animated.View>
    </>
  );
}

/**
 * Progressive top edge blur behind the chat's floating bar and title pills, matching iOS 26/27's
 * soft scroll-edge effect while keeping `ChatTranscript`'s bottom-anchored scroll view intact.
 */
export function ChatHeaderEdge(props: {
  /**
   * The height to cover behind a title that floats on its own glass. Without it the edge covers the
   * bar, whose title and subtitle stand straight on the chat.
   */
  readonly height?: number;
}) {
  const ground = useChatGround();
  const appearance = useColorScheme() === "dark" ? "dark" : "light";
  const bar = useChatBarInset();
  const slide = use(PageContentWidthContext);
  const totalHeight = resolveChatHeaderEdgeHeight(props.height ?? bar);
  if (totalHeight <= 0) return null;
  // A gesture may move the edge before React commits a new page width.
  const extra = slide?.openPaneWidth != null ? slide.shellWidth - slide.width + RAIL_BLEED : 0;
  const edgeStyle = [styles.edge, { height: totalHeight }, extra > 0 ? { right: -extra } : null];
  if (NativeTopEdgeBlur !== null) {
    const blur = (
      <NativeTopEdgeBlur
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        appearance={appearance}
        groundColor={ground.hex}
        deep
        style={edgeStyle}
      />
    );
    if (props.height !== undefined) return blur;
    return (
      <>
        {blur}
        <View
          pointerEvents="none"
          style={[
            ...edgeStyle,
            { experimental_backgroundImage: chatHeaderTitleVeil(ground.rgb, bar) },
          ]}
        />
      </>
    );
  }
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        ...edgeStyle,
        {
          experimental_backgroundImage: chatHeaderEdgeFallbackGradient(ground.rgb, appearance),
        },
      ]}
    />
  );
}

const styles = StyleSheet.create({
  title: { position: "absolute", maxWidth: "75%" },
  centred: { position: "absolute", alignItems: "center" },
  centredTitle: { maxWidth: "75%" },
  row: {
    minHeight: TITLE_HEIGHT,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: "row",
    gap: 7,
    alignItems: "center",
  },
  edge: { position: "absolute", top: 0, left: 0, right: 0 },
});
