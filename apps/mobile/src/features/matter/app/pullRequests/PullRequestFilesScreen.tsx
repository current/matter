import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { composerPullRequests } from "../../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../../state/query";
import { fileDirectory } from "../../../pull-requests/pullRequestFileSections";
import { pullRequestListDiffStatsLabel } from "../../../pull-requests/pullRequestList";
import {
  pullRequestParams,
  pullRequestTarget,
  usePullRequestDiff,
} from "../../../pull-requests/usePullRequestDiff";
import type { ReviewRenderableFile } from "../../../review/reviewModel";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, useMatterRowText } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterSpace, useAccessibilityTextSize } from "../ui/tokens";
import { PullRequestCounts } from "./PullRequestCounts";
import { openInBrowser } from "./pullRequestPresentation";
import type { PullRequestPagesParamList } from "./routes";

/** The files a pull request changes, in the review's order. Their diffs open on the host. */
export function PullRequestFilesScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<PullRequestPagesParamList>();
  const route = useMatterRoute<PullRequestPagesParamList, "PullRequestFiles">();
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  const detail = useEnvironmentQuery(composerPullRequests.detail(pullRequestTarget(params)));
  const pr = detail.data ?? params.initialSummary ?? null;
  const client = sourceControlClients.get(pr?.provider);
  const diff = usePullRequestDiff(params, client.changeRequest);
  const files = diff.parsed.kind === "files" ? diff.parsed.files : [];
  const host = client.label;
  const url = pr === null ? null : pr.provider === "github" ? `${pr.url}/files` : pr.url;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the way to the diffs is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        url === null
          ? []
          : [
              {
                type: "button",
                label: gt`Open on ${{ host }}`,
                icon: { type: "sfSymbol", name: "safari" },
                onPress: () => openInBrowser(url),
              },
            ],
    });
  }, [navigation, gt, host, url]);

  const refreshControl = (
    <RefreshControl refreshing={diff.refreshing} onRefresh={diff.onPullRefresh} />
  );
  if (files.length === 0)
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        {diff.isPending ? (
          <MSkeletonSection rows={Math.min(detail.data?.changedFiles ?? 4, 8)} leading={0} />
        ) : diff.error ? (
          <MEmptyState
            symbol="exclamationmark.triangle"
            title={gt`Couldn’t Load Files`}
            description={plainErrorText(diff.error, m)}
          >
            <MButton title={gt`Try Again`} size="small" variant="tinted" onPress={diff.refresh} />
          </MEmptyState>
        ) : (
          <MEmptyState
            symbol="doc"
            title={gt`No Files to Show`}
            description={gt`${{ host }} may still show them.`}
          />
        )}
      </MGroupedScreen>
    );
  return (
    <MGroupedScreen refreshControl={refreshControl} onNearEnd={diff.loadMore}>
      <MSection>
        {files.map((file) => (
          <FileRow key={file.id} file={file} />
        ))}
        {diff.error ? (
          <MRow
            key="retry"
            title={gt`Try Again`}
            subtitle={plainErrorText(diff.error, m)}
            action
            accessory="none"
            onPress={diff.retry}
          />
        ) : diff.nextCursor !== null ? (
          <MRow key="more" title={gt`Loading Files…`} accessory="spinner" />
        ) : null}
      </MSection>
    </MGroupedScreen>
  );
}

function FileRow(props: { readonly file: ReviewRenderableFile }) {
  const gt = useGT();
  const m = useMessages();
  const stacked = useAccessibilityTextSize();
  const rowText = useMatterRowText();
  const { file } = props;
  const folder = fileDirectory(file.path);
  const name = folder ? file.path.slice(folder.length + 1) : file.path;
  const change =
    file.changeType === "new"
      ? gt({ context: "a file a pull request adds" })`Added`
      : file.changeType === "deleted"
        ? gt({ context: "a file a pull request deletes" })`Deleted`
        : file.previousPath !== null && file.previousPath !== file.path
          ? gt({ context: "a file a pull request renames" })`Renamed`
          : null;
  const counted = file.additions + file.deletions > 0;
  const detail = [change, folder].filter(Boolean).join("\u00a0· ");
  return (
    <View
      accessible
      accessibilityLabel={[
        name,
        change,
        folder || null,
        counted ? pullRequestListDiffStatsLabel(file, m) : null,
      ]
        .filter(Boolean)
        .join(", ")}
      style={[styles.row, stacked ? styles.stacked : null]}
    >
      <View style={stacked ? null : styles.text} {...rowText}>
        <MText>{name}</MText>
        {detail ? (
          <MText variant="footnote" color="secondaryLabel">
            {detail}
          </MText>
        ) : null}
      </View>
      {counted ? <PullRequestCounts additions={file.additions} deletions={file.deletions} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  stacked: { flexDirection: "column", alignItems: "flex-start", gap: 2 },
  text: { flex: 1, minWidth: 0, gap: 2 },
});
