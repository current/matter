import { ContentUnavailableView, Host } from "@expo/ui/swift-ui";
import { fixedSize, lineLimit } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { useTabletopDeck } from "../navigation/useShellLayout";
import { emptyPageTop, READABLE_COLUMN, useLayoutMargin } from "./tokens";

// The title otherwise stays on one line and truncates at accessibility text sizes.
const UNLIMITED_LINES = [lineLimit(), fixedSize({ horizontal: false, vertical: true })];

/** SwiftUI's ContentUnavailableView: the system's own empty state. */
export function MEmptyState(props: {
  readonly symbol: SFSymbol;
  readonly title: string;
  readonly description?: string;
  /** Buttons under the text, drawn in React Native below the native view. */
  readonly children?: ReactNode;
  /** The page holds nothing else, so the state sits lower, as the system's does. */
  readonly page?: boolean;
}) {
  const margin = useLayoutMargin();
  // In tabletop the state centres in the half above the crease, which faces the reader.
  const height = useWindowDimensions().height - useTabletopDeck();
  return (
    <View
      style={{
        width: "100%",
        maxWidth: READABLE_COLUMN + 2 * margin,
        alignSelf: "center",
        alignItems: "center",
        gap: 4,
        paddingTop: props.page ? emptyPageTop(height) : 0,
      }}
    >
      {/* One element for its words: the glyph is decoration, which VoiceOver would read by name. */}
      <View
        style={{ alignSelf: "stretch" }}
        accessible
        accessibilityLabel={[props.title, props.description].filter(Boolean).join(", ")}
      >
        <Host matchContents={{ vertical: true }} style={{ alignSelf: "stretch" }}>
          <ContentUnavailableView
            title={props.title}
            systemImage={props.symbol}
            description={props.description}
            modifiers={UNLIMITED_LINES}
          />
        </Host>
      </View>
      {props.children ? (
        <View style={{ alignSelf: "stretch", alignItems: "center", paddingHorizontal: margin }}>
          {props.children}
        </View>
      ) : null}
    </View>
  );
}
