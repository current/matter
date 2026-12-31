import { RegistryContext } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { pullRequestChecksLine } from "@t3tools/client-runtime/matter/pull-request-conversation";
import type { PullRequestActivity, PullRequestDetail } from "@t3tools/contracts/pullRequest";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { use, useCallback, useLayoutEffect, useMemo, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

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
import { pullRequestListDiffStatsLabel } from "../../../pull-requests/pullRequestList";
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
import { MSkeletonSection } from "../ui/MSkeleton";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron, MRow, MSection, useMatterRowText } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MGlyph } from "../ui/MGlyph";
import { MSymbol } from "../ui/MSymbol";
import { PULL_REQUEST_LOOK } from "../ui/pullRequestLook";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  usePageMargins,
  type MatterColorName,
} from "../ui/tokens";
import { PullRequestComments } from "./PullRequestComments";
import { PullRequestCounts } from "./PullRequestCounts";
import { PullRequestFace } from "./PullRequestFace";
import {
  CHECKS_LINE_LOOK,
  checksLineLabel,
  openInBrowser,
  pullRequestStateLabel,
  pullRequestVisualState,
  useMinuteClock,
} from "./pullRequestPresentation";
import { PullRequestTagDot } from "./PullRequestTags";
import { MachineNotes } from "../tasks/MachineNotes";
import { SectionHeader } from "../ui/SectionHeader";
import type { PullRequestPagesParamList } from "./routes";

type Identity = PullRequestDetail | NonNullable<PullRequestParams["initialSummary"]>;

/**
 * One pull request in the Mac's order: its title and branches, what it changes and how its checks
 * stand, who reviews it, its labels and description, then the comments. The files and the checks
 * are pages of their own. The bar's menu opens, shares or copies it.
 */
export function PullRequestScreen() {
  const gt = useGT();
  const m = useMessages();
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
  const copyNumber = useStableCallback(() => {
    if (identity) void Clipboard.setStringAsync(String(identity.number));
  });
  const host = identity ? sourceControlClients.get(identity.provider).label : "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the title and the More menu are native bar items, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      title,
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        url === null
          ? []
          : [
              {
                type: "menu",
                label: gt({ context: "button, more actions" })`More`,
                icon: { type: "sfSymbol", name: "ellipsis" },
                menu: {
                  items: [
                    {
                      type: "submenu",
                      label: "",
                      inline: true,
                      items: [
                        {
                          type: "action",
                          label: gt`Open on ${{ host }}`,
                          icon: { type: "sfSymbol", name: "safari" },
                          onPress: () => openInBrowser(url),
                        },
                        {
                          type: "action",
                          label: gt`Share…`,
                          icon: { type: "sfSymbol", name: "square.and.arrow.up" },
                          onPress: () => share(),
                        },
                      ],
                    },
                    {
                      type: "action",
                      label: gt`Copy Link`,
                      icon: { type: "sfSymbol", name: "link" },
                      onPress: () => copyLink(),
                    },
                    {
                      type: "action",
                      label: gt`Copy Pull Request Number`,
                      icon: { type: "sfSymbol", name: "number" },
                      onPress: () => copyNumber(),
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
  }, [navigation, gt, title, url, host, share, copyLink, copyNumber, copyBranch]);

  const refreshControl = <RefreshControl refreshing={pull.refreshing} onRefresh={refresh} />;

  if (identity === null) {
    if (detail.error)
      return (
        <MGroupedScreen refreshControl={refreshControl}>
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load Pull Request`}
            description={plainErrorText(detail.error, m)}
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
        <MSkeletonSection rows={2} face={null} lines={1} />
        <MSkeletonSection face={{ size: 28, radius: 14 }} lines={1} />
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
          <MSection footer={plainErrorText(detail.error, m)}>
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
            <>
              <MSkeletonSection rows={2} face={null} lines={1} />
              <MSkeletonSection rows={2} face={{ size: 28, radius: 14 }} lines={1} />
            </>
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
            <ChangesSection
              pr={pr}
              onFiles={() => navigation.navigate("PullRequestFiles", route.params)}
              onChecks={() => navigation.navigate("PullRequestChecks", route.params)}
            />
            <ReviewersSection pr={pr} activity={activity.data} />
            <LabelsSection labels={pr.labels} />
            <DescriptionSection pr={pr} />
            <PullRequestComments
              pr={pr}
              activity={activity.data}
              pending={activity.isPending && activity.data === null}
              error={activity.data === null ? activity.error : null}
              onRetry={activity.refresh}
              now={now}
            />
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
  const look = PULL_REQUEST_LOOK[state];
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
        <MGlyph name={look.glyph} size={16 * scale} color={look.ink} weight="medium" />
        <MText variant="subheadline" weight="600">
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
        {`${pr.baseBranch} ← ${pr.headBranch}`}
      </MText>
      <MText variant="subheadline" color="secondaryLabel">
        {[author, updated, props.machine].filter(Boolean).join("\u00a0· ")}
      </MText>
    </View>
  );
}

function ChangesSection(props: {
  readonly pr: PullRequestDetail;
  readonly onFiles: () => void;
  readonly onChecks: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const { pr } = props;
  const line = pullRequestChecksLine(pr.checks);
  const look = line ? CHECKS_LINE_LOOK[line.kind] : null;
  const approvals = pr.workflowApprovalsRequired ?? 0;
  return (
    <MSection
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
      <PullRequestLinkRow
        key="files"
        title={gt`${plural(
          { count: pr.changedFiles },
          {
            one: part`${{ count: pr.changedFiles }} File Changed`,
            other: part`${{ count: pr.changedFiles }} Files Changed`,
          },
        )}`}
        spoken={pullRequestListDiffStatsLabel(pr, m)}
        onPress={props.onFiles}
      >
        <PullRequestCounts additions={pr.additions} deletions={pr.deletions} />
      </PullRequestLinkRow>
      {line && look ? (
        <PullRequestLinkRow
          key="checks"
          title={gt`Checks`}
          spoken={checksLineLabel(line, m)}
          onPress={props.onChecks}
        >
          <View style={styles.reading}>
            <MSymbol name={look.symbol} size={16 * scale} color={look.color} />
            <MText color={look.ink} style={styles.shrink}>
              {checksLineLabel(line, m)}
            </MText>
          </View>
        </PullRequestLinkRow>
      ) : null}
    </MSection>
  );
}

/** A row that opens a page, with a coloured reading where Settings puts a row's value. */
function PullRequestLinkRow(props: {
  readonly title: string;
  readonly spoken: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  const stacked = useAccessibilityTextSize();
  const rowText = useMatterRowText();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.title}, ${props.spoken}`}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.linkRow,
        pressed ? { backgroundColor: MatterColors.pressed } : null,
      ]}
    >
      <View {...rowText} style={stacked ? styles.linkStacked : styles.linkText}>
        <MText style={stacked ? null : styles.grow}>{props.title}</MText>
        {props.children}
      </View>
      <MChevron />
    </Pressable>
  );
}

const VERDICT_LOOK = {
  APPROVED: { symbol: "checkmark.circle.fill", color: "green" },
  CHANGES_REQUESTED: { symbol: "exclamationmark.circle.fill", color: "orange" },
  COMMENTED: { symbol: "text.bubble", color: "secondaryLabel" },
  AWAITING: { symbol: "clock", color: "secondaryLabel" },
} as const satisfies Record<string, { symbol: string; color: MatterColorName }>;

const HOST_DECISION = {
  approved: "APPROVED",
  "changes-requested": "CHANGES_REQUESTED",
  "review-required": "AWAITING",
} as const;

/** Everyone asked and not yet heard from first, then the verdicts, under the decision they add up to. */
function ReviewersSection(props: {
  readonly pr: PullRequestDetail;
  readonly activity: PullRequestActivity | null;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const { reviews } = pullRequestReviewSummary(props.pr, props.activity);
  const heard = new Set(reviews.map((review) => review.author?.login.toLowerCase()));
  const rows = [
    ...props.pr.reviewers
      .filter((reviewer) => !heard.has(reviewer.login.toLowerCase()))
      .map((actor) => ({
        key: `requested:${actor.login}`,
        actor,
        kind: "AWAITING" as const,
        outdated: false,
      })),
    ...reviews.map((review) => {
      const state = normalizedReviewState(review.reviewState);
      return {
        key: review.id,
        actor: review.author,
        kind:
          state === "APPROVED" || state === "CHANGES_REQUESTED" ? state : ("COMMENTED" as const),
        outdated: review.outdated,
      };
    }),
  ];
  if (rows.length === 0) return null;
  const label = {
    APPROVED: gt({ context: "review state" })`Approved`,
    CHANGES_REQUESTED: gt`Changes Requested`,
    COMMENTED: gt({ context: "review state" })`Commented`,
    AWAITING: gt`Awaiting Review`,
  };
  // The host's own decision where it makes one, as it knows the branch's rules.
  const decided = props.pr.reviewDecision ? HOST_DECISION[props.pr.reviewDecision] : null;
  const derived = rows.some((row) => row.kind === "CHANGES_REQUESTED")
    ? "CHANGES_REQUESTED"
    : rows.some((row) => row.kind === "AWAITING")
      ? "AWAITING"
      : rows.some((row) => row.kind === "APPROVED" && !row.outdated)
        ? "APPROVED"
        : null;
  const decision = decided ?? derived;
  return (
    <View>
      <SectionHeader
        title={gt`Reviewers`}
        trailing={
          // One reviewer's own row says it already.
          decision && rows.length > 1 ? (
            <MText variant="rowDetail">{label[decision]}</MText>
          ) : undefined
        }
      />
      <MSection>
        {rows.map((row) => {
          const look = VERDICT_LOOK[row.kind];
          return (
            <MRow
              key={row.key}
              title={row.actor?.login ?? gt`Unknown reviewer`}
              subtitle={row.outdated ? gt`Before the latest commits` : undefined}
              value={label[row.kind]}
              leading={<PullRequestFace actor={row.actor} />}
              accessory={<MSymbol name={look.symbol} size={16 * scale} color={look.color} />}
            />
          );
        })}
      </MSection>
    </View>
  );
}

function LabelsSection(props: { readonly labels: PullRequestDetail["labels"] }) {
  const gt = useGT();
  if (props.labels.length === 0) return null;
  return (
    <MSection header={gt`Labels`}>
      <View style={styles.labels}>
        {props.labels.map((label) => (
          <MText key={label.name}>
            <PullRequestTagDot color={label.color} />
            {label.name}
          </MText>
        ))}
      </View>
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

const styles = StyleSheet.create({
  header: { gap: 6, paddingTop: 4, paddingBottom: 24 },
  stateLine: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 },
  shrink: { flexShrink: 1 },
  mono: { fontFamily: "Menlo" },
  block: { padding: 16 },
  labels: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: 18,
    rowGap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  linkRow: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  linkText: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  linkStacked: { flex: 1, minWidth: 0, gap: 2 },
  grow: { flex: 1 },
  reading: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
});
