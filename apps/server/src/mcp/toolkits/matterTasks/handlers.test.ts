import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../../config.ts";
import * as MatterTasksService from "../../../matter/tasks/MatterTasksService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as MatterTasksHandlers from "./handlers.ts";
import { MatterTaskSummary, MatterTasksToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:tasks");
const threadId = ThreadId.make("thread:tasks");

type Summary = typeof MatterTaskSummary.Type;
/** Whatever the tool returned: a task, a list, or a failure. */
type Reply = {
  readonly task: Summary;
  readonly tasks: ReadonlyArray<Summary>;
  readonly code: string;
};

type Caller = Pick<McpInvocationContext.McpInvocationScope, "thread" | "client">;

const fromThread: Caller = {
  thread: {
    threadId,
    providerSessionId: "provider:tasks",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
};

const readOnlyClient: Caller = {
  thread: undefined,
  client: { sessionId: "client:tasks", label: "Outside", access: "read-only" },
};

const run = (
  caller: Caller,
  body: (
    call: (name: string, params: Record<string, unknown>) => Effect.Effect<Reply>,
    service: MatterTasksService.MatterTasksService["Service"],
  ) => Effect.Effect<void, MatterTasksService.MatterTasksError>,
) =>
  Effect.gen(function* () {
    const toolkit = yield* MatterTasksToolkit;
    const services = yield* Effect.context<
      | McpInvocationContext.McpInvocationContext
      | ThreadManagement.ThreadManagementService
      | MatterTasksService.MatterTasksService
    >();
    const call = (name: string, params: Record<string, unknown>) =>
      toolkit.handle(name as "matter_task_list", params as never).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result as Reply),
        Effect.provide(services),
        Effect.orDie,
      );
    yield* body(call, yield* MatterTasksService.MatterTasksService);
  }).pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(MatterTasksHandlers.layer).pipe(
        Layer.provideMerge(
          Layer.mergeAll(
            Layer.succeed(McpInvocationContext.McpInvocationContext, {
              environmentId,
              requestNamespace: "provider:tasks",
              capabilities: new Set(["orchestration" as const]),
              issuedAt: 0,
              ...caller,
            }),
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getThreadShell: (id) => Effect.succeed(liveThreadShell(id)),
            }),
            MatterTasksService.layer.pipe(
              Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-tasks-" })),
              Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
            ),
          ),
        ),
      ),
    ),
  );

it.effect("files a task from the calling thread into its project and links back to it", () =>
  run(fromThread, (call, service) =>
    Effect.gen(function* () {
      const { task } = yield* call("matter_task_create", {
        title: "Flaky reconnect test",
        note: "Seen twice in CI.",
        priority: "high",
      });
      assert.deepInclude(task, {
        title: "Flaky reconnect test",
        status: "todo",
        priority: "high",
        projectId: "project:mcp-test",
        threadLink: null,
      });
      assert.strictEqual(task.filedByThreadLink, `<t3-thread://v2/${environmentId}/${threadId}>`);
      const [stored] = yield* service.list;
      assert.deepStrictEqual(stored?.createdByThreadRef, { environmentId, threadId });
    }),
  ),
);

it.effect("lists open tasks unless asked for done ones, and updates by id", () =>
  run(fromThread, (call) =>
    Effect.gen(function* () {
      const { task } = yield* call("matter_task_create", { title: "Ship it" });
      yield* call("matter_task_create", { title: "Later" });
      const updated = yield* call("matter_task_update", {
        id: task.id,
        status: "done",
        dueDate: "2026-12-24",
      });
      assert.deepInclude(updated.task, { status: "done", dueDate: "2026-12-24" });
      const titles = (result: Reply) => result.tasks.map((entry) => entry.title);
      assert.deepStrictEqual(titles(yield* call("matter_task_list", {})), ["Later"]);
      assert.deepStrictEqual(titles(yield* call("matter_task_list", { includeDone: true })), [
        "Later",
        "Ship it",
      ]);
      assert.deepStrictEqual(titles(yield* call("matter_task_list", { status: "done" })), [
        "Ship it",
      ]);
      const missing = yield* call("matter_task_update", { id: "nope", status: "done" });
      assert.strictEqual(missing.code, "invalid_request");
    }),
  ),
);

it.effect("lets a read-only client list but not write", () =>
  run(readOnlyClient, (call) =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* call("matter_task_list", {})).tasks, []);
      const refused = yield* call("matter_task_create", { title: "Nope" });
      assert.strictEqual(refused.code, "capability_denied");
    }),
  ),
);
