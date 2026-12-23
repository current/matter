import { assert, it } from "@effect/vitest";
import {
  CLAUDE_CLOUD_DEFAULT_SETTINGS,
  type ClaudeCloudAddonSettings,
  type ClaudeCloudStatus,
  EnvironmentId,
  NodeId,
  type OrchestratorMcpDelegateTaskResult,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ClaudeCloudService from "../../../cloud/ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../../../cloud/ClaudeCloudSessionsApi.ts";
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
const CLOUD_ID = "cse_01ABCDEFGH1234";
const OTHER_CHAT_CLOUD_ID = "cse_01OTHERCHAT0001";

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
const writes: Array<unknown> = [];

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
      Layer.mock(ClaudeCloudSessionsApi.ClaudeCloudSessionsApi)({
        interruptSession: (input) => Effect.sync(() => void writes.push({ stop: input })),
        respondToRequest: (input, options) =>
          Effect.sync(() => void writes.push({ respond: input, options })),
        setPermissionMode: (input) => Effect.sync(() => void writes.push({ mode: input })),
        openPrompt: () =>
          Effect.succeed({
            kind: "question",
            title: "Which database?",
            detail: "Postgres · SQLite",
            requestId: "req-q",
          }),
        setArchived: (input) => Effect.sync(() => void writes.push({ archive: input })),
      }),
      Layer.mock(OrchestratorMcpService.OrchestratorMcpService)({
        delegateTask: (_scope, input) =>
          Effect.sync(() => {
            launches.push({ delegated: input });
            return DELEGATED;
          }),
      }),
      Layer.mock(ClaudeCloudService.ClaudeCloudService)({
        listSessions: () =>
          Effect.succeed([
            {
              id: CLOUD_ID,
              url: `https://claude.ai/code/${CLOUD_ID}`,
              title: "Run e2e",
              promptPreview: "Run e2e",
              instanceId: ProviderInstanceId.make("claudeAgent"),
              projectId: null,
              cwd: null,
              branch: null,
              createdBy: "agent",
              sourceThreadId: threadId,
              reason: null,
              createdAt: "2026-11-25T00:00:00.000Z",
              lastMessageAt: null,
              lastReplyPreview: null,
              teleportedThreadId: null,
              teleportedWorktreePath: null,
            },
            {
              id: OTHER_CHAT_CLOUD_ID,
              url: `https://claude.ai/code/${OTHER_CHAT_CLOUD_ID}`,
              title: "Run e2e",
              promptPreview: "Run e2e",
              instanceId: ProviderInstanceId.make("claudeAgent"),
              projectId: null,
              cwd: null,
              branch: null,
              createdBy: "agent",
              sourceThreadId: ThreadId.make("thread:other-chat"),
              reason: null,
              createdAt: "2026-11-25T00:00:00.000Z",
              lastMessageAt: null,
              lastReplyPreview: null,
              teleportedThreadId: null,
              teleportedWorktreePath: null,
            },
          ]),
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
        sendFollowUp: (input) =>
          Effect.succeed({ sessionId: CLOUD_ID, reply: `echo ${input.prompt}` }),
        teleportToWorktree: () =>
          Effect.succeed({
            sessionId: CLOUD_ID,
            worktreePath: "/repo/worktrees/cloud",
            branch: "claude/run-e2e",
            threadId: ThreadId.make("import:claudeAgent:abc"),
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
        | ClaudeCloudSessionsApi.ClaudeCloudSessionsApi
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
        ["claude_cloud_send", { sessionId: CLOUD_ID, prompt: "hi" }],
        ["claude_cloud_teleport", { sessionId: CLOUD_ID }],
        ["claude_cloud_stop", { sessionId: CLOUD_ID }],
        ["claude_cloud_archive", { sessionId: CLOUD_ID }],
      ] as const) {
        const result = (yield* call(name, params)) as { code: string; message: string };
        assert.strictEqual(result.code, "capability_denied", name);
        assert.include(result.message, "claude-cloud add-on is disabled", name);
      }
      assert.deepStrictEqual(launches, []);
    }),
  ),
);

it.effect("refuses launch, send and teleport while the user turned delegation off", () =>
  run(statusWith(true, { agentDelegationMode: "off" }), (call, launches) =>
    Effect.gen(function* () {
      const launched = (yield* call("claude_cloud_launch", { prompt: "Run tests" })) as {
        code: string;
        message: string;
      };
      assert.strictEqual(launched.code, "capability_denied");
      assert.include(launched.message, "turned off agent delegation");
      const sent = (yield* call("claude_cloud_send", { sessionId: CLOUD_ID, prompt: "hi" })) as {
        code: string;
      };
      assert.strictEqual(sent.code, "capability_denied");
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
        assert.deepStrictEqual(
          yield* call("claude_cloud_send", { sessionId: CLOUD_ID, prompt: "ok?" }),
          {
            sessionId: CLOUD_ID,
            reply: "echo ok?",
          },
        );
        const teleported = (yield* call("claude_cloud_teleport", { sessionId: CLOUD_ID })) as {
          threadLink: string | null;
          worktreePath: string;
        };
        assert.strictEqual(teleported.worktreePath, "/repo/worktrees/cloud");
        assert.isString(teleported.threadLink);

        // Stop and archive reach only sessions Matter tracks, on the account that owns them.
        writes.length = 0;
        assert.deepStrictEqual(yield* call("claude_cloud_stop", { sessionId: CLOUD_ID }), {
          sessionId: CLOUD_ID,
          stopped: true,
        });
        assert.deepStrictEqual(
          yield* call("claude_cloud_archive", { sessionId: CLOUD_ID, unarchive: true }),
          { sessionId: CLOUD_ID, archived: false },
        );
        const untracked = (yield* call("claude_cloud_archive", {
          sessionId: "cse_01SOMEONEELSES1",
        })) as { code: string };
        assert.strictEqual(untracked.code, "invalid_request");
        assert.deepStrictEqual(writes, [
          { stop: { sessionId: CLOUD_ID, instanceId: ProviderInstanceId.make("claudeAgent") } },
          {
            archive: {
              sessionId: CLOUD_ID,
              instanceId: ProviderInstanceId.make("claudeAgent"),
              archived: false,
            },
          },
        ]);
      }),
  ),
);

it.effect(
  "answers its own chat's cloud run with narrow rules and changes its mode, never to Full access",
  () =>
    run(statusWith(true), (call) =>
      Effect.gen(function* () {
        writes.length = 0;
        const owner = ProviderInstanceId.make("claudeAgent");
        // No requestId: the prompt the session waits on now.
        assert.deepStrictEqual(
          yield* call("claude_cloud_respond", {
            sessionId: CLOUD_ID,
            answers: { "Which database?": "Postgres" },
          }),
          { sessionId: CLOUD_ID, requestId: "req-q", decision: "allow" },
        );
        yield* call("claude_cloud_respond", {
          sessionId: CLOUD_ID,
          requestId: "req-p",
          decision: "deny",
        });
        assert.deepStrictEqual(
          yield* call("claude_cloud_permission_mode", {
            sessionId: CLOUD_ID,
            permissionLevel: "auto-accept-edits",
          }),
          { sessionId: CLOUD_ID, permissionLevel: "auto-accept-edits" },
        );
        // Full access is the user's to grant: the tool has no way to ask for it.
        const fullAccess = (yield* call("claude_cloud_permission_mode", {
          sessionId: CLOUD_ID,
          permissionLevel: "full-access",
        })) as unknown;
        assert.include(JSON.stringify(fullAccess), "ToolParameterValidationError");
        // Only the chat that launched a run answers it or changes its mode.
        for (const [name, params] of [
          ["claude_cloud_respond", { sessionId: OTHER_CHAT_CLOUD_ID, decision: "allow" }],
          [
            "claude_cloud_permission_mode",
            { sessionId: OTHER_CHAT_CLOUD_ID, permissionLevel: "auto" },
          ],
          ["claude_cloud_respond", { sessionId: "cse_01SOMEONEELSES1", decision: "allow" }],
        ] as const) {
          const refused = (yield* call(name, params)) as { code: string };
          assert.strictEqual(refused.code, "invalid_request", `${name} ${params.sessionId}`);
        }
        assert.deepStrictEqual(writes, [
          {
            respond: {
              sessionId: CLOUD_ID,
              instanceId: owner,
              requestId: "req-q",
              decision: "allow",
              answers: { "Which database?": "Postgres" },
            },
            options: { narrow: true },
          },
          {
            respond: {
              sessionId: CLOUD_ID,
              instanceId: owner,
              requestId: "req-p",
              decision: "deny",
              message: "The agent in the Matter chat that launched this denied it.",
            },
            options: { narrow: true },
          },
          {
            mode: { sessionId: CLOUD_ID, instanceId: owner, permissionLevel: "auto-accept-edits" },
          },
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
