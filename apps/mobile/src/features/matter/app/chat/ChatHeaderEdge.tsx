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
import Animated, { useAnimatedStyle } from "react-native-reanimated";
import { useChatGround } from "./chatColors";
import {
  chatHeaderEdgeFallbackGradient,
  chatHeaderTitleVeil,
  railTitleTop,
  TITLE_HEIGHT,
  resolveChatHeaderEdgeHeight,
} from "./chatHeaderEdgeMetrics";
import { useProject, useQuietThreadShell } from "../../../../state/entities";
import { scopedThreadKey } from "../../../../lib/scopedEntities";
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

/**
 * With every item in the Duo's side bar UIKit reports the page's empty top bar in some openings and
 * not in others, which moved the title 24pt from one to the next: a phone's page never counts it.
 */
export const FOLDED_BAR = 0;

// The split shell draws and measures the bot capsule outside the chat stack.
export const BotTitleHeightContext = createContext<number | null>(null);

export function RailChatTitle(props: {
  onHeight: (height: number) => void;
  thread: ScopedThreadRef;
}) {
  const { thread } = props;
  const shell = useQuietThreadShell(thread);
  const project = useProject(
    shell?.projectId == null
      ? null
      : { environmentId: thread.environmentId, projectId: shell.projectId },
  );
  const navigation = useNavigation();
  const margin = useLayoutMargin();
  const split = use(ShellChromeContext)?.sidebarFold != null;
  const bar = useChatBarInset();
  const top = railTitleTop(split ? bar : FOLDED_BAR);
  const slide = use(PageContentWidthContext);
  // Keep the title's layout origin fixed through React commits, including rapid reversals.
  const edge = slide?.contentEdge;
  const sidebarWidth = slide?.openPaneWidth == null ? 0 : slide.shellWidth - slide.openPaneWidth;
  const centred = useHomeNavigation() || split;
  const slideStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: split && edge ? (sidebarWidth - edge.get()) / 2 : 0 }],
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
            : { top, left: margin, right: margin },
          slideStyle,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={shell.title}
          hitSlop={4}
          style={
            split && slide?.openPaneWidth != null
              ? { maxWidth: slide.openPaneWidth - 2 * margin }
              : styles.wholeTitle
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
                <ProjectFace project={project ?? undefined} size={25} />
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
  /** The flat Duo's bot stage: its blur alone. */
  readonly bare?: boolean;
}) {
  const ground = useChatGround();
  const appearance = useColorScheme() === "dark" ? "dark" : "light";
  const bar = useChatBarInset();
  const slide = use(PageContentWidthContext);
  const sideBar = useSideStatusBar();
  const held = props.height ?? bar;
  const totalHeight = resolveChatHeaderEdgeHeight(held);
  if (totalHeight <= 0) return null;
  // A gesture may move the edge before React commits a new page width.
  const extra = slide?.openPaneWidth != null ? slide.shellWidth - slide.width + RAIL_BLEED : 0;
  // Beside the Duo's bar the edge runs under it, or words blurred by it would end on a hard line.
  const reach = sideBar && slide?.openPaneWidth == null ? RAIL_BLEED : 0;
  const edgeStyle = [
    styles.edge,
    { height: totalHeight, left: -reach, right: -Math.max(extra, reach) },
  ];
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
    if (props.bare) return blur;
    // UIKit's dark blur greys a black page wherever something light passes under it, right across the
    // screen. There the chat only dissolves into the page, as it does over the composer.
    const dark = appearance === "dark";
    return (
      <>
        {dark ? null : blur}
        <View
          pointerEvents="none"
          style={[
            ...edgeStyle,
            { experimental_backgroundImage: chatHeaderTitleVeil(ground.rgb, held, dark) },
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
  title: { position: "absolute", alignItems: "flex-start" },
  centred: { position: "absolute", alignItems: "center" },
  wholeTitle: { maxWidth: "100%" },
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
