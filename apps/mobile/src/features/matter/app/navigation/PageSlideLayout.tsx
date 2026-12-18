import { use, type ReactElement } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, useDerivedValue } from "react-native-reanimated";

import { PageContentWidthContext } from "./shellChrome";

/**
 * Every page beside the pinned sidebar, as its stack's `screenLayout`. While the sidebar's width
 * slides, the page's content takes its new width as the slide starts, so it lays out once, and its
 * leading edge rides the sidebar's both ways, as Grok's page does; what trails (a sent message,
 * `usePageSlideTrailing`) keeps its end on the window's, so nothing jumps when the slide ends.
 */
export function pageSlideLayout({ children }: { readonly children: ReactElement }) {
  return <PageSlideLayout>{children}</PageSlideLayout>;
}

function PageSlideLayout({ children }: { readonly children: ReactElement }) {
  const slide = use(PageContentWidthContext);
  const sliding = slide?.sliding === true && !slide.push;
  const visible = slide?.visible;
  // The part of the page left of the bar; what lies past its leading edge is under the sidebar.
  const clip = useAnimatedStyle(() =>
    sliding && visible !== undefined ? { width: visible.get() } : { width: "100%" },
  );
  const width = slide?.width ?? 0;
  // Only the content moves: a transform on the page itself would drop the bar's items. It stays
  // attached at rest, so a slide a posture change cuts short writes its 0: Reanimated leaves a
  // detached style's last value on the view.
  const ride = useAnimatedStyle(() => ({
    transform: [{ translateX: sliding && visible !== undefined ? width - visible.get() : 0 }],
  }));
  // Upright the window itself clips the page. Nothing inside it needs per-frame layout.
  const pushed = slide?.sliding && slide.push;
  return (
    <Animated.View style={[styles.fill, sliding ? styles.clip : null, clip]}>
      <Animated.View
        style={
          sliding
            ? [styles.trailing, { width }, ride]
            : [styles.fill, pushed ? { width } : null, ride]
        }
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
 * The shift that keeps a trailing element (a sent message) on the window's end while the sidebar's
 * width slides and the rest of the content rides its edge.
 */
export function usePageSlideTrailing() {
  const slide = use(PageContentWidthContext);
  const sliding = slide?.sliding === true;
  const width = slide?.width ?? 0;
  const visible = slide?.visible;
  return useAnimatedStyle(() => ({
    transform: [{ translateX: sliding && visible !== undefined ? visible.get() - width : 0 }],
  }));
}

/**
 * How far past its laid-out trailing end an element as wide as the page, at most `maxWidth` (the
 * composer's card), reaches while the sidebar's width slides: its leading edge rides the sidebar's
 * with the content and its trailing end stays on the window's, so it stretches as Grok's does. 0 at
 * rest, and for an element the page's column centres.
 */
export function usePageSlideStretch(maxWidth: number) {
  const slide = use(PageContentWidthContext);
  const sliding = slide?.sliding === true;
  const width = slide?.width ?? 0;
  const visible = slide?.visible;
  return useDerivedValue(() => {
    if (!sliding || visible === undefined || maxWidth < width) return 0;
    return Math.min(visible.get(), maxWidth) - width;
  });
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  clip: { overflow: "hidden" },
  trailing: { position: "absolute", top: 0, bottom: 0, right: 0 },
});
