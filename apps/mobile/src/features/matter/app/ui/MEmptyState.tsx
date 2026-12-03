import { ContentUnavailableView, Host } from "@expo/ui/swift-ui";
import type { SFSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import { View } from "react-native";

/** SwiftUI's ContentUnavailableView: the system's own empty state. */
export function MEmptyState(props: {
  readonly symbol: SFSymbol;
  readonly title: string;
  readonly description?: string;
  /** Buttons under the text, drawn in React Native below the native view. */
  readonly children?: ReactNode;
}) {
  return (
    <View style={{ alignItems: "center", gap: 4 }}>
      <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
        <ContentUnavailableView
          title={props.title}
          systemImage={props.symbol}
          description={props.description}
        />
      </Host>
      {props.children}
    </View>
  );
}
