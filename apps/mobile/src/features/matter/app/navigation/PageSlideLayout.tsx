import { use, type ReactElement } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, useDerivedValue } from "react-native-reanimated";

import { composerDockFrame } from "../home/homeLayout";
import { PageContentWidthContext, PageSlideContext } from "./shellChrome";

/**
 * Every page beside the pinned sidebar, as its stack's `screenLayout`. While the sidebar's width
 * slides, the page's content takes its new width as the slide starts, so it lays out once, and its
 * leading edge rides the sidebar.
 */
export function pageSlideLayout({ children }: { readonly children: ReactElement }) {
  return <PageSlideLayout>{children}</PageSlideLayout>;
}

/** The vertical bar's width: a blur under the header runs on beneath it, so it never ends in a line. */
export const RAIL_BLEED = 84;

function PageSlideLayout({ children }: { readonly children: ReactElement }) {
  const slide = use(PageContentWidthContext);
  const edge = slide?.anchored ? slide.contentEdge : null;
  const ride = useAnimatedStyle(() => ({
    transform: [{ translateX: edge?.get() ?? 0 }],
  }));
  return (
    <Animated.View
      style={[
        styles.fill,
        edge && slide ? [styles.clip, { width: slide.shellWidth + RAIL_BLEED }] : null,
      ]}
    >
      <Animated.View
        style={[
          styles.fill,
          slide && (slide.sliding || slide.contentEdge) ? { width: slide.width } : null,
          ride,
        ]}
      >
        {children}
      </Animated.View>
    </Animated.View>
  );
}

/**
 * The shift that keeps a centred element, at most `maxWidth` wide (0 for one as wide as its
 * content), centred in the part of the page left of the bar while the sidebar's width slides. An
 * element as wide as the page rides the sidebar's edge with the rest of the content, and one wider
 * than what shows keeps its start on that edge.
 */
export function usePageSlideShift(maxWidth: number) {
  const slide = use(PageContentWidthContext);
  const sliding = slide?.sliding === true;
  const width = slide?.width ?? 0;
  const visible = slide?.visible;
  return useDerivedValue(() => {
    if (!sliding || visible === undefined) return 0;
    const element = maxWidth > 0 ? Math.min(width, maxWidth) : 0;
    if (element >= width) return 0;
    return Math.max((visible.get() - width) / 2, -(width - element) / 2);
  });
}

/**
 * Only the dock lays out at the live pane width. A drag can start before the sidebar changes
 * target, or reverse without settling. The glass, field and controls need the same frame on
 * every tick, independent of the width the transcript has already taken.
 */
export function usePageSlideDock(left = 0, right = 0) {
  const visible = use(PageSlideContext)?.visible;
  return useAnimatedStyle(() => composerDockFrame(visible?.get(), left, right));
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: "hidden" },
});
