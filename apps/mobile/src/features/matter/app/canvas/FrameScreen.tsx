import { HeaderHeightContext } from "@react-navigation/elements";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { designTokenModes } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { useDesignWork } from "../api/matterDesign";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { selectionHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MatterColors, useMatterTintFill } from "../ui/tokens";
import { designCommentCounts, designFramePins } from "./canvasPresentation";
import { DesignFrameViewer } from "./DesignFrameWebView";
import { designFrameMode, isDarkDesignMode } from "./designFrameHtml";
import type { MatterCanvasStackParamList } from "./routes";

const INLINE_BAR_HEIGHT = 54;

function useScreenReaderEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the system's VoiceOver setting
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (current) setEnabled(value);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setEnabled);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}

/**
 * One frame, read only: it opens fitted to the screen and zooms by pinch or double tap. Open
 * comments show as numbered pins; a long press on the frame starts a new one there.
 */
export function FrameScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterCanvasStackParamList>();
  const { params } = useMatterRoute<MatterCanvasStackParamList, "CanvasFrame">();
  const { work, error } = useDesignWork(params.environmentId, params.workId, 0);
  const page = work?.pages.find((item) => item.id === params.pageId);
  const frame = page?.frames.find((item) => item.id === params.frameId);
  const insets = useSafeAreaInsets();
  // The native stack doesn't report its bar's height; an inline bar is about this tall.
  const headerHeight = use(HeaderHeightContext) ?? insets.top + INLINE_BAR_HEIGHT;
  const tint = useMatterTintFill();
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Null follows the frame's own mode; picking one in the menu previews the frame in it.
  const [pickedMode, setPickedMode] = useState<string | null>(null);
  // A long press inside the WebView is out of VoiceOver's reach, so it gets a bar button.
  const screenReader = useScreenReaderEnabled();

  const modes = work ? designTokenModes(work) : [];
  const ownMode = work && page && frame ? designFrameMode(work, page, frame) : "light";
  const mode =
    pickedMode !== null && modes.some((item) => item.id === pickedMode) ? pickedMode : ownMode;
  const threads = page?.comments.filter((thread) => thread.frameId === params.frameId) ?? [];
  const counts = designCommentCounts(threads);
  const openComments = () =>
    navigation.navigate("CanvasComments", {
      environmentId: params.environmentId,
      workId: params.workId,
      title: params.title,
      frameId: params.frameId,
      frameTitle: frame?.title ?? params.frameTitle,
    });
  const addComment = (point: { readonly x: number; readonly y: number }) => {
    if (!page || !frame) return;
    selectionHaptic();
    navigation.navigate("CanvasComment", {
      kind: "new",
      environmentId: params.environmentId,
      workId: params.workId,
      title: params.title,
      pageId: page.id,
      frameId: frame.id,
      x: point.x,
      y: point.y,
    });
  };
  // Modes change nothing in a work without tokens.
  const showModes = modes.length > 1 && (work?.tokens?.length ?? 0) > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the mode menu and Comments are native bar items, set through the navigator's options
  useLayoutEffect(() => {
    const items: NativeStackHeaderItem[] = [];
    if (showModes)
      items.push({
        type: "menu",
        label: gt({ context: "menu of a design's color modes, like Light and Dark" })`Mode`,
        icon: { type: "sfSymbol", name: "circle.lefthalf.filled" },
        changesSelectionAsPrimaryAction: false,
        menu: {
          title: gt`Show In`,
          items: modes.map((item) => ({
            type: "action" as const,
            label: item.name,
            description: item.id === ownMode ? gt`This frame’s mode` : undefined,
            state: item.id === mode ? ("on" as const) : ("off" as const),
            onPress: () => {
              selectionHaptic();
              setPickedMode(item.id === ownMode ? null : item.id);
            },
          })),
        },
      });
    if (frame && screenReader)
      items.push({
        type: "button",
        label: gt`Add Comment`,
        icon: { type: "sfSymbol", name: "plus.bubble" },
        onPress: () =>
          addComment({ x: Math.round(frame.width / 2), y: Math.round(frame.height / 2) }),
      });
    if (frame)
      items.push({
        type: "button",
        label: gt({ context: "button that opens a design's comments" })`Comments`,
        icon: { type: "sfSymbol", name: "bubble.left.and.bubble.right" },
        accessibilityLabel:
          counts.open > 0
            ? gt`Comments, ${{ count: counts.open }} open`
            : gt({ context: "button that opens a design's comments" })`Comments`,
        badge:
          counts.unread > 0
            ? { value: counts.unread, style: { backgroundColor: tint } }
            : undefined,
        onPress: () => openComments(),
      });
    navigation.setOptions({
      title: frame?.title ?? params.frameTitle,
      unstable_headerRightItems: () => items,
    });
  }, [
    navigation,
    gt,
    showModes,
    modes,
    mode,
    ownMode,
    frame,
    counts.open,
    counts.unread,
    tint,
    openComments,
    params.frameTitle,
    screenReader,
    addComment,
  ]);

  const background = page?.color ?? MatterColors.groupedBackground;
  if (!work || !page || !frame) {
    return (
      <View style={styles.center}>
        {error || (work && !frame) ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Open This Frame`}
            description={error ?? gt`It may have been deleted on the canvas.`}
          />
        ) : (
          <ActivityIndicator />
        )}
      </View>
    );
  }
  // The WebView scrolls under the glass bar, so the frame fits the room below it.
  const box = {
    width: size.width,
    height: size.height - (NATIVE_LIQUID_GLASS_SUPPORTED ? headerHeight : 0) - insets.bottom,
  };
  return (
    <View
      style={[styles.fill, { backgroundColor: background }]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width !== size.width || height !== size.height) setSize({ width, height });
      }}
    >
      {size.width > 0 ? (
        <DesignFrameViewer
          environmentId={params.environmentId}
          work={work}
          frame={frame}
          mode={mode}
          dark={isDarkDesignMode(work, mode)}
          box={box}
          background={background}
          tint={tint}
          pins={designFramePins(page, frame.id).map((pin) => ({
            ...pin,
            a11y: pin.unread
              ? gt`Comment ${{ number: pin.label }}, unread replies`
              : gt`Comment ${{ number: pin.label }}`,
          }))}
          accessibilityLabel={gt`${{ frame: frame.title }}, a frame of ${{ work: work.title }}. Pinch to zoom.`}
          onPressPin={(threadId) => {
            selectionHaptic();
            navigation.navigate("CanvasComment", {
              kind: "thread",
              environmentId: params.environmentId,
              workId: work.id,
              title: work.title,
              pageId: page.id,
              threadId,
            });
          }}
          onLongPress={addComment}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedBackground,
  },
});
