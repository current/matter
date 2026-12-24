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
import { approvedPlanMarkdown } from "@t3tools/client-runtime/matter/plan-approval";
import { resolveUserMessagePresentation } from "@t3tools/client-runtime/user-message";
import type { MessageId, TurnItemId } from "@t3tools/contracts";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { renderCodexInlineDirectivesAsMarkdown } from "@t3tools/shared/codexMarkdownDirectives";
import { hasThreadLinks, threadLinkRefs } from "@t3tools/shared/threadLinks";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { useGT, useMessages, plural, part, n } from "gt-react-native";
import {
  Fragment,
  use,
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
  type TextProps,
  useColorScheme,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion, useAnimatedRef } from "react-native-reanimated";

import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { splitMarkdownDetails } from "../../../../lib/markdownDetails";
import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import type { SelectableMarkdownTextProps } from "../../../../native/SelectableMarkdownText.types";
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
import { StageBlock, StageFill, StageFollow } from "./bot/StageBubble";
import { slideBlocks } from "./bot/slideBlocks";
import { MATTER_BOT_CARD_RECEIPT, MATTER_CHAT_CARDS } from "./cards";
import { SubagentBatchRow } from "./cards/SubagentRow";
import { WORK_GLYPH_WEIGHT, workStepGlyph } from "./cards/workGlyph";
import { useWorkLane } from "./cards/workLane";
import { ChatAttachments } from "./ChatAttachments";
import {
  ChatColumnBox,
  StageBubbleRoom,
  StageReplyScope,
  useBotBubbleMax,
  useRowColumn,
  useSentBubbleMax,
  stageReplyWidth,
} from "./ChatColumn";
import { useDeferredWorkGroup, WorkGroupLoadingSkeleton } from "./ChatDeferredWork";
import { ChatFoldBody } from "./ChatMotionHeight";
import { ChatPlanApprovedRow } from "./ChatPlanApprovedRow";
import { ChatRoomDeliveryRow, isRoomDelivery } from "./ChatRoomDeliveryRow";
import { ChatSwipeToReply } from "./ChatSwipeToReply";
import { ChatAssignment } from "../bots/BotChatAssignments";
import { ChatArtifactLinks, ArtifactVersion } from "../bots/BotChatArtifacts";
import { ChatDesignTurnCards } from "../canvas/ChatDesignTurnCards";
import { PhoneResultLink } from "../phone/PhoneResultLink";
import { BUBBLE_COLOR, useChatGround } from "./chatColors";
import { CHAT_ACTIVITY, CHAT_ROW_FOOT } from "./chatSpacing";
import { hasMarkdownTable, proseOpeningInset } from "./chatMarkdown";
import {
  ChatMessageMenu,
  chatMessageAccessibility,
  chatReplyLinkActions,
  type ChatMessageMenuItem,
} from "./ChatMessageMenu";
import { ChatColumnContext, useChatTranscript } from "./ChatTranscriptContext";
import { reactionControls } from "./MessageReactions";
import {
  reactionMessageId,
  chatRowShape,
  SENT_ROW_LEAD,
  sentSpacing,
  STAGE_BUBBLE_GAP,
} from "./chatTranscriptRows";
import { useChatSlideShift } from "./chatSlide";
import type {
  ChatAssistantItem,
  ChatPendingMessage,
  ChatRow,
  ChatTurnEntry,
  ChatUserItem,
  ChatWorkGroup,
} from "./chatTranscriptRows";
import { useStepsWords } from "./chatStepsWords";
import { chatWorkLabel } from "./chatWorkLabel";
import { useMatterForkFromRun } from "./useMatterForkFromRun";
import { selectionHaptic } from "../ui/haptics";
import { useMachineAway } from "../machines/useMachineAway";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useSentBubbleColor } from "../ui/messageBubbleColor";
import {
  MatterColors,
  MatterSpace,
  useMatterFillInk,
  useMatterTint,
  useMatterTintFill,
} from "../ui/tokens";

const BUBBLE_FOLD_LINES = 14;
const BUBBLE_FOLD_CHARS = 900;
/** Room a bot's bubble leaves at the trailing edge, so it never reads as the reader's own. */
const BOT_BUBBLE_TRAILING = 24;

const NO_TEXT_ATOM = Atom.make<string | null>(null);

/** One transcript row. Only a streaming reply re-renders per token; every other row is stable. */
export function ChatRowView(props: { readonly row: ChatRow }) {
  const { row } = props;
  const { margin, environmentId, threadId, stage } = useChatTranscript();
  const { width: columnWidth } = useRowColumn();
  const bot = useBotChat();
  const { fontScale } = useWindowDimensions();
  const maximum = useBotBubbleMax();
  const frame = { paddingHorizontal: margin };
  // A bot's chat spaces its rows itself; an agent's take the shared table's.
  const space = { paddingTop: row.lead ?? 0, paddingBottom: CHAT_ROW_FOOT[chatRowShape(row)] };
  const divider =
    row.timeDividerMs === undefined ? null : <ChatTimeDivider atMs={row.timeDividerMs} />;
  // A bot's lines and steps start past its avatar column, on its bubbles' edge.
  const botIndent = bot === null || bot.direct ? null : styles.botIndent;
  const workLeft = BOT_WORK_INDENT - (bot?.direct ? BOT_GUTTER : 0);
  const workIndent = bot === null ? null : { paddingLeft: workLeft };
  // A bot's steps nest under its activity line, their glyph on the line's words.
  const lane = useWorkLane();
  const stepIndent = bot === null ? null : { paddingLeft: workLeft + lane.lane + lane.gap };
  // On the flat Duo's stage what follows a bubble rides its foot as the sidebar slides.
  const After = stage ? StageFollow : Fragment;
  const Card = stage ? StageBlock : Fragment;
  // A bot chat keeps Messages' rhythm: a run from one sender sits close, a new sender stands apart.
  switch (row.kind) {
    case "user":
      return (
        <View style={[frame, sentSpacing(row, bot !== null, stage !== null)]}>
          {divider}
          <SentColumn>
            {isRoomDelivery(row.item.text) ? (
              <ChatRoomDeliveryRow text={row.item.text} />
            ) : approvedPlanMarkdown(row.item.text) !== null ? (
              <ChatPlanApprovedRow text={row.item.text} />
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
          <SentColumn>
            {approvedPlanMarkdown(row.message.text) !== null ? (
              <ChatPlanApprovedRow text={row.message.text} />
            ) : (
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
            )}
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
              : space,
          ]}
        >
          {divider}
          <ChatColumnBox>
            {bot === null ? (
              <ChatAssistantRow
                entry={row.entry}
                reactable={reactionMessageId(row.entry, threadId) !== null}
                item={row.item}
                sideAnswer={row.sideAnswer}
                final={row.final}
                groups={row.groups}
              />
            ) : (
              <BotMessageFrame bot={bot} lead={row.botLead === true} last={row.botLast === true}>
                <ChatAssistantRow
                  entry={row.entry}
                  reactable={reactionMessageId(row.entry, threadId) !== null}
                  item={row.item}
                  sideAnswer={row.sideAnswer}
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
              <After>
                <View style={botIndent}>
                  <ChatArtifactLinks runId={row.item.runId} />
                  <ChatDesignTurnCards runId={row.item.runId} />
                </View>
              </After>
            ) : null}
          </ChatColumnBox>
        </View>
      );
    case "card":
      return (
        <View
          style={[
            frame,
            bot === null
              ? space
              : bot.direct
                ? divider
                  ? styles.dividerFrame
                  : styles.afterCard
                : styles.cardFrame,
          ]}
        >
          {divider}
          <Card>
            <ChatColumnBox style={botIndent}>
              {row.artifact !== undefined ? (
                <ArtifactVersion owner={{ environmentId, threadId }} revision={row.artifact} />
              ) : row.batch !== undefined ? (
                <ChatSubagentBatch batch={row.batch} />
              ) : (
                <ChatCard entry={row.entry} member={row.member === true} />
              )}
            </ChatColumnBox>
          </Card>
        </View>
      );
    case "work-group":
      return (
        <View style={[frame, bot === null ? space : null]}>
          <ChatColumnBox style={workIndent}>
            {bot === null ? (
              <ChatWorkGroupHeader group={row.group} />
            ) : (
              <BotActivityLine group={row.group} />
            )}
          </ChatColumnBox>
        </View>
      );
    case "work":
      return (
        <View style={[frame, bot === null ? space : row.last ? styles.botStepLast : null]}>
          <ChatColumnBox style={stepIndent}>
            <ChatWorkRow entry={row.entry} />
          </ChatColumnBox>
        </View>
      );
  }
}

/** What the reader sent, on the pane's trailing edge. */
function SentColumn(props: { readonly children: ReactNode }) {
  const { slide } = useChatTranscript();
  const { width } = use(ChatColumnContext);
  const live = useChatSlideShift(slide, 1);
  return (
    <Animated.View style={[{ width, alignSelf: slide === null ? "center" : "flex-start" }, live]}>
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
  const { width } = use(ChatColumnContext);
  const live = useChatSlideShift(slide, 0.5);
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
    <Animated.View style={[slide && { width, alignSelf: "flex-start" }, live]}>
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
  const tint = useMatterTint();
  const tintBubble = useMatterTintFill();
  const tintBubbleInk = useMatterFillInk();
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
  const botChat = bot !== null;
  const botAccent = useStageAccent("bubble");
  const preference = useSentBubbleColor();
  const userPreference = sender === null ? preference : null;
  const fill = userPreference ?? botAccent?.bubble ?? (botChat ? tintBubble : null);
  const bubbleInk =
    userPreference !== null
      ? MatterColors.white
      : (botAccent?.ink ?? (botChat ? tintBubbleInk : null));
  const bubbleWidth = useSentBubbleMax(useRowColumn());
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
  const directCorners = {
    borderRadius: 19,
    borderTopRightRadius: props.joinsPrevious ? 6 : 19,
    borderBottomRightRadius: props.joinsNext ? 6 : 19,
  };
  const stageFill = transcript.stage ? fill : null;
  const Words = stageFill === null ? Fragment : StageBlock;
  const After = transcript.stage ? StageFollow : Fragment;
  // On the stage the bubble's room holds it to the pane.
  const widest = transcript.stage ? null : { maxWidth: bubbleWidth };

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
      <ChatReplyHeader text={props.text} context={props.context} style={widest} />
      {bubbleText.length > 0 ? (
        <ChatSwipeToReply
          enabled={startUserReply !== null}
          align="trailing"
          onReply={() => startUserReply?.()}
        >
          <StageBubbleRoom side="sent">
            <ChatMessageMenu
              items={menu}
              corners={transcript.stage ? stageCorners : bot?.direct ? directCorners : null}
              style={widest}
            >
              <View
                ref={bubbleRef}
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
                  widest,
                  botChat ? styles.botUserBubble : null,
                  transcript.stage ? stageCorners : bot?.direct ? directCorners : null,
                  stageFill !== null
                    ? styles.stageBubble
                    : fill !== null
                      ? { backgroundColor: fill }
                      : null,
                ]}
              >
                {stageFill === null ? null : (
                  <StageFill
                    bubble={bubbleRef}
                    side="trailing"
                    whole={false}
                    color={stageFill}
                    corners={stageCorners}
                  />
                )}
                <Words>
                  <SentText
                    style={[
                      styles.bubbleText,
                      {
                        fontSize: transcript.markdownStyle.fontSize,
                        lineHeight: transcript.markdownStyle.lineHeight,
                        fontFamily: transcript.markdownStyle.fontFamily,
                      },
                      bubbleInk !== null ? { color: bubbleInk } : null,
                    ]}
                    {...(folded ? { numberOfLines: BUBBLE_FOLD_LINES - 2 } : {})}
                  >
                    {bubbleText}
                  </SentText>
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
                          : { style: { color: tint } })}
                      >
                        {folded ? gt`Show more` : gt`Show less`}
                      </MText>
                    </Pressable>
                  ) : null}
                </Words>
              </View>
            </ChatMessageMenu>
          </StageBubbleRoom>
        </ChatSwipeToReply>
      ) : null}
      {reactions.chips ? <After>{reactions.chips}</After> : null}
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

/**
 * A sent message's words. Fabric re-measures scaled text only when a prop changes, and reports no
 * new lines when only its bubble's width does, so a live text size or a new width remounts them.
 */
function SentText(props: TextProps) {
  const { fontScale } = useWindowDimensions();
  const width = useSentBubbleMax(use(ChatColumnContext));
  return <Text key={`${fontScale}:${width}`} {...props} />;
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
  const After = useChatTranscript().stage ? StageFollow : Fragment;
  return (
    <Animated.View
      key={`${label}|${status ?? ""}|${time ?? ""}`}
      entering={CAPTION_IN}
      exiting={CAPTION_OUT}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.captionRow, styles.receiptRow]}
    >
      <After>
        <MText variant="footnote" color="secondaryLabel" style={styles.caption}>
          {status === null ? label : `${label} · `}
          {status === null ? null : (
            <Text style={failed ? styles.receiptFailed : styles.receiptStatus}>{status}</Text>
          )}
          {time === null ? null : ` ${time}`}
        </MText>
      </After>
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
  const After = useChatTranscript().stage ? StageFollow : Fragment;
  const text = due ? props.text : null;
  if (text === null) return null;
  return (
    <Animated.View key={text} entering={CAPTION_IN} exiting={CAPTION_OUT} style={styles.captionRow}>
      <After>
        <MText variant="footnote" color="secondaryLabel" style={styles.caption}>
          <PendingWords text={text} />
        </MText>
      </After>
    </Animated.View>
  );
}

/** A message for a machine that can't be reached says what it waits for. */
function PendingWords(props: { readonly text: string }) {
  return useMachineAway(useChatTranscript().environmentId)?.pending ?? props.text;
}

/** Heads a side answer. The quote names the message only where the two can't sit together. */
function SideAnswerLabel(props: { readonly quote: string; readonly bubble: boolean }) {
  const gt = useGT();
  const { glyph, lane, gap } = useWorkLane();
  return (
    <View
      style={[
        styles.sideAnswerLabel,
        { gap: props.bubble ? 5 : gap },
        props.bubble ? styles.sideAnswerBubbleLabel : null,
      ]}
    >
      <View style={[styles.workGlyph, props.bubble ? null : { width: lane }]}>
        <MSymbol name="text.bubble" size={props.bubble ? 13 : glyph} color="secondaryLabel" />
      </View>
      <MText
        variant={props.bubble ? "footnote" : "rowDetail"}
        color="secondaryLabel"
        numberOfLines={1}
        style={styles.sideAnswerWords}
      >
        {props.quote ? gt`Quick answer to “${{ quote: props.quote }}”` : gt`Quick answer`}
      </MText>
    </View>
  );
}

/**
 * An assistant reply. While it streams, only this row reads the live text. With work details
 * hidden, a tap on its text unfolds or folds its turn's work (`groups`).
 */
function ChatAssistantRow(props: {
  readonly entry: ChatTurnEntry;
  readonly item: ChatAssistantItem;
  readonly sideAnswer: { readonly quote: string } | undefined;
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
  const messageMenu = useMessageMenu(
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
  const menu = [...messageMenu];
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
    !props.sideAnswer &&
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
  const { card, hex: ground } = useChatGround();
  // A bubble hugs its text, as Messages fits its bubbles: a line the markdown view measures
  // itself, and a wrapped reply its longest line, once a hidden copy has found it.
  const column = useRowColumn();
  const textWidth = bubble === undefined ? column.width : bubble.maxTextWidth;
  const outerWidth = bubble === undefined ? textWidth : textWidth + 2 * BOT_BUBBLE_INSET_X;
  const [shownWidth, setShownWidth] = useState<number | null>(null);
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
      tableBleed={bubble === undefined ? column.tableBleed : 0}
      {...(bubble === undefined ? {} : { bubbleTextWidth: textWidth, slideAs })}
      {...(toggleSteps === null || botChat ? {} : { onTextPress: toggleSteps })}
    />
  );
  const plain = stripReplyMarkdownToPlainText(text);
  const bubbleRef = useAnimatedRef<View>();
  const After = stage && bubble ? StageFollow : Fragment;
  // On the stage the bubble's room holds it to the pane.
  const widest = stage ? null : { maxWidth: outerWidth };
  const replyBody =
    keptFit === undefined ? (
      markdownBody
    ) : (
      // A point of room past the ink, inside the bubble's padding, so the view never wraps a line
      // the measure fit.
      <View style={styles.fitSlack}>{markdownBody}</View>
    );
  return (
    <View>
      <MatterReplyHighlight messageId={item.messageId} />
      {props.sideAnswer ? (
        <After>
          <SideAnswerLabel quote={props.sideAnswer.quote} bubble={bubble !== undefined} />
        </After>
      ) : null}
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
          <StageBubbleRoom side="reply">
            <ChatMessageMenu
              items={menu}
              corners={corners ?? (tableCard && bubble === undefined ? styles.tableCard : null)}
              {...(bubble === undefined && !tableCard ? { platter: ground } : {})}
              style={bubble === undefined ? { width: outerWidth } : widest}
            >
              <View
                ref={bubbleRef}
                {...(bubble === undefined || stage
                  ? {}
                  : {
                      onLayout: (event: LayoutChangeEvent) => {
                        const { width, height } = event.nativeEvent.layout;
                        setShownWidth(Math.ceil(width) - 2 * BOT_BUBBLE_INSET_X);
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
                        ...widest,
                        ...(keptFit === undefined
                          ? {}
                          : { width: keptFit + 2 * BOT_BUBBLE_INSET_X }),
                      },
                  bubble !== undefined
                    ? [
                        styles.botBubble,
                        corners,
                        stage
                          ? styles.stageBubble
                          : { backgroundColor: bot?.direct ? botFill : BUBBLE_COLOR },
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
                {corners && stage ? (
                  <StageFill
                    bubble={bubbleRef}
                    side="leading"
                    whole={fontScale > ACCESSIBILITY_FONT_SCALE}
                    color={botFill}
                    corners={corners}
                  />
                ) : corners ? (
                  <View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      corners,
                      { borderWidth: 0.5, borderColor: botFill },
                    ]}
                  />
                ) : null}
                {stage ? (
                  <StageReplyScope streaming={item.streaming}>{replyBody}</StageReplyScope>
                ) : (
                  <MatterStreamingMessageScope streaming={item.streaming} imageWidth={textWidth}>
                    {replyBody}
                  </MatterStreamingMessageScope>
                )}
                {tableCard && bubble === undefined ? <TableEdgeFades bleed={0} /> : null}
              </View>
            </ChatMessageMenu>
          </StageBubbleRoom>
        </ChatSwipeToReply>
      ) : null}
      {(item.attachments?.length ?? 0) > 0 ? (
        <After>
          <View style={styles.assistantAttachments}>
            <ChatAttachments
              environmentId={transcript.environmentId}
              attachments={item.attachments ?? []}
              quoteSource={
                props.reactable && transcript.pdfBotId ? { botId: transcript.pdfBotId, item } : null
              }
              width={Math.min(bubble?.maxTextWidth ?? column.width, 360)}
              align="leading"
              onPreview={transcript.onPreview}
              messageActions={menu.filter(
                (entry) => entry.reaction || (hasText && entry.id === "reply"),
              )}
            />
          </View>
        </After>
      ) : null}
      {reactions.chips ? <After>{reactions.chips}</After> : null}
      {table && bubble === undefined && column.tableBleed > 0 ? (
        <TableEdgeFades bleed={column.tableBleed} />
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
): readonly ChatMessageMenuItem[] {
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

/** Text that can hold a link: a Markdown one, a bare address or a mention. */
const MAY_LINK = /\]\(|\]\[|:\/\/|www\.|@/;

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
  /** What moves with the flat Duo's sidebar as it slides: each block, in its own view, or all of it. */
  readonly slideAs?: "blocks" | "whole";
  /** Quotes, tables and code keep copy menus of their own where no message menu is around them. */
  readonly blockMenus?: boolean;
}) {
  const transcript = useChatTranscript();
  const { bubbleTextWidth } = props;
  const textStyle = {
    ...transcript.markdownStyle,
    ...(props.tableBleed ? { tableBleed: props.tableBleed } : {}),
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
    blockMenus: props.blockMenus ?? false,
    linkCustomization: (href: string) =>
      withChipIcon(transcript.links.linkCustomization?.(href), chipIcons.get(href)),
  };
  const slideAs = transcript.stage ? props.slideAs : undefined;
  const blocks = slideAs === "blocks" ? slideBlocks(markdown) : null;
  if (blocks) {
    return blocks.map((block, index) => (
      // A finished reply's blocks neither move nor go.
      // oxlint-disable-next-line react/no-array-index-key
      <StageBlock key={index} gap={block.gap}>
        <ReplyMarkdown
          markdown={renderCodexInlineDirectivesAsMarkdown(block.markdown)}
          bubbleTextWidth={bubbleTextWidth}
          textStyle={textStyle}
          models={models}
          {...links}
        />
      </StageBlock>
    ));
  }
  const whole = splitMarkdownDetails(markdown, m).map((block, index) =>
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
      <ReplyMarkdown
        key={`markdown:${block.sourceOffset}`}
        markdown={renderCodexInlineDirectivesAsMarkdown(block.markdown)}
        bubbleTextWidth={bubbleTextWidth}
        textStyle={textStyle}
        {...(index === 0 ? { marginTop: proseOpeningInset(block.markdown, textStyle) } : {})}
        models={models}
        {...links}
        {...(onTextPress === undefined ? {} : { onTextPress: () => onTextPress() })}
      />
    ) : null,
  );
  return slideAs ? <StageBlock>{whole}</StageBlock> : whole;
}

/** On the stage only a link's chip needs the pane's width, and a new style parses its text again. */
function ReplyMarkdown({
  bubbleTextWidth,
  ...props
}: SelectableMarkdownTextProps & {
  readonly bubbleTextWidth: number | undefined;
}) {
  const { stage } = useChatTranscript();
  const { fontScale } = useWindowDimensions();
  if (bubbleTextWidth === undefined) return <SelectableMarkdownText {...props} />;
  const width =
    stage && MAY_LINK.test(props.markdown)
      ? stageReplyWidth(use(ChatColumnContext), fontScale)
      : bubbleTextWidth;
  const { fontSize, color } = props.textStyle;
  return (
    <SelectableMarkdownText
      {...props}
      textStyle={{
        ...props.textStyle,
        pillMaxWidth: Math.max(1, width - Math.ceil(fontSize * 0.8)),
        inlineCodeColor: color,
      }}
    />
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

function ChatSubagentBatch(props: {
  readonly batch: NonNullable<Extract<ChatRow, { kind: "card" }>["batch"]>;
}) {
  const { onToggleGroup } = useChatTranscript();
  const { key, open, entries } = props.batch;
  return (
    <SubagentBatchRow
      items={entries.flatMap(({ item }) => (item.type === "subagent" ? [item] : []))}
      open={open}
      onToggle={() => onToggleGroup(key, !open)}
    />
  );
}

function ChatCard(props: { readonly entry: ChatTurnEntry; readonly member: boolean }) {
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
      member={props.member}
    />
  );
}

/** What a sent message replies to, over its bubble; a tap scrolls to the quoted message. */
function ChatReplyHeader(props: {
  readonly text: string;
  readonly context: ChatUserItem["context"];
  readonly style: ViewStyle | null;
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
    <StageBubbleRoom side="sent">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`In reply to ${{ author }}: ${{ excerpt }}`}
        accessibilityHint={gt`Shows the quoted message`}
        hitSlop={{ top: 10, bottom: 6, left: 10, right: 10 }}
        onPress={() => {
          selectionHaptic();
          jumpToMatterReplyTarget(record);
        }}
        style={({ pressed }) => [styles.replyHeader, props.style, { opacity: pressed ? 0.55 : 1 }]}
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
    </StageBubbleRoom>
  );
}

/** About as long as a row shell's spring takes to settle (`MATTER_SPRING`). */
const REVEAL_AFTER_GROW_MS = 520;

/** "Worked for 2m 14s · 1 agent finished": what a turn did before its answer, on one line. */
function ChatWorkGroupHeader(props: { readonly group: ChatWorkGroup }) {
  const gt = useGT();
  const transcript = useChatTranscript();
  const { group } = props;
  const words = useStepsWords(group);
  const label = words.map(({ text }) => text).join(" · ");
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
        accessibilityLabel={[label, steps, deferred.error].filter(Boolean).join(", ")}
        accessibilityState={{ expanded: group.open, busy: deferred.loading }}
        hitSlop={CHAT_ACTIVITY.slop}
        onPress={deferred.onPress}
        style={({ pressed }) => [styles.groupHeader, { opacity: pressed ? 0.55 : 1 }]}
      >
        <MText variant="rowDetail" tabular numberOfLines={lines + 1} style={styles.flexText}>
          {words.map(({ text, failed }, index) => (
            <Fragment key={text}>
              {index > 0 ? " · " : null}
              {failed ? (
                <MText variant="rowDetail" color="errorInk">
                  {text}
                </MText>
              ) : (
                text
              )}
            </Fragment>
          ))}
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
  // A step's row is taller than its line: the last gives the difference back, so the next bubble
  // sits as close below the steps as the line sits below the bubble before them.
  botStepLast: { marginBottom: -6 },
  // `StageFill` draws it, and can reach past it while the sidebar slides.
  stageBubble: { backgroundColor: "transparent", overflow: "visible" },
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
  sideAnswerLabel: { flexDirection: "row", alignItems: "center", marginBottom: 2 },
  sideAnswerBubbleLabel: { paddingLeft: SENDER_NAME_INSET, marginBottom: 2 },
  sideAnswerWords: { flexShrink: 1 },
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
    minHeight: CHAT_ACTIVITY.height,
    paddingVertical: CHAT_ACTIVITY.pad,
    alignSelf: "flex-start",
    maxWidth: "100%",
  },
  workRow: { flexDirection: "row", alignItems: "center", minHeight: CHAT_ACTIVITY.height },
  workGlyph: { alignItems: "center" },
});
