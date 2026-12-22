import { readAloudController } from "../../../read-aloud/playback";
import { alertReadAloudError } from "../../../read-aloud/ReadAloudButton";
import { useReadAloudSettings } from "../../../read-aloud/useReadAloudSettings";
import { useAtomValue } from "@effect/atom-react";
import {
  extractReplyExcerpt,
  resolveReplyRole,
} from "@t3tools/client-runtime/matter/message-reply";
import { stripReplyMarkdownToPlainText } from "@t3tools/client-runtime/matter/message-reply";
import type { SteerReceipt } from "@t3tools/client-runtime/matter/steer-receipt";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { MessageId, TurnItemId } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { renderCodexInlineDirectivesAsMarkdown } from "@t3tools/shared/codexMarkdownDirectives";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { hasThreadLinks, threadLinkRefs } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useGT, useMessages, plural, part, n } from "gt-react-native";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  type LayoutChangeEvent,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useAnimatedRef } from "react-native-reanimated";

import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { splitMarkdownDetails } from "../../../../lib/markdownDetails";
import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import { withChipIcon } from "../../../../native/useEnrichedLinkVariants";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { readThreadShell, useLiveThreadLinkLabels } from "../../../../state/entities";
import { useV2ItemSupport } from "../../../../state/v2-item-support";
import { useThreadChipIcons } from "../../../threads/useThreadChipIcons";
import { useModelMentions } from "../../../../state/model-mentions";
import { useLinkedEnvironments } from "../../../../state/peerLinks";
import { environmentThreadDetails } from "../../../../state/threads";
import { MatterReplyHighlight } from "../../replies/MatterReplyHighlight.matter";
import {
  jumpToMatterReplyTarget,
  matterLeadingReply,
  matterReplyBubbleText,
  replyToMatterMessage,
} from "../../replies/matterReplies";
import { useMatterTextScale } from "../../kit/useMatterTextScale";
import { MatterStreamingMessageScope } from "../../streaming/MatterStreamingMessageScope.matter";
import { DisclosureChevron, useAccessibilityLines } from "./DisclosureChevron";
import { BotActivityLine } from "./bot/BotActivityLine";
import {
  ACCESSIBILITY_FONT_SCALE,
  BOT_BUBBLE_INSET_X,
  BOT_BUBBLE_INSET_Y,
  BOT_GUTTER,
  BOT_WORK_INDENT,
  BUBBLE_INSET_X,
  BUBBLE_INSET_Y,
  SENDER_NAME_INSET,
  useBotChat,
  BOT_BUBBLE,
} from "./bot/BotChatContext";
import { BubbleFit, fittedBubbleWidth, forgetBubbleFit, ProseFit } from "./bot/BubbleFit";
import { bubbleMeasureRuns, canFitBubble, glueLinkSeparators } from "./bot/botChatRows";
import { BotMessageFrame } from "./bot/BotMessageFrame";
import { DUO_STAGE, stageBubbleWidth, useStageAccent } from "./bot/duoStage";
import {
  StageBlock,
  StageBubble,
  StageSentBubble,
  StageSlideRow,
  SENT_SLACK,
  useStageBubble,
} from "./bot/StageBubble";
import { slideBlocks } from "./bot/slideBlocks";
import { MATTER_BOT_CARD_RECEIPT, MATTER_CHAT_CARDS } from "./cards";
import { WORK_GLYPH_WEIGHT, workStepGlyph } from "./cards/workGlyph";
import { useWorkLane } from "./cards/workLane";
import { ChatAttachments } from "./ChatAttachments";
import { useDeferredWorkGroup, WorkGroupLoadingSkeleton } from "./ChatDeferredWork";
import { ChatFoldBody } from "./ChatMotionHeight";
import { ChatRoomDeliveryRow, isRoomDelivery } from "./ChatRoomDeliveryRow";
import { ChatSwipeToReply } from "./ChatSwipeToReply";
import { ChatAssignment } from "../bots/BotChatAssignments";
import { ChatArtifactLinks, ArtifactVersion } from "../bots/BotChatArtifacts";
import { ChatDesignTurnCards } from "../canvas/ChatDesignTurnCards";
import { PhoneResultLink } from "../phone/PhoneResultLink";
import { BUBBLE_COLOR, BUBBLE_HEX, useChatGround } from "./chatColors";
import { hasMarkdownTable } from "./chatMarkdown";
import {
  ChatMessageMenu,
  chatMessageAccessibility,
  chatReplyLinkActions,
  type ChatMessageMenuItem,
} from "./ChatMessageMenu";
import {
  PREVIEW_SOURCE_CHARS,
  chatPreviewRuns,
  chatPreviewSource,
  type ChatPreviewRun,
} from "./chatReplyExcerpt";
import { textExceedsHeight } from "./chatTextMetrics";
import { useChatTranscript } from "./ChatTranscriptContext";
import { reactionControls } from "./MessageReactions";
import {
  reactionMessageId,
  SENT_ROW_LEAD,
  sentSpacing,
  STAGE_BUBBLE_GAP,
} from "./chatTranscriptRows";
import { useChatSlideColumn } from "./chatSlide";
import type {
  ChatAssistantItem,
  ChatPendingMessage,
  ChatRow,
  ChatTurnEntry,
  ChatUserItem,
  ChatWorkGroup,
} from "./chatTranscriptRows";
import { chatWorkLabel } from "./chatWorkLabel";
import { useMatterForkFromRun } from "./useMatterForkFromRun";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { useSentBubbleColor } from "../ui/messageBubbleColor";
import { MatterColors, MatterSpace, useMatterTintBubble } from "../ui/tokens";

const BUBBLE_MAX_FRACTION = 0.8;
const BUBBLE_FOLD_LINES = 14;
const BUBBLE_FOLD_CHARS = 900;
/** Room a bot's bubble leaves at the trailing edge, so it never reads as the reader's own. */
const BOT_BUBBLE_TRAILING = 24;
/** A bot chat's bubbles stop here on a wide page, as Messages' do, so lines stay readable. */
const BOT_BUBBLE_MAX = 400;

/** At accessibility sizes a bot chat's bubbles take the column, or a line would hold a word. */
function useBotBubbleMax(fontScale: number): number {
  const metrics = useNativeLayoutMetrics();
  if (fontScale > ACCESSIBILITY_FONT_SCALE) return Number.POSITIVE_INFINITY;
  return metrics?.hasHinge && Math.min(metrics.width, metrics.height) >= 600 ? 640 : BOT_BUBBLE_MAX;
}

const NO_TEXT_ATOM = Atom.make<string | null>(null);

/** One transcript row. Only a streaming reply re-renders per token; every other row is stable. */
export function ChatRowView(props: { readonly row: ChatRow }) {
  const { row } = props;
  const { margin, columnWidth, environmentId, threadId, slide, stage } = useChatTranscript();
  const bot = useBotChat();
  const { fontScale } = useWindowDimensions();
  const maximum = useBotBubbleMax(fontScale);
  const frame = { paddingHorizontal: margin };
  const divider =
    row.timeDividerMs === undefined ? null : <ChatTimeDivider atMs={row.timeDividerMs} />;
  const column = { width: columnWidth, alignSelf: "center" as const };
  // A bot's lines and steps start past its avatar column, on its bubbles' edge.
  const botIndent = bot === null || bot.direct ? null : styles.botIndent;
  const workLeft = BOT_WORK_INDENT - (bot?.direct ? BOT_GUTTER : 0);
  const workIndent = bot === null ? null : { paddingLeft: workLeft };
  // A bot's steps nest under its activity line, their glyph on the line's words.
  const lane = useWorkLane();
  const stepIndent = bot === null ? null : { paddingLeft: workLeft + lane.lane + lane.gap };
  const slidRef = useAnimatedRef<View>();
  const slid = (content: ReactNode) =>
    stage && slide ? (
      <StageSlideRow slide={slide} content={slidRef}>
        {content}
      </StageSlideRow>
    ) : (
      content
    );
  // A bot chat keeps Messages' rhythm: a run from one sender sits close, a new sender stands apart.
  switch (row.kind) {
    case "user":
      return (
        <View style={[frame, sentSpacing(row, bot !== null, stage !== null)]}>
          {divider}
          <SentColumn width={columnWidth}>
            {isRoomDelivery(row.item.text) ? (
              <ChatRoomDeliveryRow text={row.item.text} />
            ) : (
              <ChatUserRow
                joinsPrevious={row.joinsPrevious === true}
                joinsNext={row.joinsNext === true}
                messageId={row.item.messageId}
                origin={row.item}
                reactable={reactionMessageId(row.entry, threadId) !== null}
                memoryUpkeep={row.entry.memoryUpkeep}
                itemId={row.item.id}
                text={row.item.text}
                context={row.item.context}
                attachments={row.item.attachments}
                scheduledTaskId={row.item.scheduledTaskId}
                startedAtMs={DateTime.toEpochMillis(row.item.startedAt ?? row.item.updatedAt)}
                pending={null}
                steer={bot?.direct ? null : row.steer}
              />
            )}
            {row.entry.visibility === "local" &&
            row.entry.sourceThreadId === threadId &&
            row.item.threadId === threadId &&
            row.item.createdBy === "user" ? (
              <ChatAssignment item={row.item} />
            ) : null}
            <PhoneResultLink environmentId={environmentId} messageId={row.item.messageId} />
          </SentColumn>
        </View>
      );
    case "pending":
      return (
        <View style={[frame, sentSpacing(row, bot !== null, stage !== null)]}>
          {divider}
          <SentColumn width={columnWidth}>
            <ChatUserRow
              joinsPrevious={row.joinsPrevious === true}
              joinsNext={row.joinsNext === true}
              messageId={row.message.messageId as MessageId}
              itemId={null}
              text={row.message.text}
              context={row.message.context}
              attachments={[]}
              scheduledTaskId={undefined}
              startedAtMs={row.message.createdAtMs}
              pending={row.message}
              steer={null}
            />
          </SentColumn>
        </View>
      );
    case "assistant":
      return (
        <View
          style={[
            frame,
            bot !== null
              ? [
                  divider
                    ? styles.dividerFrame
                    : row.afterCard
                      ? styles.afterCard
                      : row.botLead === true
                        ? styles.botLeadFrame
                        : styles.botRunFrame,
                  stage ? styles.stageFrame : null,
                  stage && !divider && !row.afterCard
                    ? row.botLead === true
                      ? styles.stageLeadFrame
                      : styles.stageRunFrame
                    : null,
                ]
              : [
                  styles.assistantFrame,
                  // Its work is hidden: a turn's gap where the header was keeps back-to-back
                  // replies apart.
                  row.groups.length > 0 && !row.groups.some((group) => group.open)
                    ? styles.assistantAfterHiddenWork
                    : null,
                ],
          ]}
        >
          {divider}
          <View style={column}>
            {bot === null ? (
              <ChatAssistantRow
                entry={row.entry}
                reactable={reactionMessageId(row.entry, threadId) !== null}
                item={row.item}
                final={row.final}
                groups={row.groups}
              />
            ) : (
              <BotMessageFrame bot={bot} lead={row.botLead === true} last={row.botLast === true}>
                <ChatAssistantRow
                  entry={row.entry}
                  reactable={reactionMessageId(row.entry, threadId) !== null}
                  item={row.item}
                  final={row.final}
                  groups={row.groups}
                  bubble={{
                    speaker: bot.name,
                    lead: row.botLead === true,
                    last: row.botLast === true,
                    maxTextWidth: Math.max(
                      120,
                      (stage
                        ? stageBubbleWidth(columnWidth, fontScale > ACCESSIBILITY_FONT_SCALE)
                        : Math.min(
                            columnWidth - (bot.direct ? 0 : BOT_GUTTER) - BOT_BUBBLE_TRAILING,
                            maximum,
                          )) -
                        2 * BOT_BUBBLE_INSET_X,
                    ),
                  }}
                />
              </BotMessageFrame>
            )}
            {row.final &&
            row.item.runId &&
            row.entry.visibility === "local" &&
            row.entry.sourceThreadId === threadId &&
            row.item.threadId === threadId ? (
              <View style={botIndent}>
                <ChatArtifactLinks runId={row.item.runId} />
                <ChatDesignTurnCards runId={row.item.runId} />
              </View>
            ) : null}
          </View>
        </View>
      );
    case "card":
      return (
        <View
          style={[
            frame,
            bot?.direct ? (divider ? styles.dividerFrame : styles.afterCard) : styles.cardFrame,
          ]}
        >
          {divider}
          {slid(
            <View ref={slidRef} collapsable={false} style={[column, botIndent]}>
              {row.artifact !== undefined ? (
                <ArtifactVersion owner={{ environmentId, threadId }} revision={row.artifact} />
              ) : (
                <ChatCard entry={row.entry} />
              )}
            </View>,
          )}
        </View>
      );
    case "work-group":
      return (
        <View style={frame}>
          <View style={[column, workIndent]}>
            {bot === null ? (
              <ChatWorkGroupHeader group={row.group} />
            ) : (
              <BotActivityLine group={row.group} />
            )}
          </View>
        </View>
      );
    case "work":
      return (
        <View
          style={[frame, row.last ? (bot === null ? styles.workLast : styles.botStepLast) : null]}
        >
          <View style={[column, stepIndent]}>
            <ChatWorkRow entry={row.entry} />
          </View>
        </View>
      );
  }
}

/** What the reader sent, on the pane's trailing edge. */
function SentColumn(props: { readonly width: number; readonly children: ReactNode }) {
  const { slide } = useChatTranscript();
  const live = useChatSlideColumn(slide, props.width);
  return (
    <Animated.View style={[{ alignSelf: slide === null ? "center" : "flex-start" }, live]}>
      {props.children}
    </Animated.View>
  );
}

function recentDay(at: Date): "today" | "yesterday" | null {
  const day = new Date();
  if (at.toDateString() === day.toDateString()) return "today";
  day.setDate(day.getDate() - 1);
  return at.toDateString() === day.toDateString() ? "yesterday" : null;
}

/** The time a bot chat picks up again, centred over the message that follows. */
function ChatTimeDivider(props: { readonly atMs: number }) {
  const gt = useGT();
  const { slide, stage } = useChatTranscript();
  const live = useChatSlideColumn(slide, "auto");
  const at = new Date(props.atMs);
  if (stage === null) {
    return (
      <MText variant="caption1" align="center" color="secondaryInk" style={styles.timeDivider}>
        {at.toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
        })}
      </MText>
    );
  }
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = recentDay(at);
  return (
    <Animated.View style={[slide === null ? null : styles.slidingDivider, live]}>
      <MText
        variant="footnote"
        align="center"
        color="secondaryInk"
        style={[styles.stageTimeDivider, stage.colors ? { color: stage.colors.time } : null]}
      >
        {day === "today"
          ? gt({ context: "a time over a chat message, e.g. Today 7:34 PM" })`Today ${{ time }}`
          : day === "yesterday"
            ? gt({
                context: "a time over a chat message, e.g. Yesterday 7:34 PM",
              })`Yesterday ${{ time }}`
            : `${at.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`}
      </MText>
    </Animated.View>
  );
}

function plainMessageText(text: string): string {
  return composerFileLinksToPlainText(
    replaceComposerContextReferences(text, (reference) => reference.label),
  );
}

/**
 * The reader's own message, or one the outbox still holds. Both draw here so the row stays
 * mounted when the server takes the message, and its entrance never replays.
 */
function ChatUserRow(props: {
  readonly joinsPrevious: boolean;
  readonly joinsNext: boolean;
  readonly messageId: MessageId;
  readonly reactable?: boolean;
  readonly origin?: ChatUserItem;
  readonly memoryUpkeep?: boolean | undefined;
  readonly itemId: TurnItemId | null;
  readonly text: string;
  readonly context: ChatUserItem["context"];
  readonly attachments: ChatUserItem["attachments"];
  readonly scheduledTaskId: ChatUserItem["scheduledTaskId"];
  readonly startedAtMs: number;
  readonly pending: ChatPendingMessage | null;
  readonly steer: SteerReceipt | "earlier" | null;
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const bot = useBotChat();
  const receipt = useSteerReceiptText(bot?.direct ? null : props.steer, transcript.agentName);
  const [expanded, setExpanded] = useState(false);
  const tintBubble = useMatterTintBubble();
  const presentation = resolveUserMessagePresentation({
    id: props.messageId,
    memoryUpkeep: props.memoryUpkeep,
    ...(props.origin
      ? {
          createdBy: props.origin.createdBy,
          creationSource: props.origin.creationSource,
          senderThreadId: props.origin.senderThreadId,
        }
      : {}),
    role: "user",
    text: props.text,
    context: props.context,
    scheduledTaskId: props.scheduledTaskId,
  });
  const sender =
    presentation.attribution === "guest"
      ? (presentation.guestName ?? gt`Guest`)
      : presentation.attribution === "automation"
        ? presentation.watchRetry
          ? gt`Automation retry`
          : gt({ context: "label above a chat message a scheduled task sent" })`Automation`
        : presentation.attribution === "agent"
          ? (presentation.assignmentFrom ??
            gt({ context: "label above a chat message another agent sent" })`Agent`)
          : presentation.attribution === "t3code"
            ? gt`Sent by T3 Code`
            : null;
  const bubbleText = plainMessageText(
    matterReplyBubbleText(presentation.text, props.context),
  ).trim();
  const { height: windowHeight, fontScale } = useWindowDimensions();
  const botChat = bot !== null;
  const botAccent = useStageAccent("bubble");
  const preference = useSentBubbleColor();
  const userPreference = sender === null ? preference : null;
  const fill = userPreference ?? botAccent?.bubble ?? (botChat ? tintBubble : null);
  const bubbleInk =
    userPreference !== null
      ? MatterColors.white
      : (botAccent?.ink ?? (botChat ? MatterColors.white : null));
  const insetX = botChat ? BOT_BUBBLE_INSET_X : BUBBLE_INSET_X;
  const maximum = useBotBubbleMax(fontScale);
  const bubbleWidth = Math.min(
    Math.round(transcript.columnWidth * BUBBLE_MAX_FRACTION),
    botChat ? maximum : Number.POSITIVE_INFINITY,
  );
  const long =
    bubbleText.length > BUBBLE_FOLD_CHARS || bubbleText.split("\n").length > BUBBLE_FOLD_LINES;
  const folded = long && !expanded;
  const canReply = transcript.canReply && props.pending === null;
  const { itemId } = props;
  const reactions = reactionControls(
    props.reactable ? transcript.reactions : null,
    props.messageId,
    gt,
  );
  const startUserReply =
    canReply && itemId !== null && bubbleText.length > 0
      ? () =>
          replyToMatterMessage({
            role: "user",
            environmentId: transcript.environmentId,
            threadId: transcript.threadId,
            messageId: props.messageId,
            itemId,
            text: bubbleText,
          })
      : null;
  const menu = useMessageMenu(
    reactions.items,
    () => bubbleText,
    false,
    canReply && itemId !== null
      ? {
          disabled: false,
          onPress: () =>
            replyToMatterMessage({
              role: "user",
              environmentId: transcript.environmentId,
              threadId: transcript.threadId,
              messageId: props.messageId,
              itemId,
              text: bubbleText,
            }),
        }
      : null,
  );
  const scale = Math.max(fontScale, 1);
  // Chosen from the whole text, not a layout pass, so the menu's SwiftUI view never switches type.
  const tall = textExceedsHeight(bubbleText, {
    width: bubbleWidth - insetX * 2,
    fontSize: transcript.markdownStyle.fontSize * scale,
    lineHeight: transcript.markdownStyle.lineHeight * scale,
    limit: windowHeight * TALL_FRACTION,
  });
  // The lifted bubble takes the width the bubble has at rest.
  const [shownWidth, setShownWidth] = useState(bubbleWidth);
  const caption =
    props.pending === null || props.pending.acknowledged
      ? null
      : props.pending.queued
        ? gt({ context: "a sent chat message waiting for the running turn to end" })`Queued`
        : gt`Sending…`;
  const pendingAttachments = props.pending?.attachmentCount ?? 0;
  const bubbleRef = useAnimatedRef<View>();
  const stageCorners = {
    borderRadius: DUO_STAGE.bubbleRadius,
    borderTopRightRadius: props.joinsPrevious ? DUO_STAGE.joinedRadius : DUO_STAGE.bubbleRadius,
    borderBottomRightRadius: props.joinsNext ? DUO_STAGE.joinedRadius : DUO_STAGE.bubbleRadius,
  };
  const framed = (bubble: ReactNode) =>
    transcript.stage && transcript.slide && fill !== null ? (
      <StageSentBubble
        slide={transcript.slide}
        content={bubbleRef}
        fill={fill}
        corners={stageCorners}
      >
        {bubble}
      </StageSentBubble>
    ) : (
      bubble
    );

  return (
    <View style={styles.userRow}>
      <MatterReplyHighlight messageId={props.messageId} />
      {props.attachments.length > 0 ? (
        <ChatAttachments
          environmentId={transcript.environmentId}
          attachments={props.attachments}
          quoteSource={
            props.reactable && props.origin && transcript.pdfBotId
              ? { botId: transcript.pdfBotId, item: props.origin }
              : null
          }
          width={Math.min(bubbleWidth, 300)}
          align="trailing"
          onPreview={transcript.onPreview}
          messageActions={menu.filter(
            (item) => item.reaction || (bubbleText.length > 0 && item.id === "reply"),
          )}
        />
      ) : null}
      {presentation.assignmentFrom ? (
        <View
          accessibilityElementsHidden
          style={[styles.assignment, botChat ? styles.botSender : null]}
        >
          <MSymbol name="bubble.left" size={13} weight="medium" color="secondaryLabel" />
          <MText
            variant={botChat ? "caption1" : "footnote"}
            weight="600"
            color="secondaryLabel"
            numberOfLines={1}
          >
            {presentation.assignmentFrom}
          </MText>
        </View>
      ) : sender !== null ? (
        <MText
          accessibilityElementsHidden
          variant={botChat ? "caption1" : "footnote"}
          color="secondaryLabel"
          numberOfLines={presentation.memoryUpkeep ? undefined : 1}
          style={[styles.caption, botChat ? styles.botSender : null]}
        >
          {sender}
        </MText>
      ) : null}
      <ChatReplyHeader text={props.text} context={props.context} maxWidth={bubbleWidth} />
      {bubbleText.length > 0 ? (
        <ChatSwipeToReply
          enabled={startUserReply !== null}
          align="trailing"
          onReply={() => startUserReply?.()}
        >
          {framed(
            <ChatMessageMenu
              items={menu}
              preview={
                tall
                  ? {
                      runs: [{ kind: "text", text: bubbleText.slice(0, PREVIEW_SOURCE_CHARS) }],
                      width: Math.min(shownWidth, bubbleWidth),
                      fontSize: transcript.markdownStyle.fontSize,
                      fontFamily: transcript.markdownStyle.fontFamily,
                      bubble:
                        fill !== null
                          ? { light: fill, dark: fill, ink: bubbleInk ?? MatterColors.white }
                          : BUBBLE_HEX,
                    }
                  : null
              }
              style={{ maxWidth: bubbleWidth }}
            >
              <View
                ref={bubbleRef}
                onLayout={(event) => setShownWidth(Math.ceil(event.nativeEvent.layout.width))}
                {...chatMessageAccessibility(
                  receipt === null
                    ? gt`${{ sender: sender ?? gt({ context: "who sent a chat message, read by VoiceOver" })`You` }}: ${{ message: bubbleText }}`
                    : gt({
                        context: "a steer message read by VoiceOver, then its delivery receipt",
                      })`${{ sender: sender ?? gt({ context: "who sent a chat message, read by VoiceOver" })`You` }}: ${{ message: bubbleText.replace(/[.!?…]+$/u, "") }}. ${{ receipt: receipt.spoken }}`,
                  long
                    ? [
                        ...menu,
                        {
                          id: "fold",
                          title: folded ? gt`Show more` : gt`Show less`,
                          onPress: () => setExpanded((open) => !open),
                        },
                      ]
                    : menu,
                )}
                style={[
                  styles.bubble,
                  { maxWidth: bubbleWidth },
                  botChat ? styles.botUserBubble : null,
                  transcript.stage
                    ? stageCorners
                    : bot?.direct
                      ? {
                          borderRadius: 19,
                          borderTopRightRadius: props.joinsPrevious ? 6 : 19,
                          borderBottomRightRadius: props.joinsNext ? 6 : 19,
                        }
                      : null,
                  fill !== null ? { backgroundColor: fill } : null,
                ]}
              >
                <Text
                  // Fabric re-measures scaled text only when a prop changes, and reports no new lines when
                  // only its bubble's width does, so a live text size or window change remounts it.
                  key={`${fontScale}:${bubbleWidth}`}
                  style={[
                    styles.bubbleText,
                    {
                      fontSize: transcript.markdownStyle.fontSize,
                      lineHeight: transcript.markdownStyle.lineHeight,
                      fontFamily: transcript.markdownStyle.fontFamily,
                    },
                    bubbleInk !== null ? { color: bubbleInk } : null,
                    transcript.stage ? styles.stageSentText : null,
                  ]}
                  {...(folded ? { numberOfLines: BUBBLE_FOLD_LINES - 2 } : {})}
                >
                  {bubbleText}
                </Text>
                {transcript.stage ? <View style={styles.stageSlack} /> : null}
                {long ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
                    onPress={() => {
                      selectionHaptic();
                      setExpanded((open) => !open);
                    }}
                    style={styles.foldButton}
                  >
                    <MText
                      variant="subheadline"
                      weight="600"
                      {...(bubbleInk !== null
                        ? { style: { color: bubbleInk } }
                        : { color: "blue" })}
                    >
                      {folded ? gt`Show more` : gt`Show less`}
                    </MText>
                  </Pressable>
                ) : null}
              </View>
            </ChatMessageMenu>,
          )}
        </ChatSwipeToReply>
      ) : null}
      {reactions.chips}
      {receipt !== null ? (
        <SteerReceiptCaption receipt={receipt} />
      ) : (
        <ChatPendingCaption
          sinceMs={props.startedAtMs}
          text={
            caption !== null && pendingAttachments > 0
              ? gt`${{ status: caption }} · ${plural(
                  { count: pendingAttachments },
                  { one: part`${n} attachment`, other: part`${n} attachments` },
                )}`
              : caption
          }
        />
      )}
    </View>
  );
}

interface SteerReceiptText {
  readonly label: string;
  readonly status: string | null;
  /** When the agent read it, set after the status in regular weight, as Messages sets "Read". */
  readonly time: string | null;
  readonly failed: boolean;
  readonly spoken: string;
}

function receiptTime(atMs: number): string {
  const at = new Date(atMs);
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleTimeString(
    [],
    today
      ? { hour: "numeric", minute: "2-digit" }
      : { weekday: "short", hour: "numeric", minute: "2-digit" },
  );
}

/** A steer's line under its bubble: that it was one, and, on the newest message, its receipt. */
function useSteerReceiptText(
  steer: SteerReceipt | "earlier" | null,
  agentName: string | null,
): SteerReceiptText | null {
  const gt = useGT();
  if (steer === null) return null;
  const label = gt({
    context: "label under a chat message sent into the agent's running turn",
  })`Steer`;
  const status =
    steer === "earlier"
      ? null
      : steer.kind === "delivered"
        ? gt({ context: "steer receipt: the running turn has the message" })`Delivered`
        : steer.kind === "read"
          ? agentName === null
            ? gt({ context: "steer receipt: the agent read the message; its time follows" })`Seen`
            : gt({
                context: "steer receipt: the named agent read the message; its time follows",
              })`Seen by ${{ agent: agentName }}`
          : steer.kind === "not-delivered"
            ? gt({
                context: "steer receipt: Stop ended the turn before the agent read it",
              })`Not Delivered`
            : gt({
                context:
                  "steer receipt: the turn ended before the agent read it, so it started a new one",
              })`Sent as New Turn`;
  const time = steer !== "earlier" && steer.kind === "read" ? receiptTime(steer.atMs) : null;
  const said = time === null ? status : `${status} ${time}`;
  return {
    label,
    status,
    time,
    failed: steer !== "earlier" && steer.kind === "not-delivered",
    spoken: said === null ? label : gt`${{ label }}, ${{ status: said }}`,
  };
}

/**
 * Like Messages' receipt under the newest message: secondary ink on the bubble's trailing edge,
 * the state in semibold, cross-fading in place as it changes, so the row's height never moves for
 * it. VoiceOver reads it with the bubble.
 */
function SteerReceiptCaption(props: { readonly receipt: SteerReceiptText }) {
  const { label, status, time, failed } = props.receipt;
  return (
    <Animated.View
      key={`${label}|${status ?? ""}|${time ?? ""}`}
      entering={CAPTION_IN}
      exiting={CAPTION_OUT}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.captionRow, styles.receiptRow]}
    >
      <MText variant="footnote" color="secondaryLabel" style={styles.caption}>
        {status === null ? label : `${label} · `}
        {status === null ? null : (
          <Text style={failed ? styles.receiptFailed : styles.receiptStatus}>{status}</Text>
        )}
        {time === null ? null : ` ${time}`}
      </MText>
    </Animated.View>
  );
}

/** A send that lands sooner than this never shows "Sending…", so the row doesn't grow and fold. */
const CAPTION_DELAY_MS = 700;
const CAPTION_IN = FadeIn.duration(200).reduceMotion(ReduceMotion.Never);
const CAPTION_OUT = FadeOut.duration(160).reduceMotion(ReduceMotion.Never);

/**
 * "Sending…" or "Queued" under a sent bubble, shown only when sending takes a while. It fades in
 * and out while the row's shell springs to its new height.
 */
function ChatPendingCaption(props: { readonly text: string | null; readonly sinceMs: number }) {
  const [due, setDue] = useState(() => Date.now() - props.sinceMs >= CAPTION_DELAY_MS);
  const waiting = !due && props.text !== null;
  const { sinceMs } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the caption appears only once sending has taken a while
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setDue(true), CAPTION_DELAY_MS - (Date.now() - sinceMs));
    return () => clearTimeout(timer);
  }, [waiting, sinceMs]);
  const text = due ? props.text : null;
  if (text === null) return null;
  return (
    <Animated.View key={text} entering={CAPTION_IN} exiting={CAPTION_OUT} style={styles.captionRow}>
      <MText variant="footnote" color="secondaryLabel" style={styles.caption}>
        {text}
      </MText>
    </Animated.View>
  );
}

/**
 * An assistant reply. While it streams, only this row reads the live text. With work details
 * hidden, a tap on its text unfolds or folds its turn's work (`groups`).
 */
function ChatAssistantRow(props: {
  readonly entry: ChatTurnEntry;
  readonly item: ChatAssistantItem;
  readonly reactable: boolean;
  readonly final: boolean;
  readonly groups: ReadonlyArray<ChatWorkGroup>;
  /** In a bot chat: a bubble fitted to the text, at most this wide, read with the bot's name. */
  readonly bubble?: {
    readonly lead: boolean;
    readonly last: boolean;
    readonly speaker: string;
    readonly maxTextWidth: number;
  };
}) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { item, groups, bubble } = props;
  const stepsOpen = groups.some((group) => group.open);
  // A bot's reply reads as a plain message: its tool calls come back only from its menu.
  const bot = useBotChat();
  const botChat = bot !== null;
  const { stage } = transcript;
  const botTone = BOT_BUBBLE[useColorScheme() === "dark" ? "dark" : "light"];
  const botFill = stage?.colors?.bubble ?? botTone.fill;
  const round = stage ? DUO_STAGE.bubbleRadius : 19;
  const joined = stage ? DUO_STAGE.joinedRadius : 6;
  const corners =
    bot?.direct && bubble
      ? {
          borderRadius: round,
          borderTopLeftRadius: bubble.lead ? round : joined,
          borderBottomLeftRadius: bubble.last ? round : joined,
        }
      : null;
  const toggleSteps =
    groups.length === 0
      ? null
      : () => {
          selectionHaptic();
          if (!stepsOpen) transcript.requestReveal(groups[0]!.key);
          for (const group of groups) transcript.onToggleGroup(group.key, !stepsOpen);
        };
  const liveText = useAtomValue(
    item.streaming
      ? environmentThreadDetails.assistantMessageTextAtom(
          { environmentId: transcript.environmentId, threadId: transcript.threadId },
          item.id,
        )
      : NO_TEXT_ATOM,
  );
  const text = liveText ?? item.text;
  const { environmentId, threadId } = transcript;
  // Actions read the text as they run, so a token never changes the menu's native props.
  const read = () =>
    (item.streaming
      ? appAtomRegistry.get(
          environmentThreadDetails.assistantMessageTextAtom({ environmentId, threadId }, item.id),
        )
      : null) ?? item.text;
  const reactions = reactionControls(
    props.reactable ? transcript.reactions : null,
    item.messageId,
    gt,
  );
  const startAssistantReply = () =>
    replyToMatterMessage({
      role: "assistant",
      environmentId,
      threadId,
      messageId: item.messageId,
      itemId: item.id,
      text: read(),
    });
  const menu = useMessageMenu(
    reactions.items,
    read,
    true,
    transcript.canReply
      ? {
          // Listed while it streams, so the open menu keeps its shape when the reply ends.
          disabled: item.streaming,
          onPress: startAssistantReply,
        }
      : null,
  );
  const speech = useReadAloudSettings();
  const support = useV2ItemSupport({
    environmentId,
    sourceThreadId: props.entry.sourceThreadId,
    sourceItemId: props.entry.sourceItemId,
  });
  const { fork, busy: forking } = useMatterForkFromRun(
    environmentId,
    () => readThreadShell({ environmentId, threadId })?.title ?? "",
  );
  const canFork =
    !botChat &&
    !item.streaming &&
    transcript.canReply &&
    transcript.externalEntries === null &&
    item.runId !== null &&
    canForkProjectedAssistantItem({
      projectedItem: props.entry,
      capabilities: support.providerSession?.capabilities,
    });
  const hasText = text.trim().length > 0;
  if (canFork && item.runId !== null) {
    const runId = item.runId;
    menu.push({
      id: "fork",
      title: gt`Fork from this response`,
      symbol: "arrow.triangle.branch",
      disabled: forking,
      onPress: () => fork({ sourceThreadId: props.entry.sourceThreadId, runId }),
    });
  }
  if (
    hasText &&
    !item.streaming &&
    speech.provider !== "off" &&
    transcript.externalEntries === null
  ) {
    const id = [environmentId, threadId, item.messageId].join(":");
    menu.push({
      id: "read-aloud",
      title: gt`Read aloud`,
      symbol: "speaker.wave.2",
      onPress: async () => {
        await readAloudController.toggle(id, read(), speech);
        alertReadAloudError(id, gt`Could not read aloud`);
      },
    });
  }
  if (botChat && toggleSteps !== null) {
    menu.push({
      id: "tool-calls",
      title: stepsOpen ? gt`Hide Tool Calls` : gt`Show Tool Calls`,
      symbol: "wrench.adjustable",
      onPress: toggleSteps,
    });
  }
  const table = hasText && hasMarkdownTable(text);
  const tableCard =
    table &&
    transcript.externalEntries !== null &&
    text
      .trim()
      .split("\n")
      .every((line) => line.includes("|"));
  const { card } = useChatGround();
  // A bubble hugs its text, as Messages fits its bubbles: a line the markdown view measures
  // itself, and a wrapped reply its longest line, once a hidden copy has found it.
  const textWidth = bubble === undefined ? transcript.columnWidth : bubble.maxTextWidth;
  const outerWidth = bubble === undefined ? textWidth : textWidth + 2 * BOT_BUBBLE_INSET_X;
  const [shownWidth, setShownWidth] = useState<number | null>(null);
  const stageBubble = useStageBubble(text);
  const { fontScale } = useWindowDimensions();
  const fitKey = `${fontScale}:${textWidth}:${text}`;
  const [fit, setFit] = useState<{ readonly key: string; readonly width: number } | null>(null);
  const fitWidth =
    bubble === undefined || item.streaming || stage
      ? undefined
      : (fittedBubbleWidth(fitKey) ?? (fit?.key === fitKey ? fit.width : undefined));
  // The reply's own view lays out at the fit; were it ever to wrap one more line there than at the
  // full width, the bubble goes back to the full width.
  const [fullHeight, setFullHeight] = useState<{
    readonly key: string;
    readonly height: number;
  } | null>(null);
  const [unfit, setUnfit] = useState<string | null>(null);
  const keptFit = unfit === fitKey ? undefined : fitWidth;
  // Only a reply that took the full width wraps; a shorter one already hugs its line.
  const fitting =
    bubble !== undefined &&
    !stage &&
    !item.streaming &&
    fitWidth === undefined &&
    shownWidth !== null &&
    shownWidth >= textWidth - 1 &&
    canFitBubble(text);
  // At accessibility sizes inline code breaks mid-token by the markdown view's own rules, so only
  // its own layout can fit it.
  const measureRuns = fitting ? bubbleMeasureRuns(text) : null;
  const proseRuns =
    fontScale > ACCESSIBILITY_FONT_SCALE && measureRuns?.some((run) => run.code)
      ? null
      : measureRuns;
  // A streaming reply fades its words in as one view; it falls into blocks once it is whole.
  const slideAs = item.streaming ? "whole" : "blocks";
  const markdownBody = (
    <ChatAssistantMarkdown
      markdown={text}
      tableBleed={bubble === undefined ? transcript.tableBleed : 0}
      {...(bubble === undefined ? {} : { bubbleTextWidth: textWidth, slideAs })}
      {...(toggleSteps === null || botChat ? {} : { onTextPress: toggleSteps })}
    />
  );
  const plain = stripReplyMarkdownToPlainText(text);
  const source = chatPreviewSource(text, item.streaming);
  const parsed = chatPreviewRuns(source);
  // A reply that is only an image or a rule has no text to lift; its source stands in.
  const runs: ChatPreviewRun[] =
    parsed.length > 0 || !hasText
      ? parsed
      : [{ kind: "quote", text: source.includes("![") ? gt`Image` : source.trim() }];
  // A bubble lifts as itself; one too tall for that lifts as a cut copy. A reply that streams in
  // keeps lifting as itself, since adding a preview rebuilds the menu's SwiftUI view.
  const { height: windowHeight } = useWindowDimensions();
  const scale = Math.max(fontScale, 1);
  const [streamedIn] = useState(item.streaming);
  const lifts =
    bubble !== undefined &&
    (streamedIn ||
      !textExceedsHeight(text, {
        width: textWidth,
        fontSize: transcript.markdownStyle.fontSize * scale,
        lineHeight: transcript.markdownStyle.lineHeight * scale,
        limit: windowHeight * TALL_REPLY_FRACTION,
      }));
  const bubbleRef = useAnimatedRef<View>();
  const framed = (menuView: ReactNode) =>
    stage && transcript.slide && bubble ? (
      <StageBubble
        slide={transcript.slide}
        content={bubbleRef}
        natural={stageBubble.natural}
        whole={fontScale > ACCESSIBILITY_FONT_SCALE}
        fill={botFill}
        corners={corners}
      >
        {menuView}
      </StageBubble>
    ) : (
      menuView
    );
  return (
    <View>
      <MatterReplyHighlight messageId={item.messageId} />
      {fitting && proseRuns !== null ? (
        <ProseFit
          fitKey={fitKey}
          maxWidth={textWidth}
          runs={proseRuns}
          textStyle={{
            fontSize: transcript.markdownStyle.fontSize,
            lineHeight: transcript.markdownStyle.lineHeight,
            fontFamily: transcript.markdownStyle.fontFamily,
          }}
          // The markdown view sets inline code at 0.9 of the text's size (EnrichedMarkdownText).
          codeStyle={{
            fontFamily: transcript.markdownStyle.monoFontFamily,
            fontSize: (transcript.markdownStyle.fontSize ?? 17) * 0.9,
          }}
          onFit={(width) => setFit({ key: fitKey, width })}
        />
      ) : fitting ? (
        <BubbleFit
          fitKey={fitKey}
          maxWidth={textWidth}
          onFit={(width) => setFit({ key: fitKey, width })}
        >
          {markdownBody}
        </BubbleFit>
      ) : null}
      {hasText ? (
        // With no bubble to lift, a reply's text lifts on the platter. It offers Reply once finished.
        <ChatSwipeToReply
          enabled={transcript.canReply && !item.streaming}
          onReply={startAssistantReply}
        >
          {framed(
            <ChatMessageMenu
              items={menu}
              preview={
                lifts
                  ? null
                  : {
                      runs,
                      width:
                        bubble === undefined
                          ? textWidth
                          : Math.min(shownWidth ?? textWidth, textWidth) + 2 * BOT_BUBBLE_INSET_X,
                      fontSize: transcript.markdownStyle.fontSize,
                      fontFamily: transcript.markdownStyle.fontFamily,
                      ...(bubble === undefined
                        ? {}
                        : {
                            bubble: bot?.direct
                              ? {
                                  light: stage?.colors?.bubble ?? botTone.surface,
                                  dark: botTone.surface,
                                  ink: stage?.colors?.ink ?? botTone.ink,
                                }
                              : BUBBLE_HEX,
                          }),
                    }
              }
              style={bubble === undefined ? { width: outerWidth } : { maxWidth: outerWidth }}
            >
              <View
                ref={bubbleRef}
                {...(bubble === undefined
                  ? {}
                  : {
                      onLayout: (event: LayoutChangeEvent) => {
                        const { width, height } = event.nativeEvent.layout;
                        setShownWidth(Math.ceil(width) - 2 * BOT_BUBBLE_INSET_X);
                        if (stage) {
                          stageBubble.measured(width, outerWidth);
                          return;
                        }
                        if (keptFit === undefined) setFullHeight({ key: fitKey, height });
                        else if (fullHeight?.key === fitKey && height > fullHeight.height + 0.5) {
                          forgetBubbleFit(fitKey);
                          setUnfit(fitKey);
                        }
                      },
                    })}
                style={[
                  bubble === undefined
                    ? { width: outerWidth }
                    : {
                        maxWidth: outerWidth,
                        ...(keptFit === undefined
                          ? {}
                          : { width: keptFit + 2 * BOT_BUBBLE_INSET_X }),
                      },
                  bubble !== undefined
                    ? [
                        styles.botBubble,
                        corners,
                        { backgroundColor: bot?.direct ? botFill : BUBBLE_COLOR },
                      ]
                    : tableCard
                      ? [styles.tableCard, { backgroundColor: card }]
                      : null,
                ]}
                {...chatMessageAccessibility(
                  bubble === undefined ? plain : `${bubble.speaker}, ${plain}`,
                  [
                    ...menu,
                    ...(toggleSteps === null || botChat
                      ? []
                      : [
                          { id: "activate", title: "", onPress: toggleSteps },
                          {
                            id: "steps",
                            title: stepsOpen ? gt`Hide Steps` : gt`Show Steps`,
                            onPress: toggleSteps,
                          },
                        ]),
                    ...chatReplyLinkActions(text, (href) => transcript.links.onLinkPress?.(href)),
                  ],
                )}
                {...(toggleSteps === null || botChat
                  ? {}
                  : {
                      accessibilityHint: stepsOpen
                        ? gt`Hides the steps the agent took`
                        : gt`Shows the steps the agent took`,
                    })}
              >
                {corners && !stage ? (
                  <View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      corners,
                      { borderWidth: 0.5, borderColor: botFill },
                    ]}
                  />
                ) : null}
                <MatterStreamingMessageScope streaming={item.streaming} imageWidth={textWidth}>
                  {keptFit === undefined ? (
                    markdownBody
                  ) : (
                    // A point of room past the ink, inside the bubble's padding, so the view never
                    // wraps a line the measure fit.
                    <View style={styles.fitSlack}>{markdownBody}</View>
                  )}
                </MatterStreamingMessageScope>
                {tableCard && bubble === undefined ? <TableEdgeFades bleed={0} /> : null}
              </View>
            </ChatMessageMenu>,
          )}
        </ChatSwipeToReply>
      ) : null}
      {(item.attachments?.length ?? 0) > 0 ? (
        <View style={styles.assistantAttachments}>
          <ChatAttachments
            environmentId={transcript.environmentId}
            attachments={item.attachments ?? []}
            quoteSource={
              props.reactable && transcript.pdfBotId ? { botId: transcript.pdfBotId, item } : null
            }
            width={Math.min(bubble?.maxTextWidth ?? transcript.columnWidth, 360)}
            align="leading"
            onPreview={transcript.onPreview}
            messageActions={menu.filter(
              (entry) => entry.reaction || (hasText && entry.id === "reply"),
            )}
          />
        </View>
      ) : null}
      {reactions.chips}
      {table && bubble === undefined && transcript.tableBleed > 0 ? (
        <TableEdgeFades bleed={transcript.tableBleed} />
      ) : null}
    </View>
  );
}

/**
 * A wide table scrolls past the column into the margins, where nothing else reaches: fading them
 * toward the page's edges shows which way there is more.
 */
function TableEdgeFades(props: { readonly bleed: number }) {
  const ground = useChatGround();
  const color = props.bleed > 0 ? ground.hex : ground.card;
  const fade = (side: "left" | "right") => ({
    [side]: -props.bleed,
    width: props.bleed || 12,
    experimental_backgroundImage: `linear-gradient(to ${side === "left" ? "right" : "left"}, ${color}, ${color}00)`,
  });
  return (
    <>
      <View pointerEvents="none" style={[styles.tableFade, fade("left")]} />
      <View pointerEvents="none" style={[styles.tableFade, fade("right")]} />
    </>
  );
}

function useMessageMenu(
  reactions: readonly ChatMessageMenuItem[],
  read: () => string,
  markdown: boolean,
  reply: { readonly onPress: () => void; readonly disabled: boolean } | null,
): ChatMessageMenuItem[] {
  const gt = useGT();
  const { onSelectText } = useChatTranscript();
  const items: ChatMessageMenuItem[] = [
    ...reactions,
    {
      id: "copy",
      title: gt`Copy`,
      symbol: "doc.on.doc",
      onPress: () => copyTextWithHaptic(read()),
    },
    {
      id: "select",
      title: gt`Select Text`,
      symbol: "text.cursor",
      onPress: () => onSelectText({ text: read(), markdown }),
    },
    {
      id: "share",
      title: gt`Share`,
      symbol: "square.and.arrow.up",
      onPress: () =>
        void Share.share({ message: read() }).catch((cause: unknown) =>
          console.error("Failed to share message.", cause),
        ),
    },
  ];
  return reply === null
    ? items
    : [
        {
          id: "reply",
          title: gt`Reply`,
          symbol: "arrowshape.turn.up.left.fill",
          onPress: reply.onPress,
          ...(reply.disabled ? { disabled: true } : {}),
        },
        ...items,
      ];
}

/** Past this share of the window a message no longer lifts whole; its opening lines lift instead. */
const TALL_FRACTION = 0.5;
/** The same for a reply's bubble, before the gaps between its blocks. Past it UIKit squashes the lift. */
const TALL_REPLY_FRACTION = 0.6;

export function ChatAssistantMarkdown(props: {
  readonly markdown: string;
  /** How far a table may scroll past the text on each side; none on the select-text sheet. */
  readonly tableBleed?: number;
  /** A tap on plain text; links, images and code blocks keep their own taps. */
  readonly onTextPress?: () => void;
  /**
   * A bot's bubble: a chip leaves room for the "·" glued after it, so a separator never starts
   * a line, and inline code reads in the text's own ink.
   */
  readonly bubbleTextWidth?: number;
  /** What moves its height with the flat Duo's sidebar: each block, in its own view, or all of it. */
  readonly slideAs?: "blocks" | "whole";
}) {
  const transcript = useChatTranscript();
  const bubbleTextWidth = props.bubbleTextWidth;
  const textStyle = {
    ...transcript.markdownStyle,
    ...(props.tableBleed ? { tableBleed: props.tableBleed } : {}),
    ...(bubbleTextWidth === undefined
      ? {}
      : {
          pillMaxWidth: Math.max(
            1,
            bubbleTextWidth - Math.ceil(transcript.markdownStyle.fontSize * 0.8),
          ),
          inlineCodeColor: transcript.markdownStyle.color,
        }),
  };
  const m = useMessages();
  const { environmentId } = transcript;
  const markdown = useLiveThreadLinkLabels(
    bubbleTextWidth === undefined ? props.markdown : glueLinkSeparators(props.markdown),
    environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.markdown) ? environmentId : null,
      hasThreadLinks(props.markdown)
        ? threadLinkRefs(props.markdown, environmentId).map((ref) => ref.environmentId)
        : [],
    ),
  );
  const models = useModelMentions(environmentId, markdown);
  const chipIcons = useThreadChipIcons(environmentId, markdown);
  const { onTextPress } = props;
  const links = {
    ...transcript.links,
    linkCustomization: (href: string) =>
      withChipIcon(transcript.links.linkCustomization?.(href), chipIcons.get(href)),
  };
  const { slide } = transcript;
  const blocks = props.slideAs === "blocks" && slide ? slideBlocks(markdown) : null;
  if (blocks && slide) {
    return blocks.map((block, index) => (
      // A finished reply's blocks neither move nor go.
      // oxlint-disable-next-line react/no-array-index-key
      <StageBlock key={index} slide={slide} gap={block.gap}>
        <SelectableMarkdownText
          markdown={renderCodexInlineDirectivesAsMarkdown(block.markdown)}
          textStyle={textStyle}
          models={models}
          {...links}
        />
      </StageBlock>
    ));
  }
  const whole = splitMarkdownDetails(markdown, m).map((block) =>
    block.kind === "details" ? (
      <ChatDetailsFold
        key={`details:${block.sourceOffset}`}
        summary={block.summary}
        initiallyOpen={block.open}
      >
        <SelectableMarkdownText
          markdown={renderCodexInlineDirectivesAsMarkdown(block.body)}
          textStyle={transcript.markdownStyle}
          models={models}
          {...links}
        />
      </ChatDetailsFold>
    ) : block.markdown.trim().length > 0 ? (
      <SelectableMarkdownText
        key={`markdown:${block.sourceOffset}`}
        markdown={renderCodexInlineDirectivesAsMarkdown(block.markdown)}
        textStyle={textStyle}
        models={models}
        {...links}
        {...(onTextPress === undefined ? {} : { onTextPress: () => onTextPress() })}
      />
    ) : null,
  );
  return props.slideAs && slide ? (
    <StageBlock slide={slide} gap={0}>
      {whole}
    </StageBlock>
  ) : (
    whole
  );
}

/** A `<details>` block in a reply, folded the way the reply asked. */
function ChatDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(props.initiallyOpen);
  return (
    <View style={styles.details}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded: open }}
        onPress={() => {
          selectionHaptic();
          setOpen((value) => !value);
        }}
        style={({ pressed }) => [styles.detailsSummary, { opacity: pressed ? 0.6 : 1 }]}
      >
        <DisclosureChevron open={open} />
        <MText variant="subheadline" weight="500" style={styles.flexText}>
          {props.summary}
        </MText>
      </Pressable>
      <ChatFoldBody open={open}>{props.children}</ChatFoldBody>
    </View>
  );
}

function ChatCard(props: { readonly entry: ChatTurnEntry }) {
  const transcript = useChatTranscript();
  const Card =
    props.entry.item.type === "user_message"
      ? MATTER_BOT_CARD_RECEIPT
      : MATTER_CHAT_CARDS[props.entry.item.type];
  if (!Card) return null;
  return (
    <Card
      itemId={props.entry.item.id}
      environmentId={transcript.environmentId}
      threadId={transcript.threadId}
      entry={props.entry}
    />
  );
}

/** What a sent message replies to, over its bubble; a tap scrolls to the quoted message. */
function ChatReplyHeader(props: {
  readonly text: string;
  readonly context: ChatUserItem["context"];
  readonly maxWidth: number;
}) {
  const gt = useGT();
  const lines = useAccessibilityLines();
  const glyph = 11 * useMatterTextScale();
  const record = matterLeadingReply(props.text, props.context);
  if (record === null) return null;
  const author = record.subagents?.length
    ? record.subagents.map((subagent) => subagent.title).join(", ")
    : resolveReplyRole(record) === "user"
      ? gt({ context: "author of the message a sent reply quotes" })`You`
      : gt({ context: "author of the message a sent reply quotes" })`Assistant`;
  const excerpt = extractReplyExcerpt(record.citation.text) || record.label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`In reply to ${{ author }}: ${{ excerpt }}`}
      accessibilityHint={gt`Shows the quoted message`}
      hitSlop={{ top: 10, bottom: 6, left: 10, right: 10 }}
      onPress={() => {
        selectionHaptic();
        jumpToMatterReplyTarget(record);
      }}
      style={({ pressed }) => [
        styles.replyHeader,
        { maxWidth: props.maxWidth, opacity: pressed ? 0.55 : 1 },
      ]}
    >
      <MSymbol name="arrowshape.turn.up.left.fill" size={glyph} color="secondaryLabel" />
      <MText
        variant="footnote"
        color="secondaryLabel"
        numberOfLines={lines}
        style={styles.flexText}
      >
        <MText variant="footnote" color="secondaryLabel" weight="600">
          {author}
        </MText>
        {"  "}
        {excerpt}
      </MText>
    </Pressable>
  );
}

/** About as long as a row shell's spring takes to settle (`MATTER_SPRING`). */
const REVEAL_AFTER_GROW_MS = 520;

/** "Worked for 2m 14s": a turn's thinking and tool calls, folded into one line. */
function ChatWorkGroupHeader(props: { readonly group: ChatWorkGroup }) {
  const gt = useGT();
  const m = useMessages();
  const transcript = useChatTranscript();
  const { group } = props;
  const elapsedMs = group.endedAtMs - group.startedAtMs;
  // Steps with no completion time (Aside's thoughts) span a millisecond; that is no duration.
  const label = group.earlier
    ? gt`Earlier work`
    : group.live
      ? gt`Working`
      : elapsedMs < 1000
        ? gt`Worked`
        : gt`Worked for ${{ duration: formatDuration(elapsedMs, m) }}`;
  const steps = gt`${plural(
    { count: group.count },
    { one: part`${n} step`, other: part`${n} steps` },
  )}`;
  const lines = useAccessibilityLines();
  const deferred = useDeferredWorkGroup(group, () =>
    transcript.onToggleGroup(group.key, !group.open),
  );
  const ref = useRef<ComponentRef<typeof View>>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a reply's tap opened this group above the end-anchored view; bring it in once mounted
  useLayoutEffect(() => {
    if (!transcript.takeReveal(group.key)) return;
    // The steps grow upward over the reply's spring; only a header that ends above the top scrolls in.
    // No cleanup: a re-render must not cancel it, and an unmounted header has no ref.
    setTimeout(() => {
      if (ref.current !== null) transcript.onReveal(ref.current, true);
    }, REVEAL_AFTER_GROW_MS);
  }, [transcript, group.key]);
  return (
    <View>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={
          deferred.error === null ? `${label}, ${steps}` : `${label}, ${steps}, ${deferred.error}`
        }
        accessibilityState={{ expanded: group.open, busy: deferred.loading }}
        onPress={deferred.onPress}
        style={({ pressed }) => [styles.groupHeader, { opacity: pressed ? 0.55 : 1 }]}
      >
        <MText
          variant="subheadline"
          color="secondaryLabel"
          numberOfLines={lines}
          style={styles.flexText}
        >
          {label}
          {deferred.error === null ? null : ` · ${deferred.error}`}
        </MText>
        <DisclosureChevron open={group.open} />
      </Pressable>
      {deferred.loading ? <WorkGroupLoadingSkeleton /> : null}
    </View>
  );
}

/** One step inside an open group: package C's card for it, or its title on one line. */
function ChatWorkRow(props: { readonly entry: ChatTurnEntry }) {
  const transcript = useChatTranscript();
  const m = useMessages();
  const { glyph, lane, gap } = useWorkLane();
  const lines = useAccessibilityLines();
  const { item } = props.entry;
  const Card = MATTER_CHAT_CARDS[item.type];
  if (Card) {
    return (
      <Card
        itemId={item.id}
        environmentId={transcript.environmentId}
        threadId={transcript.threadId}
        entry={props.entry}
      />
    );
  }
  const running = item.status === "pending" || item.status === "running";
  const label = chatWorkLabel(item, transcript.workspaceRoot, m);
  return (
    <View style={[styles.workRow, { gap }]} accessible accessibilityLabel={label}>
      <View style={[styles.workGlyph, { width: lane }]}>
        <MSymbol
          name={workStepGlyph(item)}
          size={glyph}
          weight={WORK_GLYPH_WEIGHT}
          color={running ? "label" : "secondaryLabel"}
        />
      </View>
      <MText
        variant="footnote"
        color={running ? "label" : "secondaryLabel"}
        numberOfLines={lines}
        style={styles.flexText}
      >
        {label}
      </MText>
    </View>
  );
}

const styles = StyleSheet.create({
  assistantFrame: { paddingTop: 6, paddingBottom: 10 },
  assistantAfterHiddenWork: { paddingTop: 18 },
  timeDivider: { marginTop: 14, marginBottom: 8 },
  dividerFrame: { paddingBottom: 2 },
  afterCard: { paddingTop: 10, paddingBottom: 2 },
  botLeadFrame: { paddingTop: 12, paddingBottom: 2 },
  botRunFrame: { paddingTop: 2, paddingBottom: 2 },
  stageFrame: { paddingBottom: 0 },
  stageLeadFrame: { paddingTop: SENT_ROW_LEAD },
  stageRunFrame: { paddingTop: STAGE_BUBBLE_GAP },
  stageTimeDivider: { marginTop: DUO_STAGE.timeGapAbove, marginBottom: DUO_STAGE.timeGapBelow },
  cardFrame: { paddingVertical: 6 },
  workLast: { paddingBottom: 6 },
  // A step's row is taller than its line: the last gives the difference back, so the next bubble
  // sits as close below the steps as the line sits below the bubble before them.
  botStepLast: { marginBottom: -3 },
  // Text measures no taller than the room it is given, and the flat Duo's slide holds a bubble at
  // its old height while the text rewraps. The slack gives the text room and takes it back.
  stageSentText: { marginBottom: -SENT_SLACK },
  stageSlack: { height: SENT_SLACK, flexShrink: 0 },
  slidingDivider: { alignSelf: "flex-start" },
  userRow: { alignItems: "flex-end", gap: 6 },
  bubble: {
    backgroundColor: BUBBLE_COLOR,
    borderRadius: 20,
    borderCurve: "continuous",
    paddingHorizontal: BUBBLE_INSET_X,
    paddingVertical: BUBBLE_INSET_Y,
  },
  bubbleText: { color: MatterColors.label, maxWidth: "100%" },
  foldButton: { alignSelf: "flex-start", paddingTop: 6 },
  assignment: { paddingRight: 4, flexDirection: "row", alignItems: "center", gap: 5 },
  caption: { paddingRight: 4 },
  // In a bot's chat the sender sits just over its bubble, mirroring the bot's name.
  botSender: { paddingRight: SENDER_NAME_INSET, marginBottom: -4 },
  replyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 24,
    paddingRight: 4,
  },
  captionRow: { alignItems: "flex-end" },
  // Messages sets its receipt close under the bubble; the row's 6pt gap reads as a separate line.
  receiptRow: { marginTop: -3, marginBottom: 3 },
  receiptStatus: { fontWeight: "600" },
  receiptFailed: { color: MatterColors.red, fontWeight: "600" },
  assistantAttachments: { paddingTop: 8 },
  // Invisible: VoiceOver finds it after the reply's own text and links.
  details: { paddingVertical: 4 },
  tableCard: { borderRadius: 16, overflow: "hidden" },
  botIndent: { paddingLeft: BOT_GUTTER },
  fitSlack: { marginRight: -1 },
  botUserBubble: { paddingHorizontal: BOT_BUBBLE_INSET_X, paddingVertical: BOT_BUBBLE_INSET_Y },
  botBubble: {
    borderRadius: 20,
    borderCurve: "continuous",
    paddingHorizontal: BOT_BUBBLE_INSET_X,
    paddingVertical: BOT_BUBBLE_INSET_Y,
    overflow: "hidden",
  },
  tableFade: { position: "absolute", top: 0, bottom: 0 },
  detailsSummary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: MatterSpace.hit,
  },
  flexText: { flexShrink: 1 },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: MatterSpace.hit,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  workRow: { flexDirection: "row", alignItems: "center", minHeight: 30 },
  workGlyph: { alignItems: "center" },
});
