import { RegistryContext } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  PullRequestActivity,
  PullRequestCheck,
  PullRequestComment,
  PullRequestDetail,
} from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { msg, useGT, useMessages, plural, part } from "gt-react-native";
import { use, useCallback, useLayoutEffect, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { isJustNow, relativeTime } from "../../relativeTime";
import { composerPullRequests } from "../../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../../state/query";
import { usePullToRefresh } from "../../../../state/use-pull-to-refresh";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  PullRequestMarkdown,
  PullRequestMarkdownRepository,
} from "../../../pull-requests/PullRequestMarkdown";
import { collapsedTimelineCommentMarkdown } from "../../../pull-requests/PullRequestTimeline.logic";
import { copyPullRequestLink, sharePullRequestLink } from "../../../pull-requests/pullRequestLink";
import {
  normalizedReviewState,
  pullRequestReviewSummary,
} from "../../../pull-requests/pullRequestStatus";
import { usePullRequestConnected } from "../../../pull-requests/usePullRequestConnected";
import {
  pullRequestParams,
  pullRequestTarget,
  type PullRequestParams,
} from "../../../pull-requests/usePullRequestDiff";
import { usePullRequestEnvironmentFallback } from "../../../pull-requests/usePullRequestEnvironmentFallback";
import { usePullRequestLiveChecks } from "../../../pull-requests/usePullRequestLiveChecks";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  usePageMargins,
  type MatterColorName,
} from "../ui/tokens";
import {
  CHECK_LOOK,
  checksSummary,
  openInBrowser,
  PULL_REQUEST_STATE_LOOK,
  pullRequestStateLabel,
  pullRequestVisualState,
  sortedChecks,
  useMinuteClock,
  worstCheckStatus,
} from "./pullRequestPresentation";
import { MachineNotes } from "../tasks/MachineNotes";
import type { PullRequestPagesParamList } from "./routes";

const FOLDED_CHECKS = 6;
const SHOWN_COMMENTS = 12;

type Identity = PullRequestDetail | NonNullable<PullRequestParams["initialSummary"]>;

/**
 * One pull request: its title, state and branches, then Checks, Reviews, the description,
 * the conversation and the changed files as grouped sections. The bar opens it in Safari and
 * shares or copies its link.
 */
export function PullRequestScreen() {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const navigation = useMatterNavigation<PullRequestPagesParamList>();
  const route = useMatterRoute<PullRequestPagesParamList, "PullRequest">();
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  usePullRequestEnvironmentFallback(params);
  const target = pullRequestTarget(params);
  const detailAtom = composerPullRequests.detail(target);
  const detail = useEnvironmentQuery(detailAtom);
  const refreshDetail = detail.refresh;
  useFocusEffect(
    useCallback(() => {
      refreshDetail();
    }, [refreshDetail]),
  );
  const now = useMinuteClock();
  const pr = usePullRequestLiveChecks(params, detail.data);
  const activity = useEnvironmentQuery(composerPullRequests.activity(target));
  const identity: Identity | null = pr ?? params.initialSummary ?? null;
  const connected = usePullRequestConnected(params.environmentId);
  const environments = useWorkspaceEnvironments();
  const machine = environments.find(
    (environment) => environment.environmentId === params.environmentId,
  )?.environmentLabel;
  const registry = use(RegistryContext);
  const pull = usePullToRefresh(detailAtom);
  const refresh = () =>
    pull.onRefresh(async (signal) => {
      await runAtomCommand(
        registry,
        composerPullRequests.invalidate,
        { environmentId: target.environmentId, input: { reference: target.input } },
        { reportFailure: false },
      );
      if (!signal.aborted) activity.refresh();
    });

  const url = identity?.url ?? null;
  const title = `#${params.number}`;
  const share = useStableCallback(() => identity && sharePullRequestLink(identity));
  const copyLink = useStableCallback(() => identity && copyPullRequestLink(identity));
  const copyBranch = useStableCallback(() => {
    if (identity) void Clipboard.setStringAsync(identity.headBranch);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the title and Safari and share items are native bar items, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        url === null
          ? []
          : [
              {
                type: "button",
                label: gt`Open in Browser`,
                icon: { type: "sfSymbol", name: "safari" },
                onPress: () => openInBrowser(url),
              },
              {
                type: "menu",
                label: gt`Share`,
                icon: { type: "sfSymbol", name: "square.and.arrow.up" },
                menu: {
                  items: [
                    {
                      type: "action",
                      label: gt`Share…`,
                      icon: { type: "sfSymbol", name: "square.and.arrow.up" },
                      onPress: () => share(),
                    },
                    {
                      type: "action",
                      label: gt`Copy Link`,
                      icon: { type: "sfSymbol", name: "link" },
                      onPress: () => copyLink(),
                    },
                    {
                      type: "action",
                      label: gt`Copy Branch Name`,
                      icon: { type: "sfSymbol", name: "arrow.triangle.branch" },
                      onPress: () => copyBranch(),
                    },
                  ],
                },
              },
            ],
    });
  }, [navigation, gt, title, url, share, copyLink, copyBranch]);

  const refreshControl = <RefreshControl refreshing={pull.refreshing} onRefresh={refresh} />;

  if (identity === null) {
    if (detail.error)
      return (
        <MGroupedScreen refreshControl={refreshControl}>
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load Pull Request`}
            description={detail.error}
          >
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={detail.refresh} />
          </MEmptyState>
        </MGroupedScreen>
      );
    if (!connected)
      return (
        <MGroupedScreen refreshControl={refreshControl}>
          <MEmptyState
            symbol="wifi.slash"
            title={gt`Machine Not Connected`}
            description={
              machine
                ? gt`Connect to ${{ machine }} to load this pull request.`
                : gt`Connect to the machine this pull request belongs to.`
            }
          />
        </MGroupedScreen>
      );
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <View accessible accessibilityLabel={gt`Loading Pull Request…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      </MGroupedScreen>
    );
  }

  return (
    <MGroupedScreen refreshControl={refreshControl}>
      <PullRequestMarkdownRepository changeRequest={identity} params={params}>
        {!connected && pr !== null ? (
          <MachineNotes
            notes={[
              {
                key: "offline",
                text: machine
                  ? gt`${{ machine }} isn’t connected. This is the version it last reported.`
                  : gt`This machine isn’t connected. This is the version it last reported.`,
              },
            ]}
          />
        ) : null}
        <PullRequestHeader
          pr={identity}
          now={now}
          machine={environments.length > 1 ? (machine ?? null) : null}
        />
        {detail.error && pr === null ? (
          <MSection footer={detail.error}>
            <MRow
              title={gt`Try Again`}
              action
              onPress={detail.refresh}
              accessory="none"
              accessibilityHint={gt`Loads the pull request again.`}
            />
          </MSection>
        ) : null}
        {pr === null ? (
          detail.error ? null : connected ? (
            <MSection>
              <MRow title={gt`Loading Details…`} accessory="spinner" />
            </MSection>
          ) : (
            <MSection
              footer={
                machine
                  ? gt`Connect to ${{ machine }} to see checks, reviews and the conversation.`
                  : undefined
              }
            >
              <MRow
                title={gt`Machine Not Connected`}
                leading={<MSymbol name="wifi.slash" size={18 * scale} color="secondaryLabel" />}
              />
            </MSection>
          )
        ) : (
          <>
            <ChecksSection pr={pr} />
            <ReviewsSection pr={pr} activity={activity.data} />
            <DescriptionSection pr={pr} />
            <ConversationSection
              activity={activity.data}
              pending={activity.isPending && activity.data === null}
              error={activity.data === null ? activity.error : null}
              onRetry={activity.refresh}
              url={pr.url}
              now={now}
            />
            <FilesSection pr={pr} />
          </>
        )}
      </PullRequestMarkdownRepository>
    </MGroupedScreen>
  );
}

function PullRequestHeader(props: {
  readonly pr: Identity;
  readonly now: number;
  readonly machine: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const margins = usePageMargins();
  const scale = useMatterGlyphScale();
  const { pr } = props;
  const state = pullRequestVisualState(pr);
  const look = PULL_REQUEST_STATE_LOOK[state];
  const stateLabel = pullRequestStateLabel(state, m);
  const author = pr.author?.login ?? gt`Unknown author`;
  const updated = isJustNow(pr.updatedAt, props.now)
    ? gt`updated just now`
    : gt`updated ${{ time: relativeTime(pr.updatedAt, props.now, m) }} ago`;
  return (
    <View
      style={[styles.header, { paddingLeft: margins.left + 16, paddingRight: margins.right + 16 }]}
    >
      <View
        accessible
        accessibilityLabel={`${stateLabel}, ${pr.repository} #${pr.number}`}
        style={styles.stateLine}
      >
        <MSymbol name={look.symbol} size={15 * scale} weight="semibold" color={look.color} />
        <MText variant="subheadline" weight="600" color={look.color}>
          {stateLabel}
        </MText>
        <MText variant="subheadline" color="secondaryLabel" style={styles.shrink}>
          {`${pr.repository} #${pr.number}`}
        </MText>
      </View>
      <MText variant="title2" selectable accessibilityRole="header">
        {pr.title}
      </MText>
      <MText
        variant="footnote"
        color="secondaryLabel"
        selectable
        accessibilityLabel={gt`From ${{ head: pr.headBranch }} into ${{ base: pr.baseBranch }}`}
        style={styles.mono}
      >
        {`${pr.headBranch} → ${pr.baseBranch}`}
      </MText>
      <MText variant="subheadline" color="secondaryLabel">
        {[author, updated, props.machine].filter(Boolean).join("\u00a0· ")}
      </MText>
    </View>
  );
}

function ChecksSection(props: { readonly pr: PullRequestDetail }) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const [expanded, setExpanded] = useState(false);
  const checks = sortedChecks(props.pr.checks);
  if (checks.length === 0) return null;
  const worst = worstCheckStatus(checks);
  const summaryLook = CHECK_LOOK[worst ?? "neutral"];
  const shown =
    expanded || checks.length <= FOLDED_CHECKS + 1 ? checks : checks.slice(0, FOLDED_CHECKS);
  const approvals = props.pr.workflowApprovalsRequired ?? 0;
  return (
    <MSection
      header={gt`Checks`}
      footer={
        approvals > 0
          ? gt`${plural(
              { count: approvals },
              {
                one: part`${{ count: approvals }} workflow is waiting for approval on the host.`,
                other: part`${{ count: approvals }} workflows are waiting for approval on the host.`,
              },
            )}`
          : undefined
      }
    >
      <MRow
        key="summary"
        title={checksSummary(checks, m)}
        leading={<MSymbol name={summaryLook.symbol} size={20 * scale} color={summaryLook.color} />}
      />
      {shown.map((check, index) => (
        <CheckRow key={`${check.name}:${check.url ?? index}`} check={check} />
      ))}
      {shown.length < checks.length ? (
        <MRow
          key="more"
          title={gt`Show All ${{ count: checks.length }} Checks`}
          action
          accessory="none"
          onPress={() => setExpanded(true)}
        />
      ) : null}
    </MSection>
  );
}

function CheckRow(props: { readonly check: PullRequestCheck }) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const { check } = props;
  const look = CHECK_LOOK[check.status];
  const status = checkStatusLabel(check.status, m);
  const url = check.url;
  return (
    <MRow
      title={check.name}
      subtitle={[status, check.description].filter(Boolean).join("\u00a0· ")}
      leading={<MSymbol name={look.symbol} size={20 * scale} color={look.color} />}
      accessory={
        url ? (
          <MSymbol
            name="arrow.up.forward"
            size={13 * scale}
            weight="semibold"
            color="tertiaryLabel"
          />
        ) : (
          "none"
        )
      }
      onPress={url ? () => openInBrowser(url) : undefined}
      accessibilityHint={url ? gt`Opens the check’s details in Safari.` : undefined}
    />
  );
}

function checkStatusLabel(status: PullRequestCheck["status"], m: ReturnType<typeof useMessages>) {
  return {
    success: m(msg({ context: "CI check status" })`Passed`),
    failure: m(msg({ context: "CI check status" })`Failed`),
    cancelled: m(msg({ context: "CI check status" })`Cancelled`),
    "action-required": m(msg({ context: "CI check status" })`Needs action`),
    pending: m(msg({ context: "CI check status" })`Running`),
    skipped: m(msg({ context: "CI check status" })`Skipped`),
    neutral: m(msg({ context: "CI check status" })`Neutral`),
  }[status];
}

const REVIEW_LOOK = {
  APPROVED: { symbol: "checkmark.circle.fill", color: "green" },
  CHANGES_REQUESTED: { symbol: "xmark.circle.fill", color: "red" },
  COMMENTED: { symbol: "text.bubble", color: "secondaryLabel" },
  AWAITING: { symbol: "clock", color: "secondaryLabel" },
} as const satisfies Record<string, { symbol: string; color: MatterColorName }>;

function ReviewsSection(props: {
  readonly pr: PullRequestDetail;
  readonly activity: PullRequestActivity | null;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const summary = pullRequestReviewSummary(props.pr, props.activity);
  const reviewed = new Set(
    summary.reviews.map((review) => review.author?.login.toLowerCase()).filter(Boolean),
  );
  const rows = [
    ...summary.reviews.map((review) => {
      const state = normalizedReviewState(review.reviewState);
      const kind =
        state === "APPROVED"
          ? "APPROVED"
          : state === "CHANGES_REQUESTED"
            ? "CHANGES_REQUESTED"
            : "COMMENTED";
      return {
        key: review.id,
        name: review.author?.login ?? gt`Unknown reviewer`,
        kind,
        outdated: review.outdated,
      } as const;
    }),
    ...props.pr.reviewers
      .filter((reviewer) => !reviewed.has(reviewer.login.toLowerCase()))
      .map(
        (reviewer) =>
          ({
            key: `requested:${reviewer.login}`,
            name: reviewer.login,
            kind: "AWAITING",
            outdated: false,
          }) as const,
      ),
  ];
  if (rows.length === 0) return null;
  const label = {
    APPROVED: gt({ context: "review state" })`Approved`,
    CHANGES_REQUESTED: gt`Changes Requested`,
    COMMENTED: gt({ context: "review state" })`Commented`,
    AWAITING: gt`Awaiting Review`,
  };
  return (
    <MSection header={gt`Reviews`}>
      {rows.map((row) => {
        const look = REVIEW_LOOK[row.kind];
        return (
          <MRow
            key={row.key}
            title={row.name}
            subtitle={row.outdated ? gt`Before the latest commits` : undefined}
            value={label[row.kind]}
            leading={<MSymbol name={look.symbol} size={20 * scale} color={look.color} />}
          />
        );
      })}
    </MSection>
  );
}

function DescriptionSection(props: { readonly pr: PullRequestDetail }) {
  const gt = useGT();
  const body = props.pr.body.trim();
  return (
    <MSection header={gt`Description`}>
      <View style={styles.block}>
        {body ? (
          <PullRequestMarkdown markdown={props.pr.body} />
        ) : (
          <MText color="secondaryLabel">{gt`No description provided.`}</MText>
        )}
      </View>
    </MSection>
  );
}

function conversationOf(activity: PullRequestActivity): readonly PullRequestComment[] {
  return activity.comments
    .filter(
      (comment) =>
        comment.kind === "issue-comment" ||
        (comment.kind === "review" && comment.body.trim().length > 0),
    )
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
}

function ConversationSection(props: {
  readonly activity: PullRequestActivity | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly url: string;
  readonly now: number;
}) {
  const gt = useGT();
  const [showAll, setShowAll] = useState(false);
  if (props.pending)
    return (
      <MSection header={gt`Conversation`}>
        <MRow title={gt`Loading Conversation…`} accessory="spinner" />
      </MSection>
    );
  if (props.error)
    return (
      <MSection header={gt`Conversation`} footer={props.error}>
        <MRow title={gt`Try Again`} action accessory="none" onPress={props.onRetry} />
      </MSection>
    );
  if (!props.activity) return null;
  const comments = conversationOf(props.activity);
  if (comments.length === 0) return null;
  const hidden = showAll ? 0 : Math.max(0, comments.length - SHOWN_COMMENTS);
  const shown = comments.slice(hidden);
  return (
    <MSection
      header={gt`Conversation`}
      footer={
        props.activity.commentsTruncated
          ? gt`Only the latest comments are shown. Open the pull request in Safari for the rest.`
          : undefined
      }
    >
      {hidden > 0 ? (
        <MRow
          key="earlier"
          title={gt`${plural(
            { count: hidden },
            {
              one: part`Show ${{ count: hidden }} Earlier Comment`,
              other: part`Show ${{ count: hidden }} Earlier Comments`,
            },
          )}`}
          action
          accessory="none"
          onPress={() => setShowAll(true)}
        />
      ) : null}
      {shown.map((comment) => (
        <CommentRow key={comment.id} comment={comment} fallbackUrl={props.url} now={props.now} />
      ))}
    </MSection>
  );
}

function CommentRow(props: {
  readonly comment: PullRequestComment;
  readonly fallbackUrl: string;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const stacked = useAccessibilityTextSize();
  const { comment } = props;
  const author = comment.author?.login ?? gt`Unknown author`;
  const state = comment.kind === "review" ? normalizedReviewState(comment.reviewState) : undefined;
  const verdict =
    state === "APPROVED"
      ? gt({ context: "a reviewer approved the pull request" })`approved`
      : state === "CHANGES_REQUESTED"
        ? gt`requested changes`
        : null;
  const time = relativeTime(comment.createdAt, props.now, m);
  const markdown = collapsedTimelineCommentMarkdown(comment.body);
  const cut = markdown.length < comment.body.length;
  const continueUrl = comment.url ?? props.fallbackUrl;
  return (
    <View style={styles.comment}>
      <View
        accessible
        accessibilityLabel={[author, verdict, time].filter(Boolean).join(", ")}
        style={stacked ? styles.commentHeadStacked : styles.commentHead}
      >
        <MText variant="headline" style={stacked ? null : styles.shrink}>
          {verdict ? `${author} ${verdict}` : author}
        </MText>
        <MText variant="footnote" color="secondaryLabel" tabular>
          {time}
        </MText>
      </View>
      {comment.body.trim() ? <PullRequestMarkdown markdown={markdown} /> : null}
      {cut ? (
        <MButton
          title={gt`Continue Reading`}
          variant="plain"
          size="small"
          onPress={() => openInBrowser(continueUrl)}
        />
      ) : null}
    </View>
  );
}

function FilesSection(props: { readonly pr: PullRequestDetail }) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const { pr } = props;
  const filesUrl = pr.provider === "github" ? `${pr.url}/files` : pr.url;
  return (
    <MSection>
      <MRow
        title={gt`Files Changed`}
        value={String(pr.changedFiles)}
        subtitle={gt`${plural(
          { additions: pr.additions },
          {
            one: part`${{ additions: pr.additions }} addition`,
            other: part`${{ additions: pr.additions }} additions`,
          },
        )}, ${plural(
          { deletions: pr.deletions },
          {
            one: part`${{ deletions: pr.deletions }} deletion`,
            other: part`${{ deletions: pr.deletions }} deletions`,
          },
        )}`}
        leading={<MSymbol name="doc.on.doc" size={18 * scale} color="secondaryLabel" />}
        accessory={
          <MSymbol
            name="arrow.up.forward"
            size={13 * scale}
            weight="semibold"
            color="tertiaryLabel"
          />
        }
        onPress={() => openInBrowser(filesUrl)}
        accessibilityHint={gt`Opens the changed files in Safari.`}
      />
    </MSection>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 96, alignItems: "center" },
  header: { gap: 6, paddingTop: 4, paddingBottom: 24 },
  stateLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  shrink: { flexShrink: 1 },
  mono: { fontFamily: "Menlo" },
  block: { padding: 16 },
  comment: { paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
  commentHead: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    justifyContent: "space-between",
  },
  commentHeadStacked: { gap: 2 },
});
