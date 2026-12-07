import type { ComponentRef, ReactElement, ReactNode, Ref } from "react";
import type { RefreshControlProps, ScrollView } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";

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
}) {
  const reach = useUnderBarReach();
  return (
    <NativeScrollView
      ref={scrollRef}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={props.keyboard}
      keyboardShouldPersistTaps={props.keyboard ? "handled" : undefined}
      keyboardDismissMode={props.keyboard ? "interactive" : undefined}
      refreshControl={props.refreshControl}
      style={[{ flex: 1, backgroundColor: MatterColors.groupedBackground }, reach.frame]}
      contentContainerStyle={[{ paddingTop: 8, paddingBottom: 24 }, reach.content]}
    >
      {props.children}
    </NativeScrollView>
  );
}
