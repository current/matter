import type { MatterReactionEmoji } from "@t3tools/contracts/matterBotReactions";
import { requireNativeView } from "expo";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import type { ReactElement } from "react";
import type {
  AccessibilityActionEvent,
  ColorValue,
  NativeSyntheticEvent,
  StyleProp,
  ViewProps,
  ViewStyle,
} from "react-native";

import { KEEPS_KEYBOARD } from "../ui/keyboardGround";

export interface ChatMessageMenuItem {
  readonly id: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly reaction?: MatterReactionEmoji;
}

interface NativeMenuItem {
  readonly id: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly disabled: boolean;
  readonly reaction: boolean;
}

const NativeMessageMenu = requireNativeView<
  ViewProps & {
    readonly items: ReadonlyArray<NativeMenuItem>;
    readonly reactLabel: string;
    readonly corners: ReadonlyArray<number>;
    readonly platter: ColorValue | null;
    readonly onSelect: (event: NativeSyntheticEvent<{ readonly id: string }>) => void;
  }
>("T3NativeControls", "MessageMenu");

/** A bubble's corners, for a message that names none. */
const LIFT_RADIUS = 20;

type Corners = Pick<
  ViewStyle,
  | "borderRadius"
  | "borderTopLeftRadius"
  | "borderTopRightRadius"
  | "borderBottomRightRadius"
  | "borderBottomLeftRadius"
>;

function cornerRadii(corners: Corners): number[] {
  const all = corners.borderRadius ?? LIFT_RADIUS;
  return [
    corners.borderTopLeftRadius ?? all,
    corners.borderTopRightRadius ?? all,
    corners.borderBottomRightRadius ?? all,
    corners.borderBottomLeftRadius ?? all,
  ].map((radius) => (typeof radius === "number" ? radius : LIFT_RADIUS));
}

/**
 * Touch and hold lifts the message over the system's context menu, as Messages does: the message
 * itself, as drawn, at its own `corners`; a tall one is cut so the whole menu stays on screen. One
 * with no fill lifts on a `platter` of the page's colour.
 */
export function ChatMessageMenu(props: {
  readonly items: ReadonlyArray<ChatMessageMenuItem>;
  readonly corners?: Corners | null;
  readonly platter?: ColorValue;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactElement;
}) {
  const gt = useGT();
  const { items } = props;
  return (
    <NativeMessageMenu
      {...KEEPS_KEYBOARD}
      style={props.style}
      items={items.map((item) => ({
        id: item.id,
        title: item.title,
        symbol: item.symbol,
        disabled: item.disabled === true,
        reaction: item.reaction !== undefined,
      }))}
      reactLabel={gt({ context: "Add or remove an emoji reaction to a message" })`React`}
      corners={cornerRadii(props.corners ?? {})}
      platter={props.platter ?? null}
      onSelect={(event) => items.find((item) => item.id === event.nativeEvent.id)?.onPress()}
    >
      {props.children}
    </NativeMessageMenu>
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
