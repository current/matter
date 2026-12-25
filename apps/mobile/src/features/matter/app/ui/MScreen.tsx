import { useState, type ComponentRef, type ReactElement, type ReactNode, type Ref } from "react";
import {
  StyleSheet,
  useColorScheme,
  View,
  type RefreshControlProps,
  type ScrollView,
} from "react-native";

import { useContentBottomInset } from "../../../../components/ui/useBarInset";
import { useDuoBottomBarInset } from "../../../../native/native-layout-metrics";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { composerRestPadding } from "../composer/ComposerCard";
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
  /** Floats over the page's foot, as a bottom toolbar does; the list ends above it. */
  readonly toolbar?: ReactNode;
}) {
  const onNearEnd = props.onNearEnd;
  const reach = useUnderBarReach();
  const suppressScrollToTop = useShellLayout().suppressScrollToTop;
  const [toolbarHeight, setToolbarHeight] = useState(0);
  const list = (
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
      contentContainerStyle={[{ paddingTop: 8, paddingBottom: 24 + toolbarHeight }, reach.content]}
    >
      {props.children}
    </NativeScrollView>
  );
  if (!props.toolbar) return list;
  return (
    <>
      {list}
      <MToolbar onHeight={setToolbarHeight}>{props.toolbar}</MToolbar>
    </>
  );
}

/** UIKit's soft scroll edge under a toolbar: rows dissolve into the page before its buttons. */
function MToolbar(props: {
  readonly children: ReactNode;
  readonly onHeight: (height: number) => void;
}) {
  const inset = useContentBottomInset();
  const duo = useDuoBottomBarInset();
  // Over a tab bar the inset ends at the bar, so the buttons stand clear of it.
  const bottom = duo ?? (inset > TAB_BAR_INSET ? inset + 8 : composerRestPadding(inset));
  const rgb = useColorScheme() === "dark" ? "0, 0, 0" : "242, 242, 247";
  return (
    <View pointerEvents="box-none" style={[styles.toolbar, { paddingBottom: bottom }]}>
      <View
        pointerEvents="none"
        style={[
          styles.edge,
          {
            experimental_backgroundImage: `linear-gradient(to bottom, rgba(${rgb}, 0), rgba(${rgb}, 0.85) 45%, rgb(${rgb}))`,
          },
        ]}
      />
      <View
        pointerEvents="box-none"
        style={styles.buttons}
        // The safe area is the list's own already.
        onLayout={({ nativeEvent }) =>
          props.onHeight(Math.max(0, nativeEvent.layout.height + bottom - inset))
        }
      >
        {props.children}
      </View>
    </View>
  );
}

/** More than any home indicator takes. */
const TAB_BAR_INSET = 50;

const styles = StyleSheet.create({
  toolbar: { position: "absolute", left: 0, right: 0, bottom: 0, paddingTop: 28 },
  // Past the page's own sides: beside the Duo's bar the list reaches under it.
  edge: { position: "absolute", top: 0, bottom: 0, left: -100, right: -100 },
  buttons: { alignItems: "center", paddingHorizontal: 16 },
});
