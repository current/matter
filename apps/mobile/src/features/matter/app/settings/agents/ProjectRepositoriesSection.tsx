import { MenuView } from "@react-native-menu/menu";
import {
  appendTrackedFolders,
  suggestedTrackedFolders,
} from "@t3tools/client-runtime/state/projects";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  PROJECT_TRACKED_FOLDERS_MAX,
  type ProjectTrackedFolder,
  type WorkspaceFolderState,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { filesystemEnvironment } from "../../../../../state/filesystem";
import { projectEnvironment } from "../../../../../state/projects";
import { useEnvironmentQuery } from "../../../../../state/query";
import { useEnvironmentScope } from "../../../../../state/session";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { MRow, MSection } from "../../ui/MList";
import { MSymbol } from "../../ui/MSymbol";

const FOLDER_STATE_LABELS: Record<WorkspaceFolderState, string> = {
  git: msg("Git repository"),
  plain: msg("Folder", { $context: "a plain folder that is not a Git repository" }),
  missing: msg("Missing", { $context: "folder state: not found on disk" }),
};

/** A checkout's tracked folders: paths on its own machine, so each checkout has its own section. */
export function ProjectRepositoriesSection(props: {
  readonly member: EnvironmentProject;
  readonly header: string;
}) {
  const { member } = props;
  const gt = useGT();
  const m = useMessages();
  const scheme = useColorScheme();
  const tracked = member.trackedFolders ?? [];
  const canEdit = useEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope);
  const canReadFiles = useEnvironmentScope(member.environmentId, AuthFilesystemReadScope);
  // Read from disk: the project's own copy of the list can be a moment behind a clone.
  const listQuery = useEnvironmentQuery(
    canReadFiles
      ? filesystemEnvironment.listFolders({
          environmentId: member.environmentId,
          input: { projectId: member.id },
        })
      : null,
  );
  const folders: ReadonlyArray<ProjectTrackedFolder & { state?: WorkspaceFolderState }> =
    listQuery.data?.folders ?? tracked;
  // Only a workspace file's folders are offered: the rest is found without asking.
  const scanQuery = useEnvironmentQuery(
    canReadFiles
      ? filesystemEnvironment.scanFolders({
          environmentId: member.environmentId,
          input: { workspaceRoot: member.workspaceRoot },
        })
      : null,
  );
  const suggested = suggestedTrackedFolders(folders, scanQuery.data?.folders ?? []);
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const [isSaving, setIsSaving] = useState(false);
  // A save builds on the listed folders, so it waits for the list that follows the last one.
  const isBusy = isSaving || listQuery.isPending;
  const added = folders.filter((folder) => folder.discovered !== true);

  const save = async (
    change: { readonly track: ProjectTrackedFolder } | { readonly untrack: string },
  ) => {
    setIsSaving(true);
    const result = await updateProject({
      environmentId: member.environmentId,
      input: {
        projectId: member.id,
        ...("track" in change
          ? { trackFolders: [{ path: change.track.path, name: change.track.name }] }
          : { untrackFolders: [change.untrack] }),
      },
    });
    setIsSaving(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(
          gt("Failed to update repositories"),
          error instanceof Error ? error.message : gt("An error occurred."),
        );
      }
      return;
    }
    listQuery.refresh();
  };

  const remove = (folder: ProjectTrackedFolder) =>
    Dialog.confirm({
      title: gt("Remove {name}?", { name: folder.name }),
      message: gt("Agents in this project stop working in {name}. Files on disk are not touched.", {
        name: folder.name,
      }),
      confirmText: gt("Remove", { $context: "verb, removes a folder from the project" }),
      destructive: true,
      onConfirm: () => void save({ untrack: folder.path }),
    });

  const add = (folder: ProjectTrackedFolder) => {
    if (appendTrackedFolders(added, [folder]) === null) {
      Dialog.alert(
        gt("Too Many Folders"),
        gt("A project can cover up to {max} folders.", { max: PROJECT_TRACKED_FOLDERS_MAX }),
      );
      return;
    }
    void save({ track: folder });
  };

  // A checkout with no repositories inside it has nothing to list or offer.
  if (folders.length === 0 && suggested.length === 0) return null;
  return (
    <MSection
      header={props.header}
      footer={gt(
        "Repositories inside this project's folder are part of it as soon as they are there.",
      )}
    >
      {folders.map((folder) => {
        const row = (
          <MRow
            key={folder.path}
            title={folder.name}
            subtitle={folder.path}
            value={folder.state === undefined ? null : m(FOLDER_STATE_LABELS[folder.state])}
            accessory={
              // A repository inside the project folder is there for as long as it is on disk.
              folder.discovered === true ? (
                "none"
              ) : (
                <MSymbol name="ellipsis.circle" size={20} color="tertiaryLabel" />
              )
            }
          />
        );
        if (folder.discovered === true || !canEdit || isBusy) return row;
        return (
          <MenuView
            key={folder.path}
            title={folder.path}
            actions={[
              {
                id: "remove",
                title: gt("Remove From Project"),
                image: "minus.circle",
                attributes: { destructive: true },
              },
            ]}
            themeVariant={scheme === "dark" ? "dark" : "light"}
            shouldOpenOnLongPress={false}
            isAnchoredToRight
            onPressAction={() => remove(folder)}
          >
            {row}
          </MenuView>
        );
      })}
      {suggested.map((folder) => (
        <MRow
          key={`add:${folder.path}`}
          title={gt("Add {name}", { name: folder.name })}
          subtitle={gt("Listed in the workspace file · {path}", { path: folder.path })}
          action
          accessory="none"
          disabled={!canEdit || isBusy}
          onPress={() => add(folder)}
        />
      ))}
    </MSection>
  );
}
