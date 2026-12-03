import { Button, ContextMenu, Host, RNHostView, Text } from "@expo/ui/swift-ui";
import {
  disabled,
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
  ActionSheetIOS,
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
  readonly disabled?: boolean;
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
  inlineCode: [font({ textStyle: "callout", design: "monospaced" })],
  quote: [foregroundStyle({ type: "hierarchical", style: "secondary" })],
};

/**
 * Touch and hold lifts the message over the system's context menu, as Messages does. Yoga sizes
 * the host from the message, so the list measures the row without waiting on SwiftUI. A `preview`
 * lifts the text on the system's platter instead, cut so the whole menu stays on screen; keep it
 * set, runs or none, for as long as the row lives, since adding one rebuilds the SwiftUI view.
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
              {...(item.disabled ? { modifiers: [disabled(true)] } : {})}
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

/** The menu's items as VoiceOver actions on the element that lifts. */
export function chatMenuAccessibilityActions(
  items: ReadonlyArray<Pick<ChatMessageMenuItem, "id" | "title" | "onPress" | "disabled">>,
) {
  const available = items.filter((item) => !item.disabled);
  return {
    accessibilityActions: available.map((item) => ({ name: item.id, label: item.title })),
    onAccessibilityAction: (event: AccessibilityActionEvent) =>
      available.find((item) => item.id === event.nativeEvent.actionName)?.onPress(),
  };
}

/**
 * A message as one VoiceOver element whose actions rotor offers what touch and hold does, as
 * Messages exposes a bubble's menu.
 */
export function chatMessageAccessibility(
  label: string,
  actions: ReadonlyArray<Pick<ChatMessageMenuItem, "id" | "title" | "onPress" | "disabled">>,
) {
  return { accessible: true, accessibilityLabel: label, ...chatMenuAccessibilityActions(actions) };
}

/**
 * A VoiceOver-only button after a reply, which stays readable link by link: its actions rotor
 * holds the menu, and double-tap lists it in an action sheet.
 */
export function chatMessageActionsElement(
  label: string,
  cancel: string,
  items: ReadonlyArray<ChatMessageMenuItem>,
) {
  const available = items.filter((item) => !item.disabled);
  return {
    accessible: true,
    accessibilityRole: "button" as const,
    accessibilityLabel: label,
    accessibilityActions: [
      { name: "activate" },
      ...available.map((item) => ({ name: item.id, label: item.title })),
    ],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName !== "activate") {
        available.find((item) => item.id === event.nativeEvent.actionName)?.onPress();
        return;
      }
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...available.map((item) => item.title), cancel],
          cancelButtonIndex: available.length,
        },
        (index) => available[index]?.onPress(),
      );
    },
  };
}
