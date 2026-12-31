import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { SheetHeader } from "../../../../components/ui/SheetHeader";
import { useProject, useProjects } from "../../../../state/entities";
import { useEnvironmentPresentation } from "../../../../state/presentation";
import { projectEnvironment } from "../../../../state/projects";
import { environmentThreadShells } from "../../../../state/threads";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { ProjectFace } from "../drawer/ProjectFace";
import { projectFolderHint } from "../projectFolder";
import { MCheckRow } from "../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MRow, MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, readableColumn, usePageMargins } from "../ui/tokens";

/**
 * Moves a chat to another project of its machine, or out of any project. Projects go by name; a
 * folder shows only where two share one.
 */
export function ChatMoveSheet({
  route,
}: StaticScreenProps<{
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly mode: "project" | "scratch";
}>) {
  const { environmentId, threadId, mode } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const margins = usePageMargins();
  const machine = useEnvironmentPresentation(environmentId).presentation?.entry.target.label;
  const thread = useAtomValue(
    environmentThreadShells.threadWorkspaceAtom({ environmentId, threadId }),
  );
  const current = useProject(thread ? scopeProjectRef(environmentId, thread.projectId) : null);
  const inWorktree = thread != null && thread.worktreePath !== null;
  const known = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && project.archivedAt == null && !project.isScratch,
  );
  const projects = known.filter((project) => project.id !== current?.id || inWorktree);
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [selection, setSelection] = useState<ProjectId | "scratch" | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scratch = mode === "scratch";
  const inProject = current != null && !current.isScratch;

  const submit = async () => {
    const choice = scratch ? "scratch" : selection;
    if (choice === null || pending) return;
    setPending(true);
    setError(null);
    const result = await move({
      environmentId,
      input: {
        threadId,
        target: choice === "scratch" ? { type: "scratch" } : { type: "project", projectId: choice },
      },
    });
    setPending(false);
    if (result._tag === "Failure") {
      errorHaptic();
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Couldn’t move this chat.`,
      );
      return;
    }
    successHaptic();
    // Dismissed meanwhile, a plain goBack would pop the page underneath instead.
    if (navigation.isFocused()) navigation.goBack();
  };

  return (
    <View collapsable={false} style={styles.sheet}>
      <SheetHeader
        presentation="native"
        title={scratch ? gt`Continue Without a Project` : gt`Move to Project`}
        onClose={() => navigation.goBack()}
      />
      <MGroupedScreen>
        {scratch ? (
          <MText color="secondaryLabel" style={[readableColumn(margins), styles.note]}>
            {gt`This chat continues in an empty folder. Its conversation stays here.`}
          </MText>
        ) : (
          <>
            <MSection
              iconInset
              header={gt`Current Project`}
              footer={gt`The conversation stays with the chat. Files stay where they are.`}
            >
              <MRow
                title={inProject ? current.title : gt`No project`}
                subtitle={
                  inWorktree
                    ? gt`In its own worktree`
                    : inProject
                      ? projectFolderHint(current, known)
                      : null
                }
                leading={
                  <ProjectFace
                    project={inProject ? current : undefined}
                    size={MatterSpace.iconTile}
                  />
                }
              />
            </MSection>
            <MSection iconInset header={machine ? gt`Projects on ${{ machine }}` : gt`Projects`}>
              {projects.map((project) => (
                <MCheckRow
                  key={project.id}
                  title={project.title}
                  subtitle={
                    project.id === current?.id
                      ? gt`The project’s main folder`
                      : projectFolderHint(project, known)
                  }
                  leading={<ProjectFace project={project} size={MatterSpace.iconTile} />}
                  checked={selection === project.id}
                  disabled={pending}
                  onPress={() => setSelection(project.id)}
                />
              ))}
              {current?.isScratch ? null : (
                <MCheckRow
                  title={gt`No project`}
                  leading={<ProjectFace project={undefined} size={MatterSpace.iconTile} />}
                  checked={selection === "scratch"}
                  disabled={pending}
                  onPress={() => setSelection("scratch")}
                />
              )}
            </MSection>
          </>
        )}
        <View style={[readableColumn(margins), styles.submit]}>
          <MButton
            title={scratch ? gt`Continue` : gt`Move Chat`}
            loading={pending}
            disabled={!scratch && selection === null}
            onPress={() => void submit()}
          />
          {error ? (
            <MText
              variant="footnote"
              accessibilityRole="alert"
              style={{ color: MatterColors.errorInk }}
            >
              {error}
            </MText>
          ) : null}
        </View>
      </MGroupedScreen>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  note: { marginBottom: MatterSpace.sectionGap },
  submit: { gap: 12 },
});
