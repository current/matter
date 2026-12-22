import { Button, ContextMenu, Host, Menu, RNHostView, Text } from "@expo/ui/swift-ui";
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
import type { MatterReactionEmoji } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import type { SFSymbol } from "expo-symbols";
import type { ReactElement } from "react";
import {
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
  readonly reaction?: MatterReactionEmoji;
}

export interface ChatMessagePreview {
  readonly runs: ReadonlyArray<ChatPreviewRun>;
  /** The text's width at rest; a bubble's includes its insets. */
  readonly width: number;
  /** The message's text size and face at rest, so the lift wraps and reads as it does. */
  readonly fontSize: number;
  readonly fontFamily?: string;
  /** A sent message lifts as its bubble: this fill per scheme, at its insets, in its own ink. */
  readonly bubble?: { readonly light: string; readonly dark: string; readonly ink?: string };
}

/** A reply's text sits this far inside the system's platter. */
const PLATTER_INSET = 12;
/** A bubble's padding around its text. */
const BUBBLE_INSET = { horizontal: 14, vertical: 9 } as const;
/** The platter never reaches the window's edges. */
const WINDOW_GUTTER = 8;
/** UIKit's own limit in a window wider than a phone's: it crops a wider preview around its centre. */
const PREVIEW_MAX_WIDTH = 343;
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
  const gt = useGT();
  const reactions = props.items.filter((item) => item.reaction);
  const button = (item: ChatMessageMenuItem) => (
    <Button
      key={item.id}
      label={item.title}
      systemImage={item.symbol}
      onPress={item.onPress}
      {...(item.disabled ? { modifiers: [disabled(true)] } : {})}
    />
  );
  return (
    <Host style={props.style} ignoreSafeArea="all">
      <ContextMenu>
        <ContextMenu.Items>
          {reactions.length ? (
            <Menu
              label={gt({ context: "Add or remove an emoji reaction to a message" })`React`}
              systemImage="face.smiling"
            >
              {reactions.map(button)}
            </Menu>
          ) : null}
          {props.items.filter((item) => !item.reaction).map(button)}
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
  const widest = Math.min(windowWidth - WINDOW_GUTTER * 2, PREVIEW_MAX_WIDTH);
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
          frame({ width: Math.min(width, widest), alignment: "topLeading" }),
          // The fill takes the whole platter, which keeps the system's corners.
          background(dark ? bubble.dark : bubble.light),
          ...(bubble.ink === undefined ? [] : [foregroundStyle(bubble.ink)]),
        ]
      : [
          padding({ all: PLATTER_INSET }),
          frame({
            maxWidth: Math.min(width + PLATTER_INSET * 2, widest),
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
 * A reply's links as VoiceOver actions: grouped into one element, its links can't be reached one by
 * one, so the actions rotor names each, as Messages does for a link in a bubble.
 */
export function chatReplyLinkActions(
  markdown: string,
  onOpen: (href: string) => void,
): Array<Pick<ChatMessageMenuItem, "id" | "title" | "onPress">> {
  const seen = new Set<string>();
  const actions: Array<Pick<ChatMessageMenuItem, "id" | "title" | "onPress">> = [];
  for (const match of markdown.matchAll(MARKDOWN_LINK)) {
    const title = (match[1] ?? "").replace(/[`*_]/g, "").trim();
    const href = match[2] ?? "";
    if (title === "" || seen.has(href)) continue;
    seen.add(href);
    actions.push({ id: `link:${actions.length}`, title, onPress: () => onOpen(href) });
  }
  return actions;
}

const MARKDOWN_LINK = /(?<!!)\[([^\]\n]+)\]\(([^)\s]+)[^)]*\)/g;
