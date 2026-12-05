import {
  resolveTaskAgentChoice,
  startedTaskStatus,
  taskModelSelection,
  taskPrompt,
  type TaskAgentChoice,
} from "@t3tools/client-runtime/matter/tasks";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MatterTask, MatterTaskThreadRef } from "@t3tools/contracts";
import { buildTemporaryWorktreeBranchName } from "@t3tools/shared/git";

import { makeTurnCommandMetadata } from "../../../lib/commandMetadata";
import { buildProjectThreadStartTurnInput } from "../../../lib/projectThreadStartTurn";
import { randomHex } from "../../../lib/uuid";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useNewTaskProjectDefaults } from "../../threads/use-new-task-project-defaults";
import { matterTasksActions } from "./useMatterTasks";

/**
 * The agent a task would start with in its project, and Start: the same launch the new-thread
 * flow sends (create, prompt and start in one `startTurn` with a `createThread` bootstrap), then
 * the task links the thread and moves to In progress.
 */
export function useStartMatterTask(task: MatterTask, project: EnvironmentProject | null) {
  const defaults = useNewTaskProjectDefaults(project);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, {
    label: "start task",
    reportFailure: false,
  });
  const choice: TaskAgentChoice | null =
    project === null
      ? null
      : resolveTaskAgentChoice({
          providers: defaults.serverConfig?.providers ?? [],
          providerInstanceId: task.providerInstanceId,
          model: task.model,
          effort: task.effort,
          defaultSelection: defaults.projectSettings.settings.defaultModelSelection ?? null,
        });

  /** Starts the thread; `linked` is false when it started but the task could not record it. */
  const start = async (): Promise<{ ref: MatterTaskThreadRef; linked: boolean }> => {
    if (project === null || choice === null) throw new Error("Nothing to start.");
    const metadata = makeTurnCommandMetadata();
    const modelSelection = taskModelSelection(choice);
    const result = await startTurn({
      environmentId: project.environmentId,
      input: buildProjectThreadStartTurnInput({
        ...metadata,
        projectId: project.id,
        projectCwd: project.workspaceRoot,
        text: taskPrompt(task),
        titleText: task.title,
        uploadedAttachments: [],
        modelSelection,
        runtimeMode: defaults.projectSettings.settings.defaultRuntimeMode,
        interactionMode: task.interactionMode,
        workspaceMode: task.workspaceMode,
        branch: null,
        worktreePath: null,
        startFromOrigin: false,
        worktreeBranchName: buildTemporaryWorktreeBranchName(randomHex),
      }),
    });
    if (result._tag === "Failure") throw squashAtomCommandFailure(result);
    const linkedThreadRef = {
      environmentId: String(project.environmentId),
      threadId: metadata.threadId,
    };
    const linked = await matterTasksActions
      .update(project.environmentId, task.id, {
        linkedThreadRef,
        status: startedTaskStatus(task.status),
        providerInstanceId: choice.provider.instanceId,
        model: choice.model.slug,
        effort: choice.effort,
      })
      .then(
        () => true,
        () => false,
      );
    return { ref: linkedThreadRef, linked };
  };

  return { choice, start };
}
