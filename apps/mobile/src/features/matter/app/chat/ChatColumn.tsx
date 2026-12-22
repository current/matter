import { use, type ComponentRef, type ReactNode, type Ref } from "react";
import { useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";

import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { MatterStreamingMessageScope } from "../../streaming/MatterStreamingMessageScope.matter";
import { ACCESSIBILITY_FONT_SCALE, BOT_BUBBLE_INSET_X, useBotChat } from "./bot/BotChatContext";
import { stageBubbleWidth } from "./bot/duoStage";
import { ChatColumnContext, useChatTranscript, type ChatColumn } from "./ChatTranscriptContext";

/**
 * The views that take the pane's width. A fold of the flat Duo's sidebar renders these and
 * nothing in them: the slide waits for that render, so a row renders none of itself for it.
 */

/** The readable column, centred in its page. */
export function ChatColumnBox(props: {
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}) {
  const { width } = use(ChatColumnContext);
  return <View style={[{ width, alignSelf: "center" }, props.style]}>{props.children}</View>;
}

/** A row's page inside the wider list, beside the flat Duo's sidebar; elsewhere the list's own. */
export function ChatRowPage({
  paned,
  inset,
  ref,
  children,
}: {
  readonly paned: boolean;
  readonly inset: number;
  readonly ref?: Ref<ComponentRef<typeof View>>;
  readonly children: ReactNode;
}) {
  const { width } = use(ChatColumnContext);
  return (
    <View ref={ref} style={paned ? { width: width + 2 * inset } : null}>
      {children}
    </View>
  );
}

const BUBBLE_MAX_FRACTION = 0.8;
/** A bot chat's bubbles stop here on a wide page, as Messages' do, so lines stay readable. */
const BOT_BUBBLE_MAX = 400;

/** At accessibility sizes a bot chat's bubbles take the column, or a line would hold a word. */
export function useBotBubbleMax(): number {
  const metrics = useNativeLayoutMetrics();
  const { fontScale } = useWindowDimensions();
  if (fontScale > ACCESSIBILITY_FONT_SCALE) return Number.POSITIVE_INFINITY;
  return metrics?.hasHinge && Math.min(metrics.width, metrics.height) >= 600 ? 640 : BOT_BUBBLE_MAX;
}

/** The widest a sent bubble gets in `column`. */
export function useSentBubbleMax(column: ChatColumn): number {
  const maximum = useBotBubbleMax();
  const bot = useBotChat() !== null;
  return Math.min(
    Math.round(column.width * BUBBLE_MAX_FRACTION),
    bot ? maximum : Number.POSITIVE_INFINITY,
  );
}

/** What decides how a row draws: the column, or on the flat Duo's stage the one it is narrowest in. */
export function useRowColumn(): ChatColumn {
  const { stage, stageColumn } = useChatTranscript();
  return stage ? stageColumn : use(ChatColumnContext);
}

/** On the flat Duo's stage, holds a bubble to the widest it gets in the pane. */
export function StageBubbleRoom(props: {
  readonly side: "sent" | "reply";
  readonly children: ReactNode;
}) {
  const { stage } = useChatTranscript();
  const column = use(ChatColumnContext);
  const { fontScale } = useWindowDimensions();
  const sent = useSentBubbleMax(column);
  const maxWidth =
    props.side === "sent"
      ? sent
      : stageBubbleWidth(column.width, fontScale > ACCESSIBILITY_FONT_SCALE);
  return stage ? <View style={{ maxWidth }}>{props.children}</View> : props.children;
}

/** The words' width in a reply's widest bubble in the pane, on the flat Duo's stage. */
export function stageReplyWidth(column: ChatColumn, fontScale: number): number {
  return (
    stageBubbleWidth(column.width, fontScale > ACCESSIBILITY_FONT_SCALE) - 2 * BOT_BUBBLE_INSET_X
  );
}

/** `MatterStreamingMessageScope` whose images fit the pane, on the flat Duo's stage. */
export function StageReplyScope(props: {
  readonly streaming: boolean;
  readonly children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <MatterStreamingMessageScope
      streaming={props.streaming}
      imageWidth={stageReplyWidth(use(ChatColumnContext), fontScale)}
    >
      {props.children}
    </MatterStreamingMessageScope>
  );
}
