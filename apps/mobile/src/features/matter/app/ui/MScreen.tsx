import type { ReactElement, ReactNode } from "react";
import type { RefreshControlProps } from "react-native";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";

import { MatterColors } from "./tokens";

/**
 * A grouped screen that scrolls under its glass bar. `automatic` insets let the native large title
 * collapse with the scroll and keep content clear of the tab bar and home indicator.
 */
export function MGroupedScreen(props: {
  readonly children: ReactNode;
  readonly refreshControl?: ReactElement<RefreshControlProps>;
  readonly keyboard?: boolean;
}) {
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets={props.keyboard}
      keyboardShouldPersistTaps={props.keyboard ? "handled" : undefined}
      keyboardDismissMode={props.keyboard ? "interactive" : undefined}
      refreshControl={props.refreshControl}
      style={{ flex: 1, backgroundColor: MatterColors.groupedBackground }}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
    >
      {props.children}
    </NativeScrollView>
  );
}
