import {
  resolveTaskAgentChoice,
  startedTaskStatus,
  taskModelSelection,
  taskPrompt,
  type TaskAgentChoice,
} from "@t3tools/client-runtime/matter/tasks";
import { createChatResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { MatterTask, MatterTaskThreadRef } from "@t3tools/contracts/matterTasks";

import { buildProjectThreadStartTurnInput } from "../../../lib/projectThreadStartTurn";
import { uuidv4 } from "../../../lib/uuid";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { waitForThreadShell } from "../../threads/threadForkNavigation";
import { useNewTaskProjectDefaults } from "../../threads/use-new-task-project-defaults";
import { matterTasksActions } from "./useMatterTasks";

const starts = createChatResendIds(uuidv4);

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
    const text = taskPrompt(task);
    // Edited or moved to another project, the task asks for another chat.
    const startKey = `${project.environmentId}:${project.id}:${task.id}:${text}`;
    const ids = starts.take(startKey);
    const modelSelection = taskModelSelection(choice);
    const result = await startTurn({
      environmentId: project.environmentId,
      input: buildProjectThreadStartTurnInput({
        ...ids,
        createdAt: new Date().toISOString(),
        projectId: project.id,
        projectCwd: project.workspaceRoot,
        text,
        titleText: task.title,
        uploadedAttachments: [],
        modelSelection,
        runtimeMode: defaults.projectSettings.settings.defaultRuntimeMode,
        interactionMode: task.interactionMode,
        workspaceMode: task.workspaceMode,
        branch: null,
        worktreePath: null,
        startFromOrigin: false,
      }),
    });
    const { environmentId } = project;
    if (
      result._tag === "Failure" &&
      !(await starts.failed(startKey, result, (threadId) =>
        waitForThreadShell({ environmentId, threadId }),
      ))
    )
      throw squashAtomCommandFailure(result);
    const linkedThreadRef = {
      environmentId: String(project.environmentId),
      threadId: ids.threadId,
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
    // Unlinked, the task still offers Start, which then links this same chat.
    if (linked) starts.done(startKey);
    return { ref: linkedThreadRef, linked };
  };

  return { choice, start };
}
