import { use, type ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useDerivedValue } from "react-native-reanimated";

import { PageContentWidthContext } from "./shellChrome";

/**
 * Every page beside the pinned sidebar, as its stack's `screenLayout`. While the sidebar's width
 * slides, the page's content takes its new width as the slide starts, so it lays out once, and
 * keeps its trailing end on the bar: folding, the sidebar uncovers its leading side; unfolding,
 * the sidebar slides into the room the content has already left it.
 */
export function pageSlideLayout({ children }: { readonly children: ReactElement }) {
  return <PageSlideLayout>{children}</PageSlideLayout>;
}

function PageSlideLayout({ children }: { readonly children: ReactElement }) {
  const slide = use(PageContentWidthContext);
  const sliding = slide?.sliding === true;
  const visible = slide?.visible;
  // The part of the page left of the bar; what lies past its leading edge is under the sidebar.
  const clip = useAnimatedStyle(() =>
    sliding && visible !== undefined ? { width: visible.get() } : { width: "100%" },
  );
  return (
    <Animated.View style={[styles.fill, sliding ? styles.clip : null, clip]}>
      <View style={sliding ? [styles.trailing, { width: slide.width }] : styles.fill}>
        {children}
      </View>
    </Animated.View>
  );
}

/**
 * The shift that keeps a centred element, at most `maxWidth` wide (0 for one as wide as its
 * content), centred in the part of the page left of the bar while the sidebar's width slides. An
 * element as wide as the page stays on the bar with the rest of the content, and one wider than
 * that part keeps its end on the bar.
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
    return Math.min((width - visible.get()) / 2, (width - element) / 2);
  });
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: "hidden" },
  trailing: { position: "absolute", top: 0, bottom: 0, right: 0 },
});
