import { Button, ContextMenu, Host, RNHostView, Text } from "@expo/ui/swift-ui";
import { font, frame, lineLimit, padding } from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { ReactElement } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export interface ChatMessageMenuItem {
  readonly id: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly onPress: () => void;
}

/** How many lines of a long message its clipped preview shows. */
const PREVIEW_LINES = 12;
const PREVIEW_INSET = 16;

/**
 * Touch and hold lifts the message over the system's context menu, as Messages does. Yoga sizes
 * the host from the message, as `@expo/ui`'s own menu view does, so the list measures the row in
 * the same pass instead of waiting for SwiftUI to report a size.
 *
 * A message too tall to lift whole passes `preview`: its opening lines then lift in its place.
 */
export function ChatMessageMenu(props: {
  readonly items: ReadonlyArray<ChatMessageMenuItem>;
  readonly preview?: { readonly text: string; readonly width: number } | null;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactElement;
}) {
  const { preview } = props;
  return (
    <Host style={props.style} ignoreSafeArea="all">
      <ContextMenu>
        <ContextMenu.Items>
          {props.items.map((item) => (
            <Button
              key={item.id}
              label={item.title}
              systemImage={item.symbol}
              onPress={item.onPress}
            />
          ))}
        </ContextMenu.Items>
        <ContextMenu.Trigger>
          <RNHostView matchContents boundedByHost>
            {props.children}
          </RNHostView>
        </ContextMenu.Trigger>
        {preview ? (
          <ContextMenu.Preview>
            <Text
              modifiers={[
                font({ textStyle: "body" }),
                lineLimit(PREVIEW_LINES),
                padding({ all: PREVIEW_INSET }),
                frame({ maxWidth: preview.width, alignment: "topLeading" }),
              ]}
            >
              {preview.text}
            </Text>
          </ContextMenu.Preview>
        ) : null}
      </ContextMenu>
    </Host>
  );
}
