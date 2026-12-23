import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  matterBotMainThreadId,
  NodeId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  type OrchestrationV2ThreadProjection,
  type ServerProvider,
  type ServerSettings as ServerSettingsType,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import {
  setMatterDelegationQueueHooks,
  type MatterDelegationDispatched,
} from "../matter/delegation/matterDelegationQueueHooks.ts";

import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as McpToolAccess from "./McpToolAccess.ts";
import { liveThreadShell } from "./McpToolAccess.testkit.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";
import * as ThreadHandlers from "./toolkits/thread/handlers.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import * as ThreadSearch from "../orchestration-v2/ThreadSearch.ts";

const parentThreadId = ThreadId.make("thread:matter-delegation-parent");
const projectId = ProjectId.make("project:matter-delegation");
const claudeMain = ProviderInstanceId.make("claudeAgent");
const claudeAlt = ProviderInstanceId.make("claude-alt");
const claudeDriver = ProviderDriverKind.make("claudeAgent");

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:matter-delegation"),
  requestNamespace: "provider-session:matter-delegation",
  thread: {
    threadId: parentThreadId,
    providerSessionId: "provider-session:matter-delegation",
    providerInstanceId: claudeMain,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const provider = (
  instanceId: ProviderInstanceId,
  usedPercent: number,
  resetsInHours?: number,
): ServerProvider => ({
  instanceId,
  driver: claudeDriver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-01T00:00:00.000Z",
  models: [{ slug: "claude-opus-5-5", name: "Opus", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "2026-11-01T00:00:00.000Z",
    windows: [
      {
        id: "weekly",
        kind: "weekly",
        label: "Weekly",
        usedPercent,
        // The test clock starts at the epoch.
        ...(resetsInHours === undefined
          ? {}
          : { resetsAt: DateTime.formatIso(DateTime.makeUnsafe(resetsInHours * 3_600_000)) }),
      },
    ],
  },
});

const parentProjection = {
  thread: {
    id: parentThreadId,
    projectId,
    title: "Lead",
    createdBy: "user",
    creationSource: "web",
    modelSelection: { instanceId: claudeMain, model: "claude-opus-5-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
  },
  runs: [
    {
      id: RunId.make("run:matter-delegation-parent"),
      ordinal: 1,
      status: "running",
      rootNodeId: NodeId.make("node:matter-delegation-root"),
      providerInstanceId: claudeMain,
      modelSelection: { instanceId: claudeMain, model: "claude-opus-5-5" },
    },
  ],
  contextTransfers: [],
  subagents: [],
} as unknown as OrchestrationV2ThreadProjection;

const unpacedProviders = [provider(claudeMain, 30), provider(claudeAlt, 80)];

const serviceLayer = (
  settings: Partial<ServerSettingsType>,
  providers: ReadonlyArray<ServerProvider> = unpacedProviders,
  threads: Partial<ThreadManagementService.ThreadManagementService["Service"]> = {},
) =>
  OrchestratorMcpService.layer.pipe(
    Layer.provide(
      Layer.mock(ThreadLaunchService.ThreadLaunchService)({
        isNonGitProject: () => Effect.succeed(false),
      }),
    ),
    Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          hasReceipt: () => Effect.succeed(false),
          getThreadRecords: () => Effect.succeed(parentProjection),
          ...threads,
        }),
        ServerSettings.layerTest({
          providerInstances: { [claudeAlt]: { driver: claudeDriver, enabled: true } },
          ...settings,
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
          refreshInstance: () => Effect.succeed(providers),
        }),
        Layer.succeed(
          ProviderAdapterRegistry.ProviderAdapterRegistryV2,
          ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
            list: () => Effect.succeed([claudeMain, claudeAlt]),
            get: (instanceId) =>
              Effect.succeed({
                instanceId,
              } as unknown as ProviderAdapter.ProviderAdapter["Service"]),
          }),
        ),
        Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)({}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
      ),
    ),
  );

const capabilitiesWith = (
  settings: Partial<ServerSettingsType>,
  providers?: ReadonlyArray<ServerProvider>,
) =>
  Effect.gen(function* () {
    const service = yield* OrchestratorMcpService.OrchestratorMcpService;
    const result = yield* service.capabilities(scope);
    return new Map(result.providers.map((entry) => [entry.providerInstanceId, entry]));
  }).pipe(Effect.provide(serviceLayer(settings, providers)));

// Main has more usage left but resets much later, so alt can spend faster.
const pacedProviders = [provider(claudeMain, 30, 140), provider(claudeAlt, 50, 20)];

describe("OrchestratorMcpService Matter delegation", () => {
  it.effect("shows usage left while multi-provider delegation is on, even with usage hidden", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith({ agentUsageLimitsVisible: false });
      assert.deepEqual(byId.get(claudeAlt)?.usage?.windows, [{ label: "Weekly", leftPercent: 20 }]);
      assert.deepEqual(byId.get(claudeMain)?.usage?.windows, [
        { label: "Weekly", leftPercent: 70 },
      ]);
    }),
  );

  it.effect("hides usage when delegation and agent usage limits are both off", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith({
        agentUsageLimitsVisible: false,
        mattrMultiProviderDelegation: false,
      });
      assert.isUndefined(byId.get(claudeMain)?.usage);
    }),
  );

  it.effect("marks an excluded instance and says why it cannot run children", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith({ mattrDelegationExcludedInstanceIds: [claudeAlt] });
      const excluded = byId.get(claudeAlt);
      assert.isTrue(excluded?.excludedFromDelegation);
      assert.isFalse(excluded?.canRunChildTask);
      assert.isTrue(excluded?.constraints.some((line) => line.includes("instance_excluded")));
      assert.isUndefined(byId.get(claudeMain)?.excludedFromDelegation);
      assert.isTrue(byId.get(claudeMain)?.canRunChildTask);
    }),
  );

  it.effect("ignores exclusions while multi-provider delegation is off", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith({
        mattrMultiProviderDelegation: false,
        mattrDelegationExcludedInstanceIds: [claudeAlt],
      });
      assert.isUndefined(byId.get(claudeAlt)?.excludedFromDelegation);
      assert.isTrue(byId.get(claudeAlt)?.canRunChildTask);
    }),
  );

  it.effect("ranks instances by usage left per hour until reset", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith({}, pacedProviders);
      assert.equal(byId.get(claudeAlt)?.delegationRank, 1);
      assert.deepEqual(byId.get(claudeAlt)?.usagePace, {
        leftPercentPerHour: 2.5,
        bindingWindow: "Weekly",
      });
      assert.equal(byId.get(claudeMain)?.delegationRank, 2);
      assert.deepEqual(byId.get(claudeMain)?.usagePace, {
        leftPercentPerHour: 0.5,
        bindingWindow: "Weekly",
      });
    }),
  );

  it.effect("never ranks an excluded instance", () =>
    Effect.gen(function* () {
      const byId = yield* capabilitiesWith(
        { mattrDelegationExcludedInstanceIds: [claudeAlt] },
        pacedProviders,
      );
      assert.equal(byId.get(claudeMain)?.delegationRank, 1);
      assert.isUndefined(byId.get(claudeAlt)?.delegationRank);
      assert.isUndefined(byId.get(claudeAlt)?.usagePace);
    }),
  );

  it.effect("leaves ranks out while pace balancing or delegation is off", () =>
    Effect.gen(function* () {
      for (const settings of [
        { mattrDelegationBalanceByPace: false },
        { mattrMultiProviderDelegation: false },
      ]) {
        const byId = yield* capabilitiesWith(settings, pacedProviders);
        assert.isUndefined(byId.get(claudeMain)?.delegationRank);
        assert.isUndefined(byId.get(claudeAlt)?.usagePace);
      }
    }),
  );

  it.effect("refuses delegate_task to an excluded instance with instance_excluded", () =>
    Effect.gen(function* () {
      const service = yield* OrchestratorMcpService.OrchestratorMcpService;
      const failure = yield* service
        .delegateTask(scope, {
          task: "Summarize the diff.",
          target: { providerInstanceId: claudeAlt },
          mode: "async",
          clientRequestId: "matter-delegation-excluded-1",
        })
        .pipe(Effect.flip);
      assert.equal(failure.code, "instance_excluded");
      assert.include(failure.message, "claude-alt");
      assert.include(failure.message, "Settings → Threads");
    }).pipe(Effect.provide(serviceLayer({ mattrDelegationExcludedInstanceIds: [claudeAlt] }))),
  );

  it.effect("ranks an account whose delegation slots are full after one with a free slot", () =>
    Effect.gen(function* () {
      setMatterDelegationQueueHooks({
        admit: () => Effect.succeed(false),
        abandon: () => Effect.void,
        dispatched: () => Effect.void,
        isQueued: () => false,
        atCapacity: () => new Set([claudeAlt]),
      });
      const byId = yield* capabilitiesWith({}, pacedProviders).pipe(
        Effect.ensuring(Effect.sync(() => setMatterDelegationQueueHooks(null))),
      );
      assert.isTrue(byId.get(claudeAlt)?.delegationAtCapacity);
      assert.isUndefined(byId.get(claudeMain)?.delegationAtCapacity);
      // Alt spends faster but has no free slot, so main goes first.
      assert.equal(byId.get(claudeMain)?.delegationRank, 1);
      assert.equal(byId.get(claudeAlt)?.delegationRank, 2);
    }),
  );

  it.effect("holds a child past its account's cap and reports it queued", () =>
    Effect.gen(function* () {
      const childThreadId = ThreadId.make("thread:matter-queued-child");
      const childRunId = RunId.make("run:matter-queued-child");
      const taskId = NodeId.make("node:matter-queued-task");
      const commands = yield* Ref.make<ReadonlyArray<Record<string, unknown>>>([]);
      const dispatchedTo = yield* Ref.make<ReadonlyArray<MatterDelegationDispatched>>([]);
      const task = {
        id: taskId,
        threadId: parentThreadId,
        runId: parentProjection.runs[0]!.id,
        parentNodeId: NodeId.make("node:matter-delegation-root"),
        origin: "app_owned",
        createdBy: "agent",
        driver: claudeDriver,
        providerInstanceId: claudeMain,
        providerThreadId: null,
        childThreadId,
        nativeTaskRef: null,
        prompt: "Review the change.",
        title: null,
        model: "claude-opus-5-5",
        status: "running",
        result: null,
        startedAt: null,
        completedAt: null,
      };
      let waitingForAccount = false;
      const childProjection = {
        thread: { id: childThreadId, title: "Child" },
        runs: [
          {
            id: childRunId,
            ordinal: 1,
            status: "preparing",
            get waitingForAccount() {
              return waitingForAccount;
            },
            modelSelection: { instanceId: claudeMain, model: "claude-opus-5-5" },
          },
        ],
        contextTransfers: [],
        messages: [],
        subagents: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
        turnItems: [],
      } as unknown as OrchestrationV2ThreadProjection;
      setMatterDelegationQueueHooks({
        admit: () => Effect.succeed(true),
        abandon: () => Effect.void,
        dispatched: (input) => Ref.update(dispatchedTo, (all) => [...all, input]),
        isQueued: (runId) => runId === childRunId,
        atCapacity: () => new Set(),
      });
      yield* Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const capabilities = yield* service.capabilities(scope);
        assert.equal(capabilities.maxConcurrentDelegatesPerAccount, 2);
        const result = yield* service.delegateTask(scope, {
          task: "Review the change.",
          target: { providerInstanceId: claudeMain },
          mode: "async",
          clientRequestId: "matter-delegation-queued-1",
        });
        assert.equal(result.status, "queued");
        assert.isTrue(result.waitingForAccount);
        assert.equal(result.taskId, taskId);
        assert.equal((yield* Ref.get(commands))[0]?.holdStart, true);
        assert.deepEqual(yield* Ref.get(dispatchedTo), [
          {
            commandId: (yield* Ref.get(commands))[0]?.commandId,
            parentThreadId,
            held: true,
            instanceId: claudeMain,
            childThreadId,
            runId: childRunId,
            prepare: false,
          },
        ] as never);
        assert.equal((yield* service.taskStatus(scope, taskId)).status, "queued");
        setMatterDelegationQueueHooks(null);
        waitingForAccount = true;
        const held = yield* service.taskStatus(scope, taskId);
        assert.equal(held.status, "queued");
        assert.isTrue(held.waitingForAccount);
        waitingForAccount = false;
        const preparing = yield* service.taskStatus(scope, taskId);
        assert.equal(preparing.status, "starting");
        assert.isUndefined(preparing.waitingForAccount);
      }).pipe(
        Effect.provide(
          serviceLayer({ mattrDelegationMaxPerAccount: 2 }, unpacedProviders, {
            getThreadRecords: (threadId) =>
              Ref.get(commands).pipe(
                Effect.map((sent) =>
                  threadId === childThreadId
                    ? childProjection
                    : ({
                        ...parentProjection,
                        subagents: sent.length > 0 ? [task] : [],
                      } as unknown as OrchestrationV2ThreadProjection),
                ),
              ),
            isProviderInstanceEnabledForProject: () => Effect.succeed(true),
            assertProviderInstanceEnabled: () => Effect.void,
            dispatch: (command) =>
              Ref.update(commands, (sent) => [...sent, command as Record<string, unknown>]).pipe(
                Effect.as({
                  sequence: 1,
                  storedEvents: [
                    {
                      sequence: 1,
                      commandId: null,
                      event: { type: "subagent.updated", payload: task },
                    },
                    {
                      sequence: 2,
                      commandId: null,
                      event: {
                        type: "run.created",
                        threadId: childThreadId,
                        payload: { id: childRunId },
                      },
                    },
                  ],
                } as never),
              ),
          }),
        ),
        Effect.ensuring(Effect.sync(() => setMatterDelegationQueueHooks(null))),
      );
    }),
  );

  it.effect(
    "refuses general scheduled-task mutations for bot main threads and threads rooted at a bot",
    () =>
      Effect.gen(function* () {
        const botMainId = matterBotMainThreadId("11111111-1111-4111-8111-111111111111");
        const subagentId = ThreadId.make("thread:delegated-task:bot-child");
        const taskId = ScheduledTaskId.make("task-1");
        const mutations: string[] = [];
        const schedule = { type: "interval" as const, everyMs: 3_600_000 };
        const scopeFor = (threadId: ThreadId): McpInvocationScope => ({
          ...scope,
          thread: { ...scope.thread!, threadId },
        });
        const projectionFor = (threadId: ThreadId, rootThreadId: ThreadId) =>
          ({
            ...parentProjection,
            thread: {
              ...parentProjection.thread,
              id: threadId,
              lineage: { rootThreadId, parentThreadId: null, relationshipToParent: null },
            },
          }) as unknown as OrchestrationV2ThreadProjection;
        const service = yield* OrchestratorMcpService.OrchestratorMcpService.pipe(
          Effect.provide(
            serviceLayer(
              {},
              unpacedProviders,
              {
                getThreadRecords: (threadId) =>
                  Effect.succeed(
                    threadId === botMainId
                      ? projectionFor(botMainId, botMainId)
                      : projectionFor(subagentId, botMainId),
                  ),
              },
            ),
          ),
        );
        for (const threadId of [botMainId, subagentId]) {
          const caller = scopeFor(threadId);
          for (const op of [
            service.scheduleTask(caller, { prompt: "Check inbox", schedule }),
            service.updateScheduledTask(caller, { scheduledTaskId: taskId, enabled: false }),
            service.deleteScheduledTask(caller, { scheduledTaskId: taskId }),
          ]) {
            const failure = yield* op.pipe(Effect.flip);
            assert.equal(failure.code, "capability_denied");
            assert.include(failure.message, "matter_bot_routine_create");
          }
        }
        const runNowLayer = McpToolAccess.HandlersLayer.layer(ThreadHandlers.layer).pipe(
          Layer.provideMerge(
            Layer.mergeAll(
              Layer.mock(ThreadManagementService.ThreadManagementService)({
                getThreadShell: (id) =>
                  Effect.succeed(
                    liveThreadShell(id, {
                      providerInstanceId: claudeMain,
                      runtimeMode: "full-access",
                      interactionMode: "default",
                      lineage: {
                        rootThreadId: id === parentThreadId ? parentThreadId : botMainId,
                        parentThreadId: null,
                        relationshipToParent: null,
                      },
                    }),
                  ),
              }),
              Layer.mock(ScheduledTaskService.ScheduledTaskService)({
                list: () => Effect.succeed({ tasks: [{ id: taskId } as never] }),
                runNow: () =>
                  Effect.sync(() => {
                    mutations.push("runNow");
                    return {
                      task: {
                        id: taskId,
                        lastRunStatus: "succeeded",
                        lastRunError: null,
                        runCount: 1,
                        nextRunAt: null,
                      } as never,
                      threadId: parentThreadId,
                    };
                  }),
              }),
              Layer.mock(ProviderRegistry.ProviderRegistry)({}),
              Layer.mock(ThreadSearch.ThreadSearch)({}),
            ),
          ),
        );
        yield* Effect.gen(function* () {
          const toolkit = yield* ThreadToolkit;
          const runNow = (threadId: ThreadId) =>
            toolkit.handle("run_scheduled_task_now", { taskId }).pipe(
              Stream.unwrap,
              Stream.runCollect,
              Effect.map((parts) => parts.at(-1)?.result),
              Effect.provideService(
                McpInvocationContext.McpInvocationContext,
                scopeFor(threadId),
              ),
            );
          for (const threadId of [botMainId, subagentId]) {
            const refused = yield* runNow(threadId);
            assert.deepInclude(refused, { code: "capability_denied" });
          }
          assert.deepEqual(mutations, []);
          const coding = yield* runNow(parentThreadId);
          assert.deepInclude(coding, { taskId });
          assert.deepEqual(mutations, ["runNow"]);
        }).pipe(Effect.provide(runNowLayer));
      }),
  );
});
