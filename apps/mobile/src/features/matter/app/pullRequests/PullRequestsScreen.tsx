import { useAtomValue } from "@effect/atom-react";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { StackActions } from "@react-navigation/native";
import {
  groupPullRequestRows,
  pullRequestRepositoryNames,
} from "@t3tools/client-runtime/matter/pull-request-row";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import type { PullRequestInvolvement, PullRequestListState } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useState } from "react";

import { View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { environmentPresentations } from "../../../../state/presentation";
import { useDebouncedValue } from "../../../../state/queries";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import {
  filterPullRequestList,
  pullRequestListInput,
  scopedPullRequestListKey,
  type EnvironmentPullRequestListEntry,
  type PullRequestListControls,
} from "../../../pull-requests/pullRequestList";
import { PullRequestGlyph } from "../../../pull-requests/pullRequestGlyphs";
import { usePullRequestList } from "../../../pull-requests/usePullRequestList";
import { usePullRequestListControls } from "../../../pull-requests/usePullRequestListControls";
import { useMatterNavigation } from "../navigation/matterRoutes";
import { useLargeTitle } from "../navigation/matterScreenOptions";
import { selectionHaptic } from "../ui/haptics";
import { MSkeletonSection } from "../ui/MSkeleton";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MachinesAway } from "../tasks/MachinesAway";
import { SectionHeader } from "../ui/SectionHeader";
import { MachineNotes, type MachineNote } from "../tasks/MachineNotes";
import { PullRequestRow } from "./PullRequestRow";
import type { PullRequestPagesParamList } from "./routes";

const STATES: readonly PullRequestListState[] = ["open", "merged", "closed", "all"];
const INVOLVEMENTS: readonly PullRequestInvolvement[] = ["all", "reviewing", "authored"];

/**
 * Pull requests across every connected machine that lists them, in the Mac's groups: your own,
 * the ones that ask for your review, then the rest. The bar's menu picks the state, whose pull requests and
 * which machine; those picks are the classic list's, so both interfaces show the same scope.
 */
export function PullRequestsScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<PullRequestPagesParamList>();
  const large = useLargeTitle();
  const [typed, setTyped] = useState("");
  const query = useDebouncedValue(typed.trim(), 180);
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const listControls = usePullRequestListControls();

  const connected = environments.filter(
    (environment) => configs.get(environment.environmentId) !== undefined,
  );
  const serving = connected.filter(
    (environment) =>
      configs.get(environment.environmentId)?.environment.capabilities.pullRequests === true,
  );
  const unsupported = connected.filter((environment) => !serving.includes(environment));
  // A dropped machine keeps its cached config and list, so its connection says it's offline.
  const offline = environments.filter(
    (environment) => environment.isEnabled && environment.connectionState !== "connected",
  );
  const machineLabels = new Map(
    environments.map((environment) => [environment.environmentId, environment.environmentLabel]),
  );
  const selectedMachine = serving.some(
    (environment) => environment.environmentId === listControls.environmentId,
  )
    ? listControls.environmentId
    : null;
  const saved = listControls.controlsFor(selectedMachine);
  // Only state and involvement are picked here; the classic list's project and filter picks stay
  // saved for it but don't narrow this list without a way to see them.
  const controls: PullRequestListControls = {
    state: saved.state,
    involvement: saved.involvement,
    sort: saved.sort,
    filters: {},
  };
  const pickedState = controls.state;
  const pickedInvolvement = controls.involvement;
  const filtered =
    pickedState !== "open" || pickedInvolvement !== "all" || selectedMachine !== null;
  const setControls = (patch: Partial<PullRequestListControls>) => {
    selectionHaptic();
    listControls.setControls(selectedMachine, { ...saved, ...patch });
  };

  const machinesListed = serving
    .map((environment) => environment.environmentId)
    .filter((environmentId) => selectedMachine === null || environmentId === selectedMachine)
    .sort();
  const targetsFor = (words: string) =>
    machinesListed.map((environmentId) => ({
      environmentId,
      input: pullRequestListInput(controls, words),
    }));
  // The whole list stays held under a search, so it narrows at once while the hosts answer, and
  // clearing the field brings every row back without a read.
  const whole = usePullRequestList(targetsFor(""));
  const found = usePullRequestList(targetsFor(query));
  const list = found.isPending && whole.entries.length > 0 ? whole : found;
  const connectedIds = new Set(
    environments
      .filter((environment) => environment.connectionState === "connected")
      .map((environment) => environment.environmentId),
  );
  const entries = filterPullRequestList(
    list.entries,
    controls,
    list.data.viewers,
    query,
    // Rows still waiting on their host's answer narrow by their own words, whichever host it is.
    list === found
      ? list.data.localSearchHosts
      : new Set(list.entries.map((entry) => `${entry.environmentId} ${entry.host}`)),
    connectedIds,
  );
  // Counts are a second read the host charges for, so each page asks once, for all its rows.
  const countRows = useStableCallback(() =>
    list.onViewableItemsChanged({
      viewableItems: list.entries.map((item) => ({ item, isViewable: true })),
    }),
  );
  const listedKey = list.entries.map(scopedPullRequestListKey).join();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the shared list, built for a virtualized one, which rows are on screen
  useEffect(() => {
    if (listedKey !== "") countRows();
  }, [listedKey, countRows]);
  const groups =
    pickedInvolvement === "all"
      ? groupPullRequestRows(
          entries,
          (entry) => list.data.viewers[`${entry.environmentId} ${entry.host}`],
        )
      : [{ id: null, entries }];
  // Over the whole list, so a search never renames the rows it leaves.
  const listed = [...whole.entries, ...list.entries];
  const repositoryNames = pullRequestRepositoryNames(listed.map((entry) => entry.repository));
  const listedOnSeveral = (entry: EnvironmentPullRequestListEntry) =>
    listed.some(
      (other) =>
        other.repository === entry.repository && other.environmentId !== entry.environmentId,
    );

  const open = (entry: EnvironmentPullRequestListEntry) =>
    navigation.dispatch(
      StackActions.push("PullRequest", {
        environmentId: String(entry.environmentId),
        projectId: String(entry.projectId),
        repository: entry.repository,
        number: entry.number,
        host: entry.host,
        initialSummary: entry,
      }),
    );

  const pickControls = useStableCallback((patch: Partial<PullRequestListControls>) =>
    setControls(patch),
  );
  const pickMachine = useStableCallback((environmentId: string | null) => {
    selectionHaptic();
    listControls.setEnvironmentId(environmentId);
  });
  const machineChoices = serving.map((environment) => ({
    id: String(environment.environmentId),
    label: environment.environmentLabel,
  }));
  const machineChoicesKey = JSON.stringify(machineChoices);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the filter menu is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    const machines: readonly { id: string; label: string }[] = JSON.parse(machineChoicesKey);
    const stateLabels: Record<PullRequestListState, string> = {
      open: gt({ context: "pull request state filter" })`Open`,
      merged: gt({ context: "pull request state filter" })`Merged`,
      closed: gt({ context: "pull request state filter" })`Closed`,
      all: gt({ context: "pull request state filter" })`All States`,
    };
    const involvementLabels: Record<PullRequestInvolvement, string> = {
      all: gt({ context: "pull request involvement filter" })`All`,
      reviewing: gt({ context: "pull request involvement filter" })`Reviewing`,
      authored: gt({ context: "pull requests you opened" })`Authored`,
    };
    navigation.setOptions({
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        machines.length === 0
          ? []
          : [
              {
                type: "menu",
                label: gt`Filter`,
                icon: {
                  type: "sfSymbol",
                  name: filtered
                    ? "line.3.horizontal.decrease.circle.fill"
                    : "line.3.horizontal.decrease",
                },
                menu: {
                  title: gt`Show Pull Requests`,
                  items: [
                    {
                      type: "submenu",
                      label: gt`State`,
                      inline: true,
                      items: STATES.map((state) => ({
                        type: "action" as const,
                        label: stateLabels[state],
                        state: pickedState === state ? ("on" as const) : ("off" as const),
                        onPress: () => pickControls({ state }),
                      })),
                    },
                    {
                      type: "submenu",
                      label: gt`Whose`,
                      inline: true,
                      items: INVOLVEMENTS.map((involvement) => ({
                        type: "action" as const,
                        label: involvementLabels[involvement],
                        state:
                          pickedInvolvement === involvement ? ("on" as const) : ("off" as const),
                        onPress: () => pickControls({ involvement }),
                      })),
                    },
                    ...(machines.length > 1
                      ? [
                          {
                            type: "submenu" as const,
                            label: gt`Machines`,
                            inline: true,
                            items: [
                              {
                                type: "action" as const,
                                label: gt`All Machines`,
                                state:
                                  selectedMachine === null ? ("on" as const) : ("off" as const),
                                onPress: () => pickMachine(null),
                              },
                              ...machines.map((machine) => ({
                                type: "action" as const,
                                label: machine.label,
                                state:
                                  selectedMachine === machine.id
                                    ? ("on" as const)
                                    : ("off" as const),
                                onPress: () => pickMachine(machine.id),
                              })),
                            ],
                          },
                        ]
                      : []),
                  ],
                },
              },
            ],
    });
  }, [
    navigation,
    gt,
    filtered,
    pickedState,
    pickedInvolvement,
    selectedMachine,
    machineChoicesKey,
    pickControls,
    pickMachine,
  ]);

  const searchable = serving.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is the native bar's, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: searchable
        ? {
            placement: large ? "stacked" : "integrated",
            placeholder: gt`Search Pull Requests`,
            hideWhenScrolling: true,
            allowToolbarIntegration: false,
            autoCapitalize: "none",
            onChangeText: (event) => setTyped(event.nativeEvent.text),
            onCancelButtonPress: () => setTyped(""),
          }
        : undefined,
    });
  }, [navigation, gt, large, searchable]);

  const groupTitle = {
    authored: gt({ context: "pull requests you opened" })`Authored`,
    "review-requested": gt`Review Requested`,
    others: gt({ context: "pull requests neither yours nor waiting on your review" })`Others`,
  };

  const unsupportedNote = gt`${{ machines: unsupported.map((environment) => environment.environmentLabel).join(", ") }} can’t list pull requests.`;
  const inView = (environment: { readonly environmentId: string }) =>
    selectedMachine === null || environment.environmentId === selectedMachine;
  const notes: MachineNote[] = [
    ...offline.filter(inView).map((environment) => ({
      key: `offline:${environment.environmentId}`,
      text: gt`${{ machine: environment.environmentLabel }} isn’t connected. These are the last pull requests it reported.`,
    })),
    // Only a machine that can list them can be picked, so this one is never the picked one.
    ...(unsupported.length > 0 && selectedMachine === null
      ? [{ key: "unsupported", text: unsupportedNote }]
      : []),
    // An offline machine's failed read is the offline note already, not a transport error dump.
    ...list.data.errors
      .filter(
        (error) =>
          !offline.some((environment) => environment.environmentId === error.environmentId),
      )
      .map((error) => {
        const source = error.projectTitle || machineLabels.get(error.environmentId) || "";
        return {
          key: `error:${error.environmentId}:${error.message}`,
          text: [source, plainErrorText(error.message, m)].filter(Boolean).join(": "),
        };
      }),
    ...(list.loadMoreError
      ? [{ key: "load-more", text: plainErrorText(list.loadMoreError, m) }]
      : []),
  ].filter((note, index, all) => all.findIndex((other) => other.key === note.key) === index);
  const refreshControl = (
    <RefreshControl refreshing={list.refreshing} onRefresh={() => list.onRefresh()} />
  );

  if (connected.length === 0)
    return (
      <MGroupedScreen>
        <MachinesAway
          none={gt`Connect a machine to see the pull requests in its projects.`}
          offline={gt`It may be asleep. Its pull requests come back when it is on.`}
        />
      </MGroupedScreen>
    );
  if (serving.length === 0)
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol={PullRequestGlyph.pullRequest}
          title={gt`Pull Requests Unavailable`}
          description={unsupportedNote}
        />
      </MGroupedScreen>
    );
  if (list.isPending)
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <MSkeletonSection rows={6} face={{ size: 22, radius: 6 }} />
      </MGroupedScreen>
    );
  if (entries.length === 0 && list.error)
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Pull Requests`}
          description={plainErrorText(list.error, m)}
        >
          <MButton
            title={gt`Try Again`}
            size="small"
            variant="tinted"
            onPress={() => list.onRefresh()}
          />
        </MEmptyState>
      </MGroupedScreen>
    );
  if (entries.length === 0 && query !== "")
    return (
      <MGroupedScreen keyboard refreshControl={refreshControl}>
        {list === found ? (
          <MEmptyState
            symbol="magnifyingglass"
            title={gt`No Results for “${{ query }}”`}
            description={gt`Check the spelling, or search a label with label:bug.`}
          />
        ) : (
          <MSkeletonSection rows={3} face={{ size: 22, radius: 6 }} />
        )}
      </MGroupedScreen>
    );
  if (entries.length === 0)
    return (
      <MGroupedScreen refreshControl={refreshControl}>
        <MachineNotes notes={notes} />
        <MEmptyState
          symbol={PullRequestGlyph.pullRequest}
          title={
            controls.state === "open"
              ? gt`No Open Pull Requests`
              : controls.state === "merged"
                ? gt`No Merged Pull Requests`
                : controls.state === "closed"
                  ? gt`No Closed Pull Requests`
                  : gt`No Pull Requests`
          }
          description={
            filtered
              ? gt`Nothing matches this filter.`
              : gt`Pull requests in your projects’ repositories show up here.`
          }
        >
          {filtered ? (
            <MButton
              title={gt`Clear Filters`}
              size="small"
              variant="tinted"
              onPress={() => {
                // Clearing shows every machine, so it resets that scope's picks, not the machine's.
                selectionHaptic();
                listControls.setControls(null, {
                  ...listControls.controlsFor(null),
                  state: "open",
                  involvement: "all",
                });
                if (selectedMachine !== null) listControls.setEnvironmentId(null);
              }}
            />
          ) : null}
        </MEmptyState>
      </MGroupedScreen>
    );

  return (
    // Off at rest, or the list scrolls when the app comes back (see MGroupedScreen).
    <MGroupedScreen keyboard={typed !== ""} refreshControl={refreshControl}>
      <MachineNotes notes={notes} />
      {groups.map((group) => (
        <View key={group.id ?? "rows"}>
          {group.id ? (
            <SectionHeader title={groupTitle[group.id]} count={group.entries.length} />
          ) : null}
          <MSection>
            {group.entries.map((entry) => (
              <PullRequestRow
                key={scopedPullRequestListKey(entry)}
                entry={entry}
                repository={repositoryNames.get(entry.repository) ?? entry.repository}
                machine={
                  listedOnSeveral(entry) ? (machineLabels.get(entry.environmentId) ?? null) : null
                }
                onOpen={open}
              />
            ))}
          </MSection>
        </View>
      ))}
      {list.hasMore ? (
        <MSection>
          <MRow
            title={list.loadingMore ? gt`Loading…` : gt`Load More Pull Requests`}
            action
            disabled={list.loadingMore}
            accessory={list.loadingMore ? "spinner" : "none"}
            onPress={() => list.loadMore(list.loadMoreError !== null)}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}
