import { Button, ContextMenu, Host, RNHostView, Text } from "@expo/ui/swift-ui";
import {
  background,
  bold,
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
  useColorScheme,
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

export interface ChatMessagePreview {
  readonly runs: ReadonlyArray<ChatPreviewRun>;
  /** The text's width at rest; a bubble's includes its insets. */
  readonly width: number;
  /** The message's text size and face at rest, so the lift wraps and reads as it does. */
  readonly fontSize: number;
  readonly fontFamily?: string;
  /** A sent message lifts as its bubble: this fill per scheme, at its insets. */
  readonly bubble?: { readonly light: string; readonly dark: string };
}

/** A reply's text sits this far inside the system's platter. */
const PLATTER_INSET = 12;
/** A bubble's padding around its text. */
const BUBBLE_INSET = { horizontal: 14, vertical: 9 } as const;
/** The platter never reaches the window's edges. */
const WINDOW_GUTTER = 8;
/** The most lines a preview shows, and the share of the window it may take, so the menu fits. */
const PREVIEW_MAX_LINES = 12;
const PREVIEW_MIN_LINES = 3;
const PREVIEW_WINDOW_FRACTION = 0.35;
/** SwiftUI's line height for a font size, near enough to budget the preview's lines. */
const LINE_HEIGHT_EM = 1.3;
/** RN's system font name, which SwiftUI reads as no family. */
const SYSTEM_FAMILY = "System";

/**
 * Touch and hold lifts the message over the system's context menu, as Messages does. Yoga sizes
 * the host from the message, so the list measures the row without waiting on SwiftUI. A `preview`
 * lifts the text on the system's platter instead, cut so the whole menu stays on screen; keep it
 * set, runs or none, for as long as the row lives, since adding one rebuilds the SwiftUI view.
 */
export function ChatMessageMenu(props: {
  readonly items: ReadonlyArray<ChatMessageMenuItem>;
  readonly preview?: ChatMessagePreview | null;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactElement;
}) {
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
        {props.preview ? (
          <ContextMenu.Preview>
            <ChatMenuPreview preview={props.preview} />
          </ContextMenu.Preview>
        ) : null}
      </ContextMenu>
    </Host>
  );
}

function ChatMenuPreview(props: { readonly preview: ChatMessagePreview }) {
  const { runs, width, fontSize, fontFamily, bubble } = props.preview;
  const { height, width: windowWidth, fontScale } = useWindowDimensions();
  const dark = useColorScheme() === "dark";
  const scale = Math.max(fontScale, 1);
  const family = fontFamily !== undefined && fontFamily !== SYSTEM_FAMILY ? fontFamily : undefined;
  // SwiftUI scales a named face with Dynamic Type itself; the system face at a fixed size doesn't.
  const size = family === undefined ? fontSize * fontScale : fontSize;
  const insetY = bubble ? BUBBLE_INSET.vertical : PLATTER_INSET;
  const lines = Math.min(
    PREVIEW_MAX_LINES,
    Math.max(
      PREVIEW_MIN_LINES,
      Math.floor(
        (height * PREVIEW_WINDOW_FRACTION - insetY * 2) / (fontSize * scale * LINE_HEIGHT_EM),
      ),
    ),
  );
  // Short of room, a blank line between paragraphs would cost a line of text.
  const gap = lines < PREVIEW_MAX_LINES ? "\n" : "\n\n";
  // Monospaced runs use the system face, which only follows Dynamic Type at a scaled size.
  const code = font({ size: Math.round(fontSize * fontScale * 0.88), design: "monospaced" });
  const runModifiers: Record<ChatPreviewRun["kind"], ViewModifier[] | undefined> = {
    text: undefined,
    heading: [bold()],
    code: [code],
    inlineCode: [code],
    quote: [foregroundStyle({ type: "hierarchical", style: "secondary" })],
  };
  const texts: ReactElement[] = [];
  let offset = 0;
  for (const run of runs) {
    texts.push(
      <Text key={offset} modifiers={runModifiers[run.kind]}>
        {run.text.replace(/\n\n/g, gap)}
      </Text>,
    );
    offset += run.text.length;
  }
  const modifiers: ViewModifier[] = [
    font({ size, ...(family === undefined ? {} : { family }) }),
    lineLimit(lines),
    ...(bubble
      ? [
          padding(BUBBLE_INSET),
          frame({ width, alignment: "topLeading" }),
          // The fill takes the whole platter, which keeps the system's corners.
          background(dark ? bubble.dark : bubble.light),
        ]
      : [
          padding({ all: PLATTER_INSET }),
          frame({
            maxWidth: Math.min(width + PLATTER_INSET * 2, windowWidth - WINDOW_GUTTER * 2),
            alignment: "topLeading",
          }),
        ]),
  ];
  return <Text modifiers={modifiers}>{texts}</Text>;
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
 * holds the menu, and double-tap lists it in an action sheet. Its hint names the actions.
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
    accessibilityHint: available.map((item) => item.title).join(", "),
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
