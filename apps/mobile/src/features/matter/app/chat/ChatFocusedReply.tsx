import { resolveReplyRole } from "@t3tools/client-runtime/matter/message-reply";
import type { ResponseContextRecord } from "@t3tools/contracts/composerContext";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import { BlurView } from "expo-blur";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import {
  clearMatterReply,
  jumpToMatterReplyTarget,
  matterReplySource,
  useMatterReply,
} from "../../replies/matterReplies";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { MOBILE_MONO_FONT_FAMILIES } from "../../../../lib/fontFamilies";
import { useQuietThreadShell } from "../../../../state/entities";
import { useRemoteEnvironmentRuntime } from "../../../../state/use-remote-environment-registry";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { RAIL_BLEED } from "../navigation/PageSlideLayout";
import { PageContentWidthContext } from "../navigation/shellChrome";
import { GlassControl } from "../ui/GlassMaterial";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { selectionHaptic } from "../ui/haptics";
import { useInterfaceFontFamilies } from "../ui/interfaceFontStore";
import { useSentBubbleColor } from "../ui/messageBubbleColor";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useLayoutMargin,
  useMatterFillInk,
  useMatterTintFill,
} from "../ui/tokens";
import {
  BOT_BUBBLE_INSET_X,
  BOT_BUBBLE_INSET_Y,
  BUBBLE_INSET_X,
  BUBBLE_INSET_Y,
  useBotChat,
  useBotChatAccent,
  BOT_BUBBLE,
} from "./bot/BotChatContext";
import { BUBBLE_COLOR } from "./chatColors";
import { replyQuoteBlocks } from "./chatReplyQuote";

const REPLY_EASE = Easing.out(Easing.cubic);
const BACKDROP_IN = FadeIn.duration(200).easing(REPLY_EASE).reduceMotion(ReduceMotion.Never);
const BACKDROP_OUT = FadeOut.duration(160).easing(REPLY_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_OUT = FadeOutDown.duration(160).easing(REPLY_EASE).reduceMotion(ReduceMotion.Never);
const REDUCED_IN = FadeIn.duration(200).easing(REPLY_EASE).reduceMotion(ReduceMotion.Never);
const REDUCED_OUT = FadeOut.duration(200).easing(REPLY_EASE).reduceMotion(ReduceMotion.Never);

const CLOSE_CIRCLE = 32;

/**
 * Full-screen blurred scrim behind the isolated quoted message and composer during focused reply
 * mode, matching iOS Messages. Tapping anywhere on the blurred backdrop cancels the reply.
 */
export function ChatFocusedReplyBackdrop(props: { readonly threadKey: string }) {
  const reply = useMatterReply(props.threadKey);
  const dark = useColorScheme() === "dark";
  const reduced = useReducedMotion();
  const bar = useNativeLayoutMetrics()?.verticalBarEdge;
  const slide = use(PageContentWidthContext);
  if (reply === null) return null;
  // Under the Duo's side bar to the window's edge, or the blur ends in a line beside the clock.
  const reach = {
    left: bar === "left" ? -RAIL_BLEED : 0,
    right:
      bar === "right"
        ? -RAIL_BLEED - (slide?.openPaneWidth == null ? 0 : slide.shellWidth - slide.width)
        : 0,
  };
  return (
    <Animated.View
      entering={reduced ? REDUCED_IN : BACKDROP_IN}
      exiting={reduced ? REDUCED_OUT : BACKDROP_OUT}
      style={[StyleSheet.absoluteFill, reach]}
    >
      <BlurView
        tint={dark ? "systemChromeMaterialDark" : "systemChromeMaterialLight"}
        intensity={75}
        style={StyleSheet.absoluteFill}
      />
      <Pressable
        // VoiceOver cancels with the quote's own button.
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        onPress={() => {
          selectionHaptic();
          clearMatterReply(props.threadKey);
        }}
        style={[StyleSheet.absoluteFill, dark ? styles.scrimDark : styles.scrimLight]}
      />
    </Animated.View>
  );
}

/**
 * Isolated quoted message floating directly above the composer during focused reply mode.
 * Lives inside the keyboard-sticky dock (above the measured overlay) so it tracks the keyboard
 * without disturbing the underlying transcript's bottom inset.
 */
export function ChatFocusedReplyStage(props: {
  readonly threadKey: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const reply = useMatterReply(props.threadKey);
  if (reply === null) return null;
  return <FocusedReplyBody threadKey={props.threadKey} record={reply} style={props.style} />;
}

function FocusedReplyBody(props: {
  readonly threadKey: string;
  readonly record: ResponseContextRecord;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const { height: windowHeight } = useWindowDimensions();
  const scale = useMatterTextScale();
  const fontFamily = useInterfaceFontFamilies().regular;
  const bot = useBotChat();
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const botAccent = useBotChatAccent();
  const tintBubble = useMatterTintFill();
  const tintBubbleInk = useMatterFillInk();
  const sentPreference = useSentBubbleColor();
  const reduced = useReducedMotion();
  const parentOpaque = use(GlassOpaqueContext);
  const [entered, setEntered] = useState(false);

  const stageEntering = (reduced ? FadeIn.duration(200) : FadeInDown.duration(220))
    .easing(REPLY_EASE)
    .reduceMotion(ReduceMotion.Never)
    .withCallback((finished) => {
      "worklet";
      if (finished) scheduleOnRN(setEntered, true);
    });

  const { record } = props;
  const role = resolveReplyRole(record);
  const isUser = role === "user";
  const subagentTitles = record.subagents?.length
    ? record.subagents.map((subagent) => subagent.title).join(", ")
    : null;
  const { environmentId, threadId } = record.citation;
  const instanceId = useQuietThreadShell({ environmentId, threadId })?.source.modelSelection
    .instanceId;
  const provider = useRemoteEnvironmentRuntime(environmentId)?.serverConfig?.providers.find(
    (candidate) => candidate.instanceId === instanceId,
  );
  const author =
    subagentTitles ??
    (isUser
      ? null
      : (bot?.name ??
        (provider && (PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.displayName))));
  const heading = author
    ? gt`Replying to ${{ titles: author }}`
    : isUser
      ? gt`Replying to yourself`
      : gt`Replying to assistant`;
  const quote = replyQuoteBlocks(matterReplySource(record));
  const blocks = quote.length > 0 ? quote : [{ kind: "text" as const, text: record.label }];

  const userFill = isUser
    ? (sentPreference ?? botAccent?.bubble ?? (bot !== null ? tintBubble : null))
    : null;
  const userInk = isUser
    ? sentPreference !== null
      ? MatterColors.white
      : (botAccent?.ink ?? (bot !== null ? tintBubbleInk : null))
    : null;
  const maxBubbleHeight = Math.max(88, Math.min(220, Math.round(windowHeight * 0.28)));
  const fontSize = Math.round((bot?.direct ? 15 : 17) * scale);
  const lineHeight = Math.round(22 * scale);

  return (
    <Animated.View
      entering={stageEntering}
      exiting={reduced ? REDUCED_OUT : STAGE_OUT}
      pointerEvents="box-none"
      style={[styles.stage, { paddingHorizontal: margin }, props.style]}
    >
      <GlassOpaqueContext value={parentOpaque && entered}>
        <View style={styles.headerRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`${{ heading }}: ${{ excerpt: blocks.map((block) => block.text).join("\n") }}`}
            accessibilityHint={gt`Shows the message in the chat`}
            onPress={() => {
              selectionHaptic();
              clearMatterReply(props.threadKey);
              jumpToMatterReplyTarget(record);
            }}
            style={({ pressed }) => [styles.headingRow, pressed ? styles.pressed : null]}
          >
            <MSymbol name="arrowshape.turn.up.left.fill" size={12 * scale} color="secondaryLabel" />
            <MText
              variant="footnote"
              weight="600"
              color="secondaryLabel"
              numberOfLines={1}
              style={styles.headingText}
            >
              {heading}
            </MText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel reply`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            onPress={() => {
              selectionHaptic();
              clearMatterReply(props.threadKey);
            }}
            style={({ pressed }) => [styles.closeHit, pressed ? styles.pressed : null]}
          >
            <GlassControl radius={CLOSE_CIRCLE / 2} style={styles.closeCircle}>
              <MSymbol name="xmark" size={14} weight="semibold" color="label" />
            </GlassControl>
          </Pressable>
        </View>

        <View
          style={[
            styles.bubbleShell,
            isUser ? styles.alignTrailing : styles.alignLeading,
            { maxHeight: maxBubbleHeight },
            bot !== null ? styles.botBubble : styles.bubble,
            bot?.direct && !isUser ? { backgroundColor: BOT_BUBBLE[scheme].fill } : null,
            userFill !== null ? { backgroundColor: userFill } : null,
          ]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            style={styles.scroll}
          >
            {blocks.map((block, index) => (
              <Text
                // oxlint-disable-next-line react/no-array-index-key -- a quote's blocks never reorder and two may read alike
                key={index}
                style={[
                  styles.bubbleText,
                  block.kind === "code"
                    ? {
                        fontFamily: MOBILE_MONO_FONT_FAMILIES.system,
                        fontSize: Math.round(13 * Math.min(scale, 1.6)),
                        lineHeight: Math.round(18 * Math.min(scale, 1.6)),
                      }
                    : { fontSize, lineHeight, fontFamily },
                  index > 0 ? styles.nextBlock : null,
                  bot?.direct && !isUser ? { color: BOT_BUBBLE[scheme].ink } : null,
                  userInk !== null ? { color: userInk } : null,
                ]}
              >
                {block.text}
              </Text>
            ))}
          </ScrollView>
        </View>
      </GlassOpaqueContext>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  scrimDark: { backgroundColor: "rgba(0, 0, 0, 0.34)" },
  scrimLight: { backgroundColor: "rgba(255, 255, 255, 0.24)" },
  stage: { paddingBottom: 10, gap: 8 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  headingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    paddingLeft: 4,
  },
  headingText: { flexShrink: 1 },
  closeHit: {
    minWidth: MatterSpace.hit,
    minHeight: MatterSpace.hit,
    alignItems: "flex-end",
    justifyContent: "center",
    marginVertical: -6,
  },
  closeCircle: {
    width: CLOSE_CIRCLE,
    height: CLOSE_CIRCLE,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
  bubbleShell: {
    maxWidth: "86%",
    backgroundColor: BUBBLE_COLOR,
    borderRadius: 20,
    borderCurve: "continuous",
    overflow: "hidden",
    shadowColor: "#000000",
    shadowOpacity: 0.14,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
  },
  alignTrailing: { alignSelf: "flex-end" },
  alignLeading: { alignSelf: "flex-start" },
  bubble: {
    paddingHorizontal: BUBBLE_INSET_X,
    paddingVertical: BUBBLE_INSET_Y,
  },
  botBubble: {
    borderRadius: 19,
    paddingHorizontal: BOT_BUBBLE_INSET_X,
    paddingVertical: BOT_BUBBLE_INSET_Y,
  },
  // A growing scroll view fills its parent up to `maxHeight` however short the words are.
  scroll: { flexGrow: 0 },
  bubbleText: { color: MatterColors.label },
  nextBlock: { marginTop: 8 },
});
