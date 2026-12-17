import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  MATTER_ROOM_THREAD_PREFIX,
  isListedThreadLineage,
  trimAsciiWhitespace,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useLayoutEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { RefreshControl } from "../../../../../components/ui/RefreshControl";
import * as Dialog from "../../../../../components/ui/Dialog";
import {
  buildModelOptions,
  groupByProvider,
  type ModelOption,
} from "../../../../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../../../../lib/providerOptions";
import { useEnvironmentServerConfig, useVisibleThreadShells } from "../../../../../state/entities";
import {
  useDebouncedValue,
  usePaginatedBranches,
  useThreadSearch,
} from "../../../../../state/queries";
import { serverEnvironment } from "../../../../../state/server";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import {
  useScheduledTaskDestinationLabel,
  useScheduledTaskEditor,
} from "../../../../settings/scheduled-task-editor";
import {
  unbindDraftFromThread,
  type ScheduledTaskDraft,
} from "../../../../settings/scheduledTaskDraft";
import { branchBadgeLabel } from "../../../../threads/new-task-flow-provider";
import {
  createProviderCatalogRefreshRunner,
  providerCatalogRefreshError,
} from "../../../../threads/provider-catalog-refresh";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  selectableChoices,
  withManagedRuntimeModeLimits,
} from "../../../../threads/thread-settings-options";
import { useRefreshBranchesOnFocus } from "../../../../threads/use-refresh-branches-on-focus";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterColors } from "../../ui/tokens";
import { MCheckRow, MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import type { ScheduledTaskSheetParamList } from "./routes";
import { homePath } from "../kit/homePath";
import { draftWithProject, useScheduledTaskProjects } from "./scheduledTaskProjects";
import { THREAD_MODE_LABELS } from "./scheduledTaskFormat";

const ULTRATHINK = "Ultrathink";

/** Binds the task to a thread; a task that started a new thread each run then continues it. */
function moveDraftToThread(
  draft: ScheduledTaskDraft,
  thread: { readonly id: ThreadId; readonly projectId: ProjectId },
): ScheduledTaskDraft {
  return {
    ...draft,
    threadId: thread.id,
    projectId: thread.projectId,
    threadMode: draft.threadMode === "new_thread" ? "continue" : draft.threadMode,
  };
}

function MissingDraft() {
  const gt = useGT();
  return (
    <MGroupedScreen>
      <MEmptyState
        symbol="clock.badge.questionmark"
        title={gt`No Task Open`}
        description={gt`Open a scheduled task first.`}
      />
    </MGroupedScreen>
  );
}

/** A native search field in the bar, its text kept here. */
function useBarSearch(placeholder: string): string {
  const navigation = useMatterNavigation<ScheduledTaskSheetParamList>();
  const [query, setQuery] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the search field is UIKit's, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placeholder,
        hideWhenScrolling: false,
        autoCapitalize: "none",
        onChangeText: (event) => setQuery(event.nativeEvent.text),
      },
    });
  }, [navigation, placeholder]);
  return query;
}

function Loading() {
  return (
    <View style={{ paddingVertical: 24 }}>
      <ActivityIndicator color={MatterColors.secondaryLabel} />
    </View>
  );
}

export function ScheduledTaskProjectScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<ScheduledTaskSheetParamList>();
  const { editor, setEditor } = useScheduledTaskEditor();
  const config = useEnvironmentServerConfig(editor?.environmentId ?? null);
  const projects = useScheduledTaskProjects(editor?.environmentId ?? null, editor?.draft ?? null);
  if (!editor) return <MissingDraft />;
  if (projects.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="folder"
          title={gt`No Projects`}
          description={gt`Add a project on this machine to schedule tasks in it.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection
        footer={
          editor.draft.threadId !== null
            ? gt`Choosing another project stops runs going to the current thread.`
            : undefined
        }
      >
        {projects.map((project) => (
          <MCheckRow
            key={project.id}
            title={project.title}
            subtitle={project.archivedAt != null ? gt`Archived` : homePath(project.workspaceRoot)}
            checked={project.id === editor.draft.projectId}
            onPress={() => {
              setEditor((current) =>
                current && current.environmentId === editor.environmentId
                  ? { ...current, draft: draftWithProject(current.draft, project, config) }
                  : current,
              );
              navigation.goBack();
            }}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}

export function ScheduledTaskModelScreen() {
  const gt = useGT();
  const m = useMessages();
  const { editor, setEditor } = useScheduledTaskEditor();
  const environmentId = editor?.environmentId ?? null;
  const config = useEnvironmentServerConfig(environmentId);
  const query = useBarSearch(gt`Search models`);
  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const refreshCatalog = useEffectEvent(() => {
    if (environmentId === null || config?.environment.capabilities.modelCatalogRefresh !== true)
      return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine for newly released models when the list opens, as the composer's picker does
  useEffect(() => {
    refreshCatalog();
  }, []);

  if (!editor) return <MissingDraft />;
  const selected = editor.draft.modelSelection;
  const models = buildModelOptions(config, selected, undefined, editor.draft.projectId);
  const isSelected = (option: ModelOption) =>
    option.selection.instanceId === selected?.instanceId &&
    option.selection.model === selected?.model;
  const selectedOption = models.find(isSelected);
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: selectedOption?.capabilities,
    selections: selected?.options,
  });
  const promptTraits = getPromptControlledTraits(descriptors, editor.draft.prompt);
  const runtimeChoices = withManagedRuntimeModeLimits(
    runtimeModeChoicesForSupportedModes(selectedOption?.supportedRuntimeModes),
    [config?.managedPolicy],
    m,
  );
  const runtimeMode = compatibleRuntimeModeForChoices(editor.draft.runtimeMode, runtimeChoices);
  const needle = query.trim().toLocaleLowerCase();
  const groups = groupByProvider(
    models.filter(
      (option) =>
        isSelected(option) ||
        (!option.isHidden &&
          (!option.isLegacy || needle.length > 0) &&
          [option.label, option.subtitle, option.selection.model, option.providerLabel].some(
            (value) => value.toLocaleLowerCase().includes(needle),
          )),
    ),
  );

  const updateDraft = (update: (draft: ScheduledTaskDraft) => ScheduledTaskDraft) =>
    setEditor((current) =>
      current && current.environmentId === editor.environmentId
        ? { ...current, draft: update(current.draft) }
        : current,
    );
  const applyOption = (id: string, value: string | boolean) => {
    const descriptor = descriptors.find((entry) => entry.id === id);
    const change =
      descriptor?.type === "select" && typeof value === "string"
        ? getTraitSelectChange(
            { ...promptTraits, descriptors },
            descriptor,
            editor.draft.prompt,
            value,
          )
        : null;
    if (descriptor?.type === "select" && !change) return;
    const options = change
      ? (change.modelOptions ?? [])
      : applyProviderOptionSelection(descriptors, { id, value });
    if (!options) return;
    updateDraft((draft) => ({
      ...draft,
      prompt: change && change.prompt !== draft.prompt ? change.prompt : draft.prompt,
      modelSelection: draft.modelSelection ? { ...draft.modelSelection, options } : null,
      modelSelectionIsExplicit: draft.modelSelection ? true : draft.modelSelectionIsExplicit,
    }));
  };

  return (
    <MGroupedScreen
      keyboard
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            if (environmentId === null || refreshing) return;
            setRefreshing(true);
            void createProviderCatalogRefreshRunner(refreshProvidersCommand)(environmentId).then(
              (result) => {
                setRefreshing(false);
                const error = providerCatalogRefreshError(result, m);
                if (error) Dialog.alert(gt`Could Not Refresh Models`, error);
              },
            );
          }}
        />
      }
    >
      {needle.length === 0 && selectedOption ? (
        <MSection header={gt`Options`}>
          {descriptors.map((descriptor) =>
            descriptor.type === "select" ? (
              <MMenuRow
                key={descriptor.id}
                title={descriptor.label}
                choices={selectableChoices(descriptor).map((choice) => ({
                  value: choice.id,
                  label: choice.label,
                  description: choice.description,
                }))}
                selected={
                  promptTraits.ultrathinkPromptControlled &&
                  descriptor.id === promptTraits.primarySelectDescriptor?.id
                    ? undefined
                    : String(getProviderOptionCurrentValue(descriptor, selected, null) ?? "")
                }
                placeholder={
                  promptTraits.ultrathinkPromptControlled &&
                  descriptor.id === promptTraits.primarySelectDescriptor?.id
                    ? ULTRATHINK
                    : getProviderOptionCurrentLabel(descriptor, selected, null)
                }
                onSelect={(value) => applyOption(descriptor.id, value)}
              />
            ) : (
              <MSwitchRow
                key={descriptor.id}
                title={descriptor.label}
                value={descriptor.currentValue ?? false}
                onValueChange={(value) => applyOption(descriptor.id, value)}
              />
            ),
          )}
          <MMenuRow
            title={gt`Permissions`}
            choices={runtimeChoices.map((choice) => ({
              value: choice.mode,
              label: m(choice.label),
              description: choice.disabledReason ?? m(choice.description),
              disabled: choice.disabledReason !== undefined,
            }))}
            selected={runtimeMode}
            onSelect={(mode) => updateDraft((draft) => ({ ...draft, runtimeMode: mode }))}
          />
        </MSection>
      ) : null}
      {groups.length === 0 ? (
        <MEmptyState
          symbol="cpu"
          title={needle ? gt`No Matching Models` : gt`No Models Available`}
          description={
            needle ? undefined : gt`Set up a provider on this machine to choose its models.`
          }
        />
      ) : (
        groups.map((group) => (
          <MSection key={group.providerKey} header={group.providerLabel}>
            {group.models.map((option) => (
              <MCheckRow
                key={option.key}
                title={option.label}
                subtitle={
                  option.isUnavailable
                    ? gt`Unavailable`
                    : option.subtitle && option.subtitle !== group.providerLabel
                      ? option.subtitle
                      : null
                }
                checked={isSelected(option)}
                disabled={option.isUnavailable === true}
                onPress={() =>
                  updateDraft((draft) => ({
                    ...draft,
                    modelSelection: option.selection,
                    modelSelectionIsExplicit: true,
                  }))
                }
              />
            ))}
          </MSection>
        ))
      )}
    </MGroupedScreen>
  );
}

export function ScheduledTaskBranchScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<ScheduledTaskSheetParamList>();
  const { editor, setEditor } = useScheduledTaskEditor();
  const projects = useScheduledTaskProjects(editor?.environmentId ?? null, editor?.draft ?? null);
  const project = projects.find((entry) => entry.id === editor?.draft.projectId) ?? null;
  const query = useBarSearch(gt`Find a branch`);
  const debouncedQuery = useDebouncedValue(query, 150);
  const branches = usePaginatedBranches({
    environmentId: editor?.environmentId ?? null,
    cwd: project?.workspaceRoot ?? null,
    query: debouncedQuery,
  });
  useRefreshBranchesOnFocus(project?.environmentId, project?.workspaceRoot);
  if (!editor) return <MissingDraft />;
  const visible = branches.refs.filter(
    (branch) => !branch.isRemote && branch.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selectedName =
    trimAsciiWhitespace(editor.draft.baseRef) || debouncedQuery.trim() || branches.data === null
      ? editor.draft.baseRef
      : scheduledTaskWorktreeBaseRef("", branches.refs);
  const loading =
    query.trim() !== debouncedQuery.trim() || (branches.isPending && branches.data === null);
  const error = project ? branches.error : gt`This project is no longer available.`;
  const setDraft = (update: (draft: ScheduledTaskDraft) => ScheduledTaskDraft) =>
    setEditor((current) => (current ? { ...current, draft: update(current.draft) } : current));

  return (
    <MGroupedScreen
      keyboard
      refreshControl={<RefreshControl refreshing={false} onRefresh={branches.refresh} />}
    >
      <MSection footer={gt`New worktrees start from the remote's copy of the branch.`}>
        <MSwitchRow
          title={gt`Start from Remote`}
          value={editor.draft.startFromOrigin}
          onValueChange={(startFromOrigin) => setDraft((draft) => ({ ...draft, startFromOrigin }))}
        />
      </MSection>
      {visible.length === 0 ? (
        loading ? (
          <Loading />
        ) : error ? (
          <MSection>
            <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
              {error}
            </MNoteRow>
            {project ? (
              <MRow title={gt`Try Again`} action accessory="none" onPress={branches.refresh} />
            ) : null}
          </MSection>
        ) : (
          <MEmptyState
            symbol="arrow.triangle.branch"
            title={query ? gt`No Matching Branches` : gt`No Branches`}
          />
        )
      ) : (
        <MSection header={gt`Base Branch`}>
          {visible.map((branch) => (
            <MCheckRow
              key={`${branch.remoteName ?? "local"}:${branch.name}:${branch.worktreePath ?? ""}`}
              title={branch.name}
              subtitle={branchBadgeLabel({ branch, project }, m)}
              checked={branch.name === selectedName}
              onPress={() => {
                setDraft((draft) => ({ ...draft, baseRef: branch.name }));
                navigation.goBack();
              }}
            />
          ))}
          {branches.data?.nextCursor != null ? (
            <MRow
              title={branches.isFetchingNextPage ? gt`Loading…` : gt`Show More Branches`}
              action
              accessory={branches.isFetchingNextPage ? "spinner" : "none"}
              disabled={branches.isFetchingNextPage}
              onPress={branches.loadNext}
            />
          ) : null}
        </MSection>
      )}
    </MGroupedScreen>
  );
}

export function ScheduledTaskThreadScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<ScheduledTaskSheetParamList>();
  const { editor, setEditor } = useScheduledTaskEditor();
  const environmentId = editor?.environmentId ?? null;
  const projectId = editor?.draft.projectId ?? null;
  const threadId = editor?.draft.threadId ?? null;
  const currentLabel = useScheduledTaskDestinationLabel(environmentId, threadId);
  const shells = useVisibleThreadShells();
  const query = useBarSearch(gt`Search threads, including older ones`);
  // Mounts older settled threads matching the query, which shells may leave out.
  useThreadSearch(
    environmentId !== null && projectId !== null ? [environmentId] : [],
    query,
    environmentId === null || projectId === null
      ? { titlesOnly: true }
      : { titlesOnly: true, projectIdsByEnvironment: { [environmentId]: [projectId] } },
  );
  if (!editor) return <MissingDraft />;

  const needle = query.trim().toLocaleLowerCase();
  const threads = shells
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.projectId === projectId &&
        !thread.id.startsWith(MATTER_ROOM_THREAD_PREFIX) &&
        thread.id !== threadId &&
        thread.archivedAt === null &&
        isListedThreadLineage(thread.lineage) &&
        thread.title.toLocaleLowerCase().includes(needle),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const pick = (thread: (typeof threads)[number] | null) => {
    setEditor((current) =>
      current
        ? {
            ...current,
            draft: thread
              ? moveDraftToThread(current.draft, thread)
              : { ...unbindDraftFromThread(current.draft), threadMode: "new_thread" },
          }
        : current,
    );
    navigation.goBack();
  };
  const showsCurrent = threadId !== null && currentLabel.toLocaleLowerCase().includes(needle);

  return (
    <MGroupedScreen keyboard>
      {needle.length === 0 || showsCurrent ? (
        <MSection>
          {needle.length === 0 ? (
            <MCheckRow
              title={m(THREAD_MODE_LABELS.new_thread)}
              checked={threadId === null && editor.draft.threadMode === "new_thread"}
              onPress={() => pick(null)}
            />
          ) : null}
          {showsCurrent ? (
            <MCheckRow title={currentLabel} checked onPress={() => navigation.goBack()} />
          ) : null}
        </MSection>
      ) : null}
      {threads.length > 0 ? (
        <MSection header={gt`Threads`}>
          {threads.map((thread) => (
            <MCheckRow
              key={thread.id}
              title={thread.title.trim() || gt`Untitled Thread`}
              checked={false}
              onPress={() => pick(thread)}
            />
          ))}
        </MSection>
      ) : needle.length > 0 && !showsCurrent ? (
        <MEmptyState symbol="magnifyingglass" title={gt`No Matching Threads`} />
      ) : null}
    </MGroupedScreen>
  );
}
