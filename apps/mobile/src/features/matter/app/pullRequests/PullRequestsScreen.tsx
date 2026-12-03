import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { ActivityIndicator, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { environmentPresentations } from "../../../../state/presentation";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  DEFAULT_PR_LIST_CONTROLS,
  pullRequestListInput,
  scopedPullRequestListKey,
} from "../../../pull-requests/pullRequestList";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { usePullRequestList } from "../../../pull-requests/usePullRequestList";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MPlaceholderNote } from "../ui/MPlaceholder";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

/**
 * Open pull requests across connected machines, read only (phase 2, package E,
 * adds filters, the detail, review and merge).
 */
export function PullRequestsScreen() {
  const gt = useGT();
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const targets = useMemo(
    () =>
      environments
        .filter((environment) => configs.get(environment.environmentId) !== undefined)
        .sort((left, right) => left.environmentId.localeCompare(right.environmentId))
        .map((environment) => ({
          environmentId: environment.environmentId,
          input: pullRequestListInput(DEFAULT_PR_LIST_CONTROLS, ""),
        })),
    [environments, configs],
  );
  const list = usePullRequestList(targets);
  return (
    <MGroupedScreen
      refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.onRefresh} />}
    >
      {list.isPending ? (
        <View style={{ paddingVertical: 24 }}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      ) : list.entries.length === 0 ? (
        <MEmptyState
          symbol={PullRequestGlyph.pullRequest}
          title={gt("No Pull Requests")}
          description={list.error ?? gt("Pull requests from your projects show up here.")}
        />
      ) : (
        <MSection>
          {list.entries.map((entry) => (
            <MRow
              key={scopedPullRequestListKey(entry)}
              leading={
                <MStatusDot
                  tone={
                    entry.state === "open"
                      ? "running"
                      : entry.state === "merged"
                        ? "unread"
                        : "offline"
                  }
                />
              }
              title={entry.title}
              subtitle={`${entry.repository} #${entry.number}`}
              subtitleLines={1}
            />
          ))}
        </MSection>
      )}
      {list.error && list.entries.length > 0 ? (
        <MText variant="footnote" color="secondaryLabel" style={{ paddingHorizontal: 36 }}>
          {list.error}
        </MText>
      ) : null}
      <MPlaceholderNote
        description={gt("Filters, reviews and merging are coming to this interface.")}
      />
    </MGroupedScreen>
  );
}
