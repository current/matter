import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterTask, MatterTaskThreadRef } from "@t3tools/contracts/matterTasks";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import * as MatterTasksService from "../../../matter/tasks/MatterTasksService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller } from "../../threadAccess.ts";
import { MatterTasksToolkit } from "./tools.ts";

const toFailure = (error: MatterTasksService.MatterTasksError) =>
  error.reason === "not_found"
    ? new OrchestratorMcpFailure({
        code: "invalid_request",
        message: `No task has id ${error.detail ?? ""}. Call matter_task_list for ids.`,
      })
    : new OrchestratorMcpFailure({
        code: "orchestration_error",
        message: "The Tasks board could not be read or saved.",
      });

const linkFor = (scope: McpInvocationContext.McpInvocationScope, ref: MatterTaskThreadRef | null) =>
  ref === null
    ? null
    : McpInvocationContext.threadLinkFor(
        { environmentId: EnvironmentId.make(ref.environmentId), client: scope.client },
        ThreadId.make(ref.threadId),
      );

const summarize = (scope: McpInvocationContext.McpInvocationScope, task: MatterTask) => ({
  id: task.id,
  title: task.title,
  note: task.note,
  status: task.status,
  priority: task.priority,
  dueDate: task.dueDate,
  projectId: task.projectId,
  threadLink: linkFor(scope, task.linkedThreadRef),
  filedByThreadLink: linkFor(scope, task.createdByThreadRef),
});

export const layer = McpToolAccess.toLayer(MatterTasksToolkit, {
  matter_task_list: McpToolAccess.reads(({ status, includeDone }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const tasks = yield* (yield* MatterTasksService.MatterTasksService).list.pipe(
        Effect.mapError(toFailure),
      );
      return {
        tasks: tasks
          .filter((task) =>
            status === undefined
              ? includeDone === true || task.status !== "done"
              : task.status === status,
          )
          .map((task) => summarize(scope, task)),
      };
    }),
  ),
  matter_task_create: McpToolAccess.writes(({ projectId, ...fields }) =>
    Effect.gen(function* () {
      const { scope, caller } = yield* loadCaller();
      const service = yield* MatterTasksService.MatterTasksService;
      const task = yield* service
        .create(
          { ...fields, projectId: projectId ?? caller?.projectId ?? null },
          {
            createdByThreadRef:
              scope.thread === undefined
                ? null
                : { environmentId: scope.environmentId, threadId: scope.thread.threadId },
          },
        )
        .pipe(Effect.mapError(toFailure));
      return { task: summarize(scope, task) };
    }),
  ),
  matter_task_update: McpToolAccess.writes(({ id, ...patch }) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const service = yield* MatterTasksService.MatterTasksService;
      const task = yield* service.update(id, patch).pipe(Effect.mapError(toFailure));
      return { task: summarize(scope, task) };
    }),
  ),
});
