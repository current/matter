import { assert, it } from "@effect/vitest";
import { EnvironmentId, NodeId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  CLAUDE_CLOUD_DEFAULT_SETTINGS,
  type ClaudeCloudAddonSettings,
  type ClaudeCloudStatus,
} from "@t3tools/contracts/matterClaudeCloud";
import type { OrchestratorMcpDelegateTaskResult } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as OrchestratorMcpService from "../../OrchestratorMcpService.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as ClaudeCloudHandlers from "./handlers.ts";
import { ClaudeCloudToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:claude-cloud");
const threadId = ThreadId.make("thread:claude-cloud");
const WORKTREE = "/repo/worktrees/feature";

const statusWith = (
  enabled: boolean,
  settings: Partial<ClaudeCloudAddonSettings> = {},
): ClaudeCloudStatus => ({
  enabled,
  settings: { ...CLAUDE_CLOUD_DEFAULT_SETTINGS, ...settings },
  advice: { level: "prefer_cloud", reasons: ["On battery power"] },
  instances: [],
  accounts: [],
  sessions: [],
});

const DELEGATED: OrchestratorMcpDelegateTaskResult = {
  taskId: NodeId.make("node:cloud-child"),
  childThreadId: ThreadId.make("thread:cloud-child"),
  childRunId: null,
  childNodeId: NodeId.make("node:cloud-child"),
  status: "starting",
  workState: "working",
  hasPendingChildRuns: true,
  latestTerminalRunId: null,
  latestTerminalStatus: null,
  latestTerminalSummary: null,
  latestTerminalResultContextTransferId: null,
  providerInstanceId: ProviderInstanceId.make("claudeCloud"),
  model: null,
  summary: null,
  resultContextTransferId: null,
  hasPendingQuestion: false,
  pendingApproval: null,
  waitTimedOut: false,
};

type Launch =
  | { readonly prepared: ClaudeCloudService.ClaudeCloudAgentLaunch }
  | {
      readonly delegated: Parameters<
        OrchestratorMcpService.OrchestratorMcpService["Service"]["delegateTask"]
      >[1];
    };

const statusRequests: Array<unknown> = [];

const run = (
  status: ClaudeCloudStatus,
  body: (
    call: (name: string, params: Record<string, unknown>) => Effect.Effect<unknown>,
    launches: Array<Launch>,
  ) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const launches: Array<Launch> = [];
    const layerDependencies = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId,
        requestNamespace: "provider:claude-cloud",
        thread: {
          threadId,
          providerSessionId: "provider:claude-cloud",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: (id) => Effect.succeed({ ...liveThreadShell(id), worktreePath: WORKTREE }),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        delegateTask: (_scope, input) =>
          Effect.sync(() => {
            launches.push({ delegated: input });
            return DELEGATED;
          }),
      }),
      Layer.mock(ClaudeCloudService.ClaudeCloudService)({
        getStatus: (options) =>
          Effect.sync(() => {
            statusRequests.push(options);
            return status;
          }),
        prepareAgentLaunch: (input) =>
          Effect.sync(() => {
            launches.push({ prepared: input });
            return {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              runtimeMode: "auto" as const,
            };
          }),
      }),
    );
    yield* Effect.gen(function* () {
      const toolkit = yield* ClaudeCloudToolkit;
      const services = yield* Effect.context<
        | McpInvocationContext.McpInvocationContext
        | ThreadManagement.ThreadManagementService
        | ClaudeCloudService.ClaudeCloudService
        | OrchestratorMcpService.OrchestratorMcpService
      >();
      const call = (name: string, params: Record<string, unknown>) =>
        toolkit.handle(name as "claude_cloud_status", params as never).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts): unknown => parts.at(-1)?.result),
          Effect.provide(services),
          Effect.orDie,
        );
      yield* body(call, launches);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(ClaudeCloudHandlers.layer).pipe(
          Layer.provideMerge(layerDependencies),
        ),
      ),
    );
  });

it.effect("refuses every tool with a clear message while the add-on is off", () =>
  run(statusWith(false), (call, launches) =>
    Effect.gen(function* () {
      for (const [name, params] of [
        ["claude_cloud_status", {}],
        ["claude_cloud_launch", { prompt: "Run tests" }],
      ] as const) {
        const result = (yield* call(name, params)) as { code: string; message: string };
        assert.strictEqual(result.code, "capability_denied", name);
        assert.include(result.message, "claude-cloud add-on is disabled", name);
      }
      assert.deepStrictEqual(launches, []);
    }),
  ),
);

it.effect("refuses a launch while the user turned delegation off", () =>
  run(statusWith(true, { agentDelegationMode: "off" }), (call, launches) =>
    Effect.gen(function* () {
      const launched = (yield* call("claude_cloud_launch", { prompt: "Run tests" })) as {
        code: string;
        message: string;
      };
      assert.strictEqual(launched.code, "capability_denied");
      assert.include(launched.message, "turned off agent delegation");
      // Status still answers, so an agent can tell the user why.
      const status = (yield* call("claude_cloud_status", {})) as { agentDelegationMode: string };
      assert.strictEqual(status.agentDelegationMode, "off");
      assert.deepStrictEqual(launches, []);
    }),
  ),
);

it.effect("launches as the calling agent from its own worktree and project", () =>
  run(
    statusWith(true, { agentDelegationMode: "auto", delegationRules: "Only e2e suites." }),
    (call, launches) =>
      Effect.gen(function* () {
        const result = yield* call("claude_cloud_launch", {
          prompt: "Run the e2e suite",
          reason: "e2e takes 20 minutes locally",
        });
        assert.deepStrictEqual(result, DELEGATED);
        const [checked, started] = launches;
        assert.deepInclude(checked, {
          prepared: {
            cwd: WORKTREE,
            projectId: ProjectId.make("project:mcp-test"),
            instanceId: undefined,
            pushFirst: undefined,
            userApproved: undefined,
            reason: "e2e takes 20 minutes locally",
          },
        });
        // The same call as `delegate_task`, so the run is an ordinary child of the caller.
        assert.isTrue(started !== undefined && "delegated" in started);
        if (started !== undefined && "delegated" in started) {
          assert.strictEqual(started.delegated.task, "Run the e2e suite");
          assert.deepStrictEqual(started.delegated.target, {
            providerInstanceId: ProviderInstanceId.make("claudeCloud"),
          });
        }

        statusRequests.length = 0;
        const status = (yield* call("claude_cloud_status", {})) as {
          delegationRules: string;
          advice: unknown;
        };
        assert.strictEqual(status.delegationRules, "Only e2e suites.");
        assert.deepStrictEqual(status.advice, {
          level: "prefer_cloud",
          reasons: ["On battery power"],
        });
        // Readiness is judged by the calling thread's own checkout.
        assert.deepStrictEqual(statusRequests, [
          { projectId: ProjectId.make("project:mcp-test"), cwd: WORKTREE },
        ]);
      }),
  ),
);

it.effect("hides the tools from tool lists unless agents may delegate, never from calls", () =>
  Effect.gen(function* () {
    const check = (listed: boolean) =>
      ClaudeCloudHandlers.toolListCheck({ agentToolsListed: Effect.succeed(listed) });
    assert.isFalse(yield* check(false)({ method: "tools/list" }));
    assert.isTrue(yield* check(false)({ method: "tools/call" }));
    assert.isTrue(yield* check(true)({ method: "tools/list" }));
  }),
);
