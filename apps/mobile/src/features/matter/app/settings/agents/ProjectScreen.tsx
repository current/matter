import type { MenuAction } from "@react-native-menu/menu";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  deriveProjectGroupLabel,
  type ProjectGroup,
} from "@t3tools/client-runtime/state/project-grouping";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Clipboard from "expo-clipboard";
import { useGT, plural, part } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { mSource as m } from "gt-react-native";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { useThreadShells } from "../../../../../state/entities";
import { readUnloadedThreadCount } from "../../../../../state/olderSettledShelf";
import { projectEnvironment } from "../../../../../state/projects";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import {
  clearComposerDraft,
  composerDraftsAtom,
  findNewTaskDraftKeys,
  waitForComposerDraftsLoaded,
} from "../../../../../state/use-composer-drafts";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../../settings/settings-environment-filter";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { homePath } from "../kit/homePath";
import { MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { AccessibleMenuView } from "../../ui/AccessibleMenuView";
import { selectionHaptic, successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSymbol } from "../../ui/MSymbol";
import { ProjectRepositoriesSection } from "./ProjectRepositoriesSection";

/** One project: its name, checkouts and repositories per machine, pin, archive and removal. */
export function ProjectScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const route = useMatterRoute<MatterSettingsStackParamList, "Project">();
  const { projectKey } = route.params;
  const { availableTargets, projectGroups, getSelectedProjectKey, selectProject } =
    useSettingsEnvironmentFilter();
  const [isRemoving, setIsRemoving] = useState(false);
  const removalPending = useRef(false);
  const group = projectGroups.find((entry) => entry.key === projectKey);
  const connected = new Set(availableTargets.map((target) => target.environmentId));
  const members =
    group?.members
      .map((entry) => entry.project)
      .filter((project) => connected.has(project.environmentId)) ?? [];
  const title = group?.label ?? gt`Project`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title follows a rename, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!group || members.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="folder.badge.questionmark"
          title={gt`Project Unavailable`}
          description={gt`This project has no checkout on a connected machine.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <ProjectContent
      key={members.map((member) => `${member.environmentId}:${member.id}`).join(",")}
      group={group}
      members={members}
      environments={availableTargets}
      hasOtherMembers={members.length < group.members.length}
      isRemoving={isRemoving}
      startRemoval={() => {
        if (removalPending.current) return false;
        removalPending.current = true;
        return true;
      }}
      setIsRemoving={setIsRemoving}
      finishRemoval={() => {
        removalPending.current = false;
        setIsRemoving(false);
      }}
      onProjectRemoved={() => {
        if (getSelectedProjectKey() === projectKey) selectProject(null);
        if (navigation.isFocused()) navigation.goBack();
      }}
    />
  );
}

function ProjectContent(props: {
  readonly group: ProjectGroup;
  readonly members: readonly EnvironmentProject[];
  readonly environments: readonly SettingsTarget[];
  readonly hasOtherMembers: boolean;
  readonly isRemoving: boolean;
  readonly startRemoval: () => boolean;
  readonly setIsRemoving: (isRemoving: boolean) => void;
  readonly finishRemoval: () => void;
  readonly onProjectRemoved: () => void;
}) {
  const gt = useGT();
  const scheme = useColorScheme();
  const { group, members, environments, isRemoving } = props;
  const displayName = deriveProjectGroupLabel({
    groupKey: group.key,
    representative: members[0]!,
    members,
  });
  const threads = useThreadShells();
  const allMembers = group.members.map((member) => member.project);
  const operable = useEnvironmentsWithScope(allMembers, AuthOrchestrationOperateScope);
  const canRemoveGroup = members.every((member) => operable.has(member.environmentId));
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });
  const updateProject = useAtomCommand(projectEnvironment.update, {
    label: "project name update",
    reportFailure: true,
  });
  const organizeProject = useAtomCommand(projectEnvironment.update, {
    label: "project update",
    reportFailure: true,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [isOrganizing, setIsOrganizing] = useState(false);
  const labelFor = (member: EnvironmentProject) =>
    environments.find((entry) => entry.environmentId === member.environmentId)?.label;
  const memberTargets = allMembers.map((member) =>
    environments.find((entry) => entry.environmentId === member.environmentId),
  );
  const offline = memberTargets.some((target) => target === undefined);
  // Older servers drop pin and archive, so their projects don't offer them; offline members are
  // checked when the write runs, so their reason can show.
  const canOrganize =
    allMembers.every(
      (member, index) => memberTargets[index] === undefined || operable.has(member.environmentId),
    ) &&
    memberTargets.every(
      (target) =>
        target === undefined ||
        target.serverConfig.environment.capabilities.projectOrganization === true,
    );

  const organize = async (input: { readonly pinned?: boolean; readonly archived?: boolean }) => {
    setIsOrganizing(true);
    for (const member of allMembers) {
      if (!readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope)) {
        Dialog.alert(gt`Failed to update project`, gt`This connection can no longer change it.`);
        break;
      }
      const result = await organizeProject({
        environmentId: member.environmentId,
        input: { projectId: member.id, ...input },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) {
          const error = squashAtomCommandFailure(result);
          Dialog.alert(
            gt`Failed to update "${{ project: member.title }}"`,
            error instanceof Error
              ? (errorDisplayMessage(error, m) ?? error.message)
              : gt`An error occurred.`,
          );
        }
        break;
      }
    }
    setIsOrganizing(false);
  };

  const saveName = (value: string) => {
    const nextName = value.trim();
    if (isSaving || nextName.length === 0 || nextName === displayName) return;
    setIsSaving(true);
    void Promise.all(
      members.map((member) =>
        updateProject({
          environmentId: member.environmentId,
          input: { projectId: member.id, title: nextName },
        }),
      ),
    ).then((results) => {
      setIsSaving(false);
      if (results.every((result) => result._tag !== "Failure")) successHaptic();
    });
  };

  const checkRemovalAccess = (targets: readonly EnvironmentProject[]) => {
    const denied = targets.find(
      (member) => !readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
    );
    if (!denied) return true;
    const environment = labelFor(denied);
    Dialog.alert(
      gt`Failed to remove project`,
      environment
        ? gt`This connection cannot change projects in ${{ environment }}.`
        : gt`This connection cannot change projects in this environment.`,
    );
    return false;
  };

  const removeMembers = (targets: readonly EnvironmentProject[]) => {
    if (!checkRemovalAccess(targets) || !props.startRemoval()) return;
    const plan = planProjectRemoval(
      {
        members: targets.map((member) => ({ ...member, environmentLabel: labelFor(member) })),
        groupMemberCount: members.length,
        hasOtherMembers: props.hasOtherMembers,
        checkouts: members,
        displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(targets, threads),
      },
      m,
    );
    Dialog.confirm({
      title: plan.targetKind === "checkout" ? gt`Remove Checkout?` : gt`Remove Project?`,
      message: plan.confirmationMessage,
      confirmText: plan.targetKind === "checkout" ? gt`Remove Checkout` : gt`Remove Project`,
      destructive: true,
      onCancel: props.finishRemoval,
      onConfirm: () => {
        void (async () => {
          props.setIsRemoving(true);
          if (!checkRemovalAccess(targets)) return;
          for (const member of targets) {
            if (!checkRemovalAccess([member])) return;
            const result = await deleteProject({
              environmentId: member.environmentId,
              input: { projectId: member.id, force: true },
            });
            if (result._tag === "Failure") {
              if (!isAtomCommandInterrupted(result)) {
                const error = squashAtomCommandFailure(result);
                Dialog.alert(
                  gt`Failed to remove "${{ project: member.title }}"`,
                  error instanceof Error
                    ? (errorDisplayMessage(error, m) ?? error.message)
                    : gt`An error occurred.`,
                );
              }
              return;
            }
            await waitForComposerDraftsLoaded()
              .then(() => {
                for (const draftKey of findNewTaskDraftKeys(
                  appAtomRegistry.get(composerDraftsAtom),
                  { environmentId: member.environmentId, projectId: member.id },
                )) {
                  clearComposerDraft(draftKey);
                }
              })
              .catch((error) => {
                console.warn("[project-removal] could not clear composer drafts", error);
              });
          }
          if (plan.targetKind === "project") props.onProjectRemoved();
        })().finally(props.finishRemoval);
      },
    });
  };

  const removeLabel = props.hasOtherMembers
    ? gt`Remove Checkout`
    : members.length > 1
      ? gt`Remove Project Everywhere`
      : gt`Remove Project`;
  const removeFooter = props.hasOtherMembers
    ? gt`Deletes the connected machines' checkout entries and their chats. Machines that aren't connected and files on disk are not touched.`
    : members.length > 1
      ? gt`${plural(
          { count: members.length },
          {
            other: part`Deletes all ${{ count: members.length }} checkout entries and their threads on every machine. Files on disk are not touched.`,
          },
        )}`
      : gt`Deletes the project entry and its chats. Files on disk are not touched.`;
  const canRemoveCheckout = members.length > 1 || props.hasOtherMembers;

  return (
    <MGroupedScreen keyboard>
      <MSection
        footer={gt`${plural(
          { count: members.length },
          {
            one: part`${{ count: members.length }} checkout`,
            other: part`${{ count: members.length }} checkouts`,
          },
        )}`}
      >
        <MTextFieldRow
          title={gt`Name`}
          value={displayName}
          placeholder={displayName}
          autoCapitalize="words"
          accessibilityLabel={gt`Project name`}
          disabled={isSaving}
          onCommit={saveName}
        />
      </MSection>

      {canOrganize ? (
        <MSection
          footer={
            offline
              ? gt`Connect every machine with this project to change this.`
              : gt({
                  context: "archived projects",
                })`Pinned projects come first in project pickers. Archived ones are left out of them; chats and files are kept.`
          }
        >
          <MSwitchRow
            title={gt({ context: "verb, keep the project at the top" })`Pin`}
            value={group.pinned}
            disabled={isOrganizing || offline}
            onValueChange={(pinned) => void organize({ pinned })}
          />
          <MRow
            title={
              group.archived
                ? gt({ context: "project" })`Unarchive Project`
                : gt({ context: "project" })`Archive Project`
            }
            action
            accessory={isOrganizing ? "spinner" : "none"}
            disabled={isOrganizing || offline}
            onPress={() => void organize({ archived: !group.archived })}
          />
        </MSection>
      ) : null}

      <MSection header={gt`Checkouts`}>
        {members.map((member) => {
          const environment = environments.find(
            (entry) => entry.environmentId === member.environmentId,
          );
          const removable = canRemoveCheckout && operable.has(member.environmentId);
          const actions: MenuAction[] = [
            { id: "copy", title: gt`Copy Path`, image: "doc.on.doc" },
            ...(canRemoveCheckout
              ? [
                  {
                    id: "remove",
                    title: gt`Remove Checkout`,
                    image: "trash",
                    attributes: {
                      destructive: true,
                      ...(removable && !isRemoving ? {} : { disabled: true }),
                    },
                  } satisfies MenuAction,
                ]
              : []),
          ];
          return (
            <AccessibleMenuView
              key={`${member.environmentId}:${member.id}`}
              title={member.workspaceRoot}
              actions={actions}
              themeVariant={scheme === "dark" ? "dark" : "light"}
              shouldOpenOnLongPress={false}
              isAnchoredToRight
              onPressAction={({ nativeEvent }) => {
                if (nativeEvent.event === "copy") {
                  selectionHaptic();
                  void Clipboard.setStringAsync(member.workspaceRoot);
                } else if (nativeEvent.event === "remove" && removable && !isRemoving) {
                  removeMembers([member]);
                }
              }}
            >
              <MRow
                title={member.workspaceRoot.split("/").filter(Boolean).at(-1) ?? member.title}
                subtitle={[environment?.label ?? gt`Machine`, homePath(member.workspaceRoot)].join(
                  "\n",
                )}
                subtitleLines={2}
                accessory={<MSymbol name="ellipsis.circle" size={20} color="tertiaryLabel" />}
              />
            </AccessibleMenuView>
          );
        })}
      </MSection>

      {members.map((member) => (
        <ProjectRepositoriesSection
          key={`${member.environmentId}:${member.id}`}
          member={member}
          header={
            members.length === 1
              ? gt`Repositories`
              : gt`Repositories in ${{ folder: member.workspaceRoot.split("/").filter(Boolean).at(-1) ?? member.title }}`
          }
        />
      ))}

      <MSection footer={removeFooter}>
        <MRow
          title={removeLabel}
          destructive
          accessory={isRemoving ? "spinner" : "none"}
          disabled={!canRemoveGroup || isRemoving}
          onPress={() => removeMembers(members)}
        />
      </MSection>
    </MGroupedScreen>
  );
}
