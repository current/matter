import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import {
  filterPullRequestConversation,
  pullRequestConversation,
  pullRequestVisibleBody,
  type PullRequestConversationItem,
} from "@t3tools/client-runtime/matter/pull-request-conversation";
import type {
  PullRequestActivity,
  PullRequestComment,
  PullRequestDetail,
} from "@t3tools/contracts/pullRequest";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Fragment, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { PullRequestMarkdown } from "../../../pull-requests/PullRequestMarkdown";
import { normalizedReviewState } from "../../../pull-requests/pullRequestStatus";
import { collapsedTimelineCommentMarkdown } from "../../../pull-requests/PullRequestTimeline.logic";
import { usePullRequestActivityFilter } from "../../../pull-requests/usePullRequestActivityFilter";
import { relativeTime } from "../../relativeTime";
import { PopUpButton } from "../ui/PopUpButton";
import { SectionHeader } from "../ui/SectionHeader";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MATTER_HAIRLINE,
  MatterColors,
  MatterSpace,
  readableColumn,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  usePageMargins,
} from "../ui/tokens";
import { PullRequestFace } from "./PullRequestFace";
import { openInBrowser } from "./pullRequestPresentation";

const PAGE = 10;

/**
 * The comments as Mail shows a conversation: a card for each, newest first, with a review
 * thread's replies under the comment they answer.
 */
export function PullRequestComments(props: {
  readonly pr: PullRequestDetail;
  readonly activity: PullRequestActivity | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const margins = usePageMargins();
  const { filter, setFilter } = usePullRequestActivityFilter(undefined);
  const [shownCount, setShownCount] = useState(PAGE);
  const title = gt({ context: "section title, comments on a pull request" })`Comments`;
  if (props.pending)
    return <MSkeletonSection header={title} rows={2} face={{ size: 28, radius: 14 }} />;
  if (props.error)
    return (
      <MSection header={title} footer={plainErrorText(props.error, m)}>
        <MRow title={gt`Try Again`} action accessory="none" onPress={props.onRetry} />
      </MSection>
    );
  if (!props.activity) return null;
  const all = pullRequestConversation(props.activity);
  const kept = filterPullRequestConversation(all, filter, props.pr.provider);
  const ordered = filter.newestFirst ? [...kept].reverse() : kept;
  const shown = ordered.slice(0, shownCount);
  const hidden = all.length - kept.length;
  const left = ordered.length - shown.length;
  const newest = gt`Newest First`;
  const oldest = gt`Oldest First`;
  return (
    <View style={styles.section}>
      <SectionHeader
        title={title}
        count={kept.length}
        trailing={
          all.length > 0 ? (
            <PopUpButton
              label={gt`Show and Sort Comments`}
              value={
                hidden > 0 ? gt`${{ count: hidden }} Hidden` : filter.newestFirst ? newest : oldest
              }
              groups={[
                [
                  { id: "newest", label: newest, on: filter.newestFirst },
                  { id: "oldest", label: oldest, on: !filter.newestFirst },
                ],
                [
                  { id: "bots", label: gt`Bot Comments`, on: filter.bots },
                  { id: "resolved", label: gt`Resolved or Dismissed`, on: filter.resolved },
                ],
              ]}
              onSelect={(id) =>
                setFilter(
                  id === "bots"
                    ? { ...filter, bots: !filter.bots }
                    : id === "resolved"
                      ? { ...filter, resolved: !filter.resolved }
                      : { ...filter, newestFirst: id === "newest" },
                )
              }
            />
          ) : undefined
        }
      />
      <View style={[readableColumn(margins), styles.cards]}>
        {shown.length === 0 ? (
          <View style={[styles.card, styles.message]}>
            <MText color="secondaryLabel">
              {hidden > 0
                ? gt`Every comment is from a bot, resolved or dismissed.`
                : gt`No comments yet.`}
            </MText>
          </View>
        ) : null}
        {shown.map((item) => (
          <ConversationCard key={item.id} item={item} fallbackUrl={props.pr.url} now={props.now} />
        ))}
      </View>
      {left > 0 ? (
        <View style={[readableColumn(margins), styles.more]}>
          <MButton
            title={gt`${plural(
              { count: left },
              {
                one: part`Show ${{ count: left }} More Comment`,
                other: part`Show ${{ count: Math.min(left, PAGE) }} More Comments`,
              },
            )}`}
            variant="plain"
            size="small"
            onPress={() => setShownCount((count) => count + PAGE)}
          />
        </View>
      ) : null}
      {props.activity.commentsTruncated && left === 0 ? (
        <MText
          variant="footnote"
          color="secondaryLabel"
          style={[readableColumn(margins, 16), styles.note]}
        >
          {gt`Only the latest comments are shown. Open the pull request in Safari for the rest.`}
        </MText>
      ) : null}
    </View>
  );
}

function ConversationCard(props: {
  readonly item: PullRequestConversationItem;
  readonly fallbackUrl: string;
  readonly now: number;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const { item, fallbackUrl, now } = props;
  const resolved = item.thread?.isResolved === true;
  const [open, setOpen] = useState(!resolved);
  const path = item.thread?.path ?? item.comment.path;
  const line = item.thread?.line;
  const place = path ? (line ? `${path}:${line}` : path) : null;
  const url = item.comment.url ?? fallbackUrl;
  return (
    <View style={styles.card}>
      {resolved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={({ pressed }) => [
            styles.resolved,
            pressed ? { backgroundColor: MatterColors.pressed } : null,
          ]}
        >
          <MSymbol name="checkmark.circle" size={16 * scale} color="secondaryLabel" />
          <MText variant="subheadline" color="secondaryLabel" style={styles.fill}>
            {[
              gt({ context: "a review thread that was resolved" })`Resolved`,
              item.comment.author?.login,
              place?.slice(place.lastIndexOf("/") + 1),
            ]
              .filter(Boolean)
              .join("\u00a0· ")}
          </MText>
          <MSymbol
            name={open ? "chevron.up" : "chevron.down"}
            size={13 * scale}
            weight="semibold"
            color="tertiaryLabel"
          />
        </Pressable>
      ) : null}
      {open ? (
        <>
          {resolved ? <View style={[MATTER_HAIRLINE, styles.hairline]} /> : null}
          <Message
            comment={item.comment}
            place={place}
            outdated={item.thread?.isOutdated === true}
            fallbackUrl={fallbackUrl}
            now={now}
          />
          {item.replies.map((reply) => (
            <Fragment key={reply.id}>
              <View style={[MATTER_HAIRLINE, styles.hairline]} />
              <Message comment={reply} fallbackUrl={fallbackUrl} now={now} />
            </Fragment>
          ))}
          {item.moreReplies > 0 ? (
            <>
              <View style={[MATTER_HAIRLINE, styles.hairline]} />
              <View style={styles.message}>
                <MButton
                  title={gt`${plural(
                    { count: item.moreReplies },
                    {
                      one: part`Read ${{ count: item.moreReplies }} More Reply in Safari`,
                      other: part`Read ${{ count: item.moreReplies }} More Replies in Safari`,
                    },
                  )}`}
                  variant="plain"
                  size="small"
                  onPress={() => openInBrowser(url)}
                />
              </View>
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

function Message(props: {
  readonly comment: PullRequestComment;
  readonly place?: string | null;
  readonly outdated?: boolean;
  readonly fallbackUrl: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const { comment } = props;
  const author = comment.author?.login ?? gt`Unknown author`;
  const state = normalizedReviewState(comment.reviewState);
  const verdict =
    state === "APPROVED"
      ? ({
          words: gt({ context: "review state" })`Approved`,
          symbol: "checkmark.circle.fill",
          color: "green",
          ink: "runningInk",
        } as const)
      : state === "CHANGES_REQUESTED"
        ? ({
            words: gt`Changes Requested`,
            symbol: "exclamationmark.circle.fill",
            color: "orange",
            ink: "needsInk",
          } as const)
        : state === "DISMISSED"
          ? ({
              words: gt({ context: "a dismissed review" })`Dismissed`,
              symbol: "minus.circle",
              color: "secondaryLabel",
              ink: "secondaryLabel",
            } as const)
          : null;
  const outdated = props.outdated
    ? gt({ context: "a review thread on code that has changed since" })`Outdated`
    : null;
  const time = relativeTime(comment.createdAt, props.now, m);
  const body = pullRequestVisibleBody(comment.body);
  const markdown = body === null ? null : collapsedTimelineCommentMarkdown(body);
  const url = comment.url ?? props.fallbackUrl;
  return (
    <View style={styles.message}>
      <View
        accessible
        accessibilityLabel={[author, verdict?.words, props.place, outdated, time]
          .filter(Boolean)
          .join(", ")}
        style={styles.head}
      >
        <PullRequestFace actor={comment.author} />
        <View style={styles.fill}>
          <View style={stacked ? null : styles.headLine}>
            <MText variant="headline" style={stacked ? null : styles.fill}>
              {author}
            </MText>
            <MText variant="rowTime">{time}</MText>
          </View>
          {verdict ? (
            <View style={styles.verdict}>
              <MSymbol name={verdict.symbol} size={14 * scale} color={verdict.color} />
              <MText variant="subheadline" color={verdict.ink}>
                {verdict.words}
              </MText>
            </View>
          ) : null}
          {props.place ? (
            <MText variant="footnote" color="secondaryLabel" style={styles.mono}>
              {props.place}
              {outdated ? (
                <MText variant="footnote" color="secondaryLabel">{`\u00a0· ${outdated}`}</MText>
              ) : null}
            </MText>
          ) : null}
        </View>
      </View>
      {markdown === null ? null : <PullRequestMarkdown markdown={markdown} />}
      {body !== null && markdown !== null && markdown.length < body.length ? (
        <MButton
          title={gt`Continue Reading`}
          variant="plain"
          size="small"
          onPress={() => openInBrowser(url)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: MatterSpace.sectionGap },
  cards: { gap: 10 },
  card: {
    backgroundColor: MatterColors.groupedCell,
    borderRadius: MatterSpace.groupRadius,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  hairline: { marginLeft: 16 },
  message: { paddingHorizontal: 16, paddingVertical: 12, gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 10 },
  headLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  verdict: { flexDirection: "row", alignItems: "center", gap: 5 },
  resolved: {
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  fill: { flex: 1, minWidth: 0 },
  mono: { fontFamily: "Menlo" },
  more: { paddingTop: 10 },
  note: { paddingTop: 7 },
});
