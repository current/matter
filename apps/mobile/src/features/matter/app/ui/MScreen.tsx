import type { ComponentRef, ReactElement, ReactNode, Ref } from "react";
import type { RefreshControlProps, ScrollView } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useShellLayout } from "../navigation/useShellLayout";

import { noteMenusShut } from "./filterGlyph";
import { MatterColors, useUnderBarReach } from "./tokens";

/**
 * A grouped screen that scrolls under its glass bar. `automatic` insets let the native large title
 * collapse with the scroll and keep content clear of the tab bar and home indicator.
 */
export function MGroupedScreen({
  scrollRef,
  ...props
}: {
  readonly children: ReactNode;
  readonly refreshControl?: ReactElement<RefreshControlProps>;
  readonly keyboard?: boolean;
  /** For a form that scrolls to its first error. */
  readonly scrollRef?: Ref<ComponentRef<typeof ScrollView>>;
  /** For a list that pages in more rows as the reader nears its end. */
  readonly onNearEnd?: () => void;
}) {
  const onNearEnd = props.onNearEnd;
  const reach = useUnderBarReach();
  const suppressScrollToTop = useShellLayout().suppressScrollToTop;
  return (
    <NativeScrollView
      ref={scrollRef}
      scrollsToTop={!suppressScrollToTop}
      // A form goes back to its start, whose offset is above the content by the bar's height.
      scrollToOverflowEnabled={scrollRef !== undefined}
      onTouchStart={noteMenusShut}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={props.keyboard}
      keyboardShouldPersistTaps={props.keyboard ? "handled" : undefined}
      keyboardDismissMode={props.keyboard ? "interactive" : undefined}
      refreshControl={props.refreshControl}
      scrollEventThrottle={onNearEnd ? 100 : undefined}
      onScroll={
        onNearEnd
          ? (event) => {
              const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
              if (contentSize.height - contentOffset.y - layoutMeasurement.height < 600) {
                onNearEnd();
              }
            }
          : undefined
      }
      style={[{ flex: 1, backgroundColor: MatterColors.groupedBackground }, reach.frame]}
      contentContainerStyle={[{ paddingTop: 8, paddingBottom: 24 }, reach.content]}
    >
      {props.children}
    </NativeScrollView>
  );
}
