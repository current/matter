import { ProjectId, TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_TASK_NOTE_MAX_LENGTH,
  MATTER_TASK_TITLE_MAX_LENGTH,
  MatterTaskDueDate,
  MatterTaskPriority,
  MatterTaskStatus,
} from "@t3tools/contracts/matterTasks";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as MatterTasksService from "../../../matter/tasks/MatterTasksService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Matter fork: agents read and file to-dos on the user's Tasks board (/tasks).

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    MatterTasksService.MatterTasksService,
  ],
};

const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(MATTER_TASK_TITLE_MAX_LENGTH));
const Note = Schema.String.check(Schema.isMaxLength(MATTER_TASK_NOTE_MAX_LENGTH));
const DueDate = MatterTaskDueDate.annotate({ description: "YYYY-MM-DD" });

export const MatterTaskSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  note: Schema.String,
  status: MatterTaskStatus,
  priority: MatterTaskPriority,
  dueDate: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
  threadLink: Schema.NullOr(Schema.String),
  filedByThreadLink: Schema.NullOr(Schema.String),
});

const TaskResult = Schema.Struct({ task: MatterTaskSummary });

const CreateTool = Tool.make("matter_task_create", {
  ...shared,
  description:
    "Add a to-do to the user's Tasks board, such as a follow-up for them to pick up later. It records this thread as its source. Not for handing work to an agent now.",
  parameters: Schema.Struct({
    title: Title,
    note: Schema.optionalKey(Note),
    priority: Schema.optionalKey(MatterTaskPriority),
    dueDate: Schema.optionalKey(DueDate),
    projectId: Schema.optionalKey(
      ProjectId.annotate({ description: "Defaults to this thread's project." }),
    ),
  }),
  success: TaskResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  // A delegated child reports follow-ups to its parent; only the user's own threads file them.
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromSubagents);

const ListTool = Tool.make("matter_task_list", {
  ...shared,
  description: "List the user's Tasks board. Done tasks only with `includeDone`.",
  parameters: Schema.Struct({
    status: Schema.optionalKey(MatterTaskStatus),
    includeDone: Schema.optionalKey(Schema.Boolean),
  }),
  success: Schema.Struct({ tasks: Schema.Array(MatterTaskSummary) }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const UpdateTool = Tool.make("matter_task_update", {
  ...shared,
  description: "Change a Tasks board task by `id`. Omitted fields stay; `dueDate: null` clears it.",
  parameters: Schema.Struct({
    id: TrimmedNonEmptyString,
    title: Schema.optionalKey(Title),
    note: Schema.optionalKey(Note),
    status: Schema.optionalKey(MatterTaskStatus),
    priority: Schema.optionalKey(MatterTaskPriority),
    dueDate: Schema.optionalKey(Schema.NullOr(DueDate)),
  }),
  success: TaskResult,
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false);

export const MatterTasksToolkit = Toolkit.make(CreateTool, ListTool, UpdateTool);
