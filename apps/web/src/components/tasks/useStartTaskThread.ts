import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { createChatResendIds } from "@t3tools/client-runtime/matter/resend-ids";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { UploadChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type {
  MatterTaskInteractionMode,
  MatterTaskWorkspaceMode,
} from "@t3tools/contracts/matterTasks";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { msg } from "gt-react";

import { mSource as m } from "gt-react";
import { randomUUID } from "~/lib/utils";
import { waitForThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { vcsEnvironment } from "../../state/vcs";

const starts = createChatResendIds(randomUUID);

/** What was started has its chat, so starting it again makes another. */
export const taskThreadDone = starts.done;

export interface StartTaskThreadInput {
  /** What the chat is for: starting it again finds the same chat until `taskThreadDone`. */
  readonly startKey: string;
  readonly project: EnvironmentProject;
  readonly title: string;
  readonly prompt: string;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: MatterTaskInteractionMode;
  readonly workspaceMode: MatterTaskWorkspaceMode;
  readonly attachments?: ReadonlyArray<UploadChatAttachment>;
}

/** Launches a real thread for a task: created, given its prompt and started in one command. */
export function useStartTaskThread() {
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const readStatus = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });

  return async (input: StartTaskThreadInput): Promise<ScopedThreadRef> => {
    const { project } = input;
    let baseBranch: string | null = null;
    if (input.workspaceMode === "worktree") {
      const status = await readStatus({
        environmentId: project.environmentId,
        input: { cwd: project.workspaceRoot, omitResult: false },
      });
      baseBranch =
        status._tag === "Success" && !("omitted" in status.value) && status.value.isRepo
          ? (status.value.refName ?? null)
          : null;
      if (baseBranch === null) {
        throw new Error(m(msg("A worktree needs a Git project with a checked-out branch.")));
      }
    }
    const { commandId, messageId, threadId } = starts.take(input.startKey);
    const threadRef = scopeThreadRef(project.environmentId, threadId);
    const createdAt = new Date().toISOString();
    const result = await startThreadTurn({
      environmentId: project.environmentId,
      input: {
        commandId,
        threadId,
        message: {
          messageId,
          role: "user",
          text: input.prompt,
          attachments: input.attachments ?? [],
        },
        modelSelection: input.modelSelection,
        titleSeed: input.title,
        runtimeMode: input.runtimeMode,
        interactionMode: input.interactionMode,
        bootstrap: {
          createThread: {
            projectId: project.id,
            title: input.title,
            modelSelection: input.modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            branch: baseBranch,
            worktreePath: null,
            createdAt,
          },
          ...(baseBranch === null
            ? {}
            : {
                prepareWorktree: {
                  projectCwd: project.workspaceRoot,
                  baseBranch,
                  requireWorktree: true,
                },
                runSetupScript: true,
              }),
        },
        createdAt,
      },
    });
    if (
      result._tag === "Failure" &&
      !(await starts.failed(input.startKey, result, () => waitForThreadShell(threadRef)))
    )
      throw squashAtomCommandFailure(result);
    return threadRef;
  };
}
