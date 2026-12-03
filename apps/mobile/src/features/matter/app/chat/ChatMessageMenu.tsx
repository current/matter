import { Button, ContextMenu, Host, RNHostView, Text } from "@expo/ui/swift-ui";
import {
  font,
  foregroundStyle,
  frame,
  lineLimit,
  padding,
  type ViewModifier,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import type { ReactElement } from "react";
import {
  useWindowDimensions,
  type AccessibilityActionEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import type { ChatPreviewRun } from "./chatReplyExcerpt";

export interface ChatMessageMenuItem {
  readonly id: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly onPress: () => void;
}

const PREVIEW_INSET = 16;
/** The most lines a preview shows, and the share of the window it may take, so the menu fits. */
const PREVIEW_MAX_LINES = 12;
const PREVIEW_MIN_LINES = 3;
const PREVIEW_WINDOW_FRACTION = 0.35;
/** Body text's line height at the default text size. */
const BODY_LINE_HEIGHT = 22;

const RUN_MODIFIERS: Record<ChatPreviewRun["kind"], ViewModifier[] | undefined> = {
  text: undefined,
  heading: [font({ textStyle: "headline" })],
  code: [font({ textStyle: "callout", design: "monospaced" })],
  quote: [foregroundStyle({ type: "hierarchical", style: "secondary" })],
};

/**
 * Touch and hold lifts the message over the system's context menu, as Messages does. Yoga sizes
 * the host from the message, so the list measures the row without waiting on SwiftUI. A `preview`
 * lifts the text on the system's platter instead, cut so the whole menu stays on screen.
 */
export function ChatMessageMenu(props: {
  readonly items: ReadonlyArray<ChatMessageMenuItem>;
  readonly preview?: {
    readonly runs: ReadonlyArray<ChatPreviewRun>;
    readonly width: number;
  } | null;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactElement;
}) {
  const { preview } = props;
  const { height, fontScale } = useWindowDimensions();
  const lines = Math.min(
    PREVIEW_MAX_LINES,
    Math.max(
      PREVIEW_MIN_LINES,
      Math.floor(
        (height * PREVIEW_WINDOW_FRACTION - PREVIEW_INSET * 2) /
          (BODY_LINE_HEIGHT * Math.max(fontScale, 1)),
      ),
    ),
  );
  // Short of room, a blank line between paragraphs would cost a line of text.
  const gap = lines < PREVIEW_MAX_LINES ? "\n" : "\n\n";
  const runs: ReactElement[] = [];
  let offset = 0;
  for (const run of preview?.runs ?? []) {
    runs.push(
      <Text key={offset} modifiers={RUN_MODIFIERS[run.kind]}>
        {run.text.replace(/\n\n/g, gap)}
      </Text>,
    );
    offset += run.text.length;
  }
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
        {preview && runs.length > 0 ? (
          <ContextMenu.Preview>
            <Text
              modifiers={[
                font({ textStyle: "body" }),
                lineLimit(lines),
                padding({ all: PREVIEW_INSET }),
                frame({ maxWidth: preview.width, alignment: "topLeading" }),
              ]}
            >
              {runs}
            </Text>
          </ContextMenu.Preview>
        ) : null}
      </ContextMenu>
    </Host>
  );
}

/**
 * A message as one VoiceOver element whose actions rotor offers what touch and hold does, as
 * Messages exposes a bubble's menu.
 */
export function chatMessageAccessibility(
  label: string,
  actions: ReadonlyArray<Pick<ChatMessageMenuItem, "id" | "title" | "onPress">>,
) {
  return {
    accessible: true,
    accessibilityLabel: label,
    accessibilityActions: actions.map((action) => ({ name: action.id, label: action.title })),
    onAccessibilityAction: (event: AccessibilityActionEvent) =>
      actions.find((action) => action.id === event.nativeEvent.actionName)?.onPress(),
  };
}
