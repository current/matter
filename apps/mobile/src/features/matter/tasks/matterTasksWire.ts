import {
  MatterTaskListResponse,
  MatterTaskResponse,
  type MatterTask,
} from "@t3tools/contracts/matterTasks";
import * as Schema from "effect/Schema";

class MatterTasksApiError extends Schema.TaggedError<MatterTasksApiError>()("MatterTasksApiError", {
  status: Schema.Number,
  code: Schema.NullOr(Schema.String),
  message: Schema.String,
}) {
  /**
   * A server without Matter Tasks (upstream T3 Code, or a Matter build from before them). Such a
   * server answers unknown GETs with its web app's HTML, so an OK reply that is not JSON counts.
   */
  get routeMissing() {
    return this.status === 404 || this.status === 405 || this.code === NOT_JSON;
  }
}

const NOT_JSON = "not_json";

export const tasksApiError = (status: number, code: string | null) =>
  new MatterTasksApiError({
    status,
    code,
    message: code ?? `Tasks request failed (${status}).`,
  });

export const notJsonTasksReply = (status: number) => tasksApiError(status, NOT_JSON);

export const isMatterTasksApiError = Schema.is(MatterTasksApiError);

/** The server is not connected right now, or did not answer. */
export class MatterTasksUnreachable extends Schema.TaggedError<MatterTasksUnreachable>()(
  "MatterTasksUnreachable",
  { cause: Schema.optional(Schema.Defect()) },
) {}

export const isMatterTasksUnreachable = Schema.is(MatterTasksUnreachable);

const decodeList = Schema.decodeUnknownSync(MatterTaskListResponse);
const decodeTask = Schema.decodeUnknownSync(MatterTaskResponse);

/** The tasks in a list reply; a body that does not match the contract throws. */
export function decodeTaskList(body: unknown): ReadonlyArray<MatterTask> {
  return decodeList(body).tasks;
}

export function decodeTaskReply(body: unknown): MatterTask {
  return decodeTask(body).task;
}

/** The server's `{ error }` code, when its failure body carries one. */
export function taskErrorCode(body: unknown): string | null {
  if (typeof body !== "object" || body === null || !("error" in body)) return null;
  const error = (body as { readonly error: unknown }).error;
  return typeof error === "string" ? error : null;
}
