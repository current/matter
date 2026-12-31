import type { PullRequestCheck } from "@t3tools/contracts/pullRequest";
import { useGT, useMessages } from "gt-react-native";
import { useMemo } from "react";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { composerPullRequests } from "../../../../state/pull-requests";
import { useEnvironmentQuery } from "../../../../state/query";
import { usePullToRefresh } from "../../../../state/use-pull-to-refresh";
import { pullRequestParams, pullRequestTarget } from "../../../pull-requests/usePullRequestDiff";
import { usePullRequestLiveChecks } from "../../../pull-requests/usePullRequestLiveChecks";
import { useMatterRoute } from "../navigation/matterRoutes";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { useMatterGlyphScale } from "../ui/tokens";
import {
  CHECK_LOOK,
  checkStatusLabel,
  openInBrowser,
  sortedChecks,
} from "./pullRequestPresentation";
import type { PullRequestPagesParamList } from "./routes";

/** Every check, the ones to look at first, kept live while it shows. */
export function PullRequestChecksScreen() {
  const gt = useGT();
  const route = useMatterRoute<PullRequestPagesParamList, "PullRequestChecks">();
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  const detailAtom = composerPullRequests.detail(pullRequestTarget(params));
  const pr = usePullRequestLiveChecks(params, useEnvironmentQuery(detailAtom).data);
  const pull = usePullToRefresh(detailAtom);
  const checks = sortedChecks(pr?.checks ?? []);
  return (
    <MGroupedScreen
      refreshControl={
        <RefreshControl refreshing={pull.refreshing} onRefresh={() => pull.onRefresh()} />
      }
    >
      {checks.length > 0 ? (
        <MSection>
          {checks.map((check, index) => (
            <CheckRow key={`${check.name}:${check.url ?? index}`} check={check} />
          ))}
        </MSection>
      ) : (
        <MEmptyState symbol="checkmark.circle" title={gt`No Checks Reported`} />
      )}
    </MGroupedScreen>
  );
}

function CheckRow(props: { readonly check: PullRequestCheck }) {
  const gt = useGT();
  const m = useMessages();
  const scale = useMatterGlyphScale();
  const { check } = props;
  const look = CHECK_LOOK[check.status];
  const url = check.url;
  return (
    <MRow
      title={check.name}
      subtitle={check.description}
      value={checkStatusLabel(check, m)}
      leading={<MSymbol name={look.symbol} size={20 * scale} color={look.color} />}
      onPress={url ? () => openInBrowser(url) : undefined}
      accessibilityHint={url ? gt`Opens the check’s details in Safari.` : undefined}
    />
  );
}
