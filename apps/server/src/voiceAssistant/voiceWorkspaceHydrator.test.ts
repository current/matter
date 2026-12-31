import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import type { VoiceWorkspaceContext } from "../../../../matter/voice-assistant/types.ts";
import { voiceWorkspacePrompt } from "../matter/voiceRuntime/voiceWorkspaceDigest.ts";
import type { ActiveThreadListEntry } from "../orchestration-v2/ProjectionStore.ts";
import {
  hydrateVoiceWorkspaceContext,
  voiceChatContext,
  type VoiceHydratorProjectService,
  type VoiceHydratorThreadManagement,
} from "./voiceWorkspaceHydrator.ts";

const LOCAL_ENV = EnvironmentId.make("env-local");
const REMOTE_ENV = EnvironmentId.make("env-remote-vps");
const BASE_NOW_MS = 1_760_000_000_000;

function makeProject(overrides: {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot?: string;
  readonly archived?: boolean;
}): Project {
  const now = DateTime.nowUnsafe();
  return {
    id: ProjectId.make(overrides.id),
    title: overrides.title,
    workspaceRoot: overrides.workspaceRoot ?? `/tmp/${overrides.id}`,
    repositoryIdentity: null,
    faviconPath: null,
    defaultModelSelection: null,
    defaultThreadEnvMode: null,
    autoPull: false,
    projectIcon: null,
    scripts: [],
    trackedFolders: [],
    pinnedAt: null,
    archivedAt: overrides.archived ? now : null,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  } as unknown as Project;
}

function makeShell(overrides: {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly status?: OrchestrationV2ThreadShell["status"];
  readonly updatedAtMs?: number;
  readonly parentThreadId?: string | null;
  readonly relationshipToParent?: "subagent" | "fork" | null;
  readonly rootThreadId?: string;
  readonly pendingRuntimeRequest?: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
  readonly latestVisibleMessage?: OrchestrationV2ThreadShell["latestVisibleMessage"];
  readonly providerInstanceId?: string;
  readonly model?: string;
  readonly branch?: string | null;
  readonly latestRunId?: string | null;
  readonly activeRunId?: string | null;
  readonly activityRunStatus?: OrchestrationV2ThreadShell["activityRunStatus"];
  readonly latestRunStartedAtMs?: number | null;
  readonly latestUserMessageAtMs?: number | null;
  readonly pendingBackgroundTasks?: OrchestrationV2ThreadShell["pendingBackgroundTasks"];
  readonly runningSubagentCount?: number;
}): OrchestrationV2ThreadShell {
  const updatedAt = DateTime.makeUnsafe(overrides.updatedAtMs ?? BASE_NOW_MS);
  const id = ThreadId.make(overrides.id);
  const parentId = overrides.parentThreadId ? ThreadId.make(overrides.parentThreadId) : null;
  const rootId = overrides.rootThreadId ? ThreadId.make(overrides.rootThreadId) : (parentId ?? id);
  const providerInstanceId = ProviderInstanceId.make(overrides.providerInstanceId ?? "claudeAgent");
  return {
    id,
    projectId: ProjectId.make(overrides.projectId),
    title: overrides.title,
    providerInstanceId,
    modelSelection: {
      instanceId: providerInstanceId,
      model: overrides.model ?? "claude-sonnet-4-6",
    },
    runtimeMode: "approval-required",
    interactionMode: "default",
    branch: overrides.branch === undefined ? "main" : overrides.branch,
    worktreePath: null,
    lineage: {
      parentThreadId: parentId,
      relationshipToParent: overrides.relationshipToParent ?? null,
      rootThreadId: rootId,
    },
    forkedFrom: null,
    activeProviderThreadId: null,
    latestRunId: overrides.latestRunId ? RunId.make(overrides.latestRunId) : null,
    activeRunId: overrides.activeRunId ? RunId.make(overrides.activeRunId) : null,
    ...(overrides.activityRunStatus !== undefined
      ? { activityRunStatus: overrides.activityRunStatus }
      : {}),
    ...(overrides.latestRunStartedAtMs !== undefined
      ? {
          latestRunStartedAt:
            overrides.latestRunStartedAtMs === null
              ? null
              : DateTime.makeUnsafe(overrides.latestRunStartedAtMs),
        }
      : {}),
    status: overrides.status ?? "idle",
    pendingRuntimeRequest: overrides.pendingRuntimeRequest ?? null,
    latestVisibleMessage: overrides.latestVisibleMessage ?? null,
    latestUserMessageAt:
      overrides.latestUserMessageAtMs != null
        ? DateTime.makeUnsafe(overrides.latestUserMessageAtMs)
        : null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: overrides.pendingBackgroundTasks ?? [],
    ...(overrides.runningSubagentCount !== undefined
      ? { runningSubagentCount: overrides.runningSubagentCount }
      : {}),
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: updatedAt,
    updatedAt,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    deletedAt: null,
    createdBy: "user",
    creationSource: "ui",
  } as unknown as OrchestrationV2ThreadShell;
}

function toListEntry(shell: OrchestrationV2ThreadShell): ActiveThreadListEntry {
  return {
    id: shell.id,
    projectId: shell.projectId,
    title: shell.title,
    lineage: shell.lineage,
    delegatedFrom: undefined,
    settledOverride: shell.settledOverride,
    settledAt: shell.settledAt,
    snoozedUntil: undefined,
    updatedAt: shell.updatedAt,
  };
}

function emptyContext(overrides: Partial<VoiceWorkspaceContext> = {}): VoiceWorkspaceContext {
  return {
    activeEnvironmentId: LOCAL_ENV,
    activeThreadId: null,
    activeRoute: "/",
    mainWindowFocused: true,
    composerFocused: false,
    projects: [],
    threads: [],
    pendingApprovals: [],
    pendingQuestions: [],
    ...overrides,
  };
}

describe("voiceWorkspaceHydrator", () => {
  it.effect("reads an idle topic and its bot name without reading Main messages", () =>
    Effect.gen(function* () {
      const main = makeShell({ id: "matter-bot-1", projectId: "p", title: "Orchid" });
      const topic = makeShell({
        id: "matter-topic-2",
        rootThreadId: main.id,
        projectId: "p",
        title: "Release plan",
        status: "completed",
      });
      const reads: string[] = [];
      const context = yield* voiceChatContext({
        environmentId: LOCAL_ENV,
        threadId: topic.id,
        projectService: {
          getById: () => Effect.succeedSome(makeProject({ id: "p", title: "Website" })),
        },
        threadManagement: {
          getShellSnapshot: (opts) =>
            Effect.succeed({
              schemaVersion: 1,
              snapshotSequence: 1,
              threads: [main, topic].filter((t) => opts?.threadIds?.includes(t.id)),
              archivedThreads: [],
            }),
          getThreadRecords: (id) => {
            reads.push(id);
            return Effect.succeed({
              messages: [
                { role: "user", text: "Check tests" },
                { role: "assistant", text: "Ready" },
              ],
            } as never);
          },
        },
      });
      assert.deepStrictEqual(reads, [topic.id]);
      assert.deepStrictEqual(
        context.projects.map((project) => project.id),
        ["p"],
      );
      assert.strictEqual(context.threads.length, 1);
      assert.strictEqual(context.threads[0]?.botName, "Orchid");
      assert.strictEqual(context.threads[0]?.projectTitle, "Website");
      assert.strictEqual(context.threads[0]?.branch, "main");
      assert.strictEqual(context.threads[0]?.activeChildCount, 0);
      assert.strictEqual(context.threads[0]?.latestAssistantMessage, "Ready");
    }),
  );

  it.effect(
    "connects scoped branch and deduplicated running child count without exposing other thread titles or content",
    () =>
      Effect.gen(function* () {
        const main = makeShell({ id: "matter-bot-1", projectId: "p", title: "Orchid" });
        const topic = makeShell({
          id: "matter-topic-2",
          rootThreadId: main.id,
          projectId: "p",
          title: "Release plan",
          branch: "feat/ios-voice",
          status: "completed",
          runningSubagentCount: 1,
          pendingBackgroundTasks: [
            { kind: "subagent", taskId: "native-1" },
            { kind: "command", taskId: "cmd-1" },
          ],
        });
        const directLiveChild = makeShell({
          id: "child-live",
          projectId: "p",
          title: "Secret Subagent Title",
          parentThreadId: topic.id,
          rootThreadId: main.id,
          relationshipToParent: "subagent",
          status: "running",
        });
        const directDoneChild = makeShell({
          id: "child-done",
          projectId: "p",
          title: "Finished Subagent",
          parentThreadId: topic.id,
          rootThreadId: main.id,
          relationshipToParent: "subagent",
          status: "completed",
        });
        const siblingTopic = makeShell({
          id: "matter-topic-other",
          rootThreadId: main.id,
          projectId: "p",
          title: "Private Sibling Topic",
          status: "running",
        });
        const otherTopicChild = makeShell({
          id: "child-other-topic",
          projectId: "p",
          title: "Other Topic Subagent",
          parentThreadId: siblingTopic.id,
          rootThreadId: main.id,
          relationshipToParent: "subagent",
          status: "running",
        });

        const shells = [
          main,
          topic,
          directLiveChild,
          directDoneChild,
          siblingTopic,
          otherTopicChild,
        ];
        const recordReads: Array<{
          readonly id: string;
          readonly fields: ReadonlyArray<string>;
        }> = [];
        const snapshotRequests: Array<ReadonlyArray<string>> = [];

        const context = yield* voiceChatContext({
          environmentId: LOCAL_ENV,
          threadId: topic.id,
          projectService: {
            getById: () => Effect.succeedSome(makeProject({ id: "p", title: "Website" })),
          },
          threadManagement: {
            listActiveShellIndex: () =>
              Effect.succeed(
                shells.map((s) => ({
                  id: s.id,
                  projectId: s.projectId,
                  lineage: s.lineage,
                  settledOverride: null,
                  settledAt: null,
                  pinnedAt: null,
                  pinOrderKey: null,
                  snoozedUntil: null,
                  mayBeLive: s.status === "running",
                  hasRemoteTasks: false,
                })),
              ),
            getShellSnapshot: (opts) => {
              snapshotRequests.push(opts?.threadIds ?? []);
              return Effect.succeed({
                schemaVersion: 1,
                snapshotSequence: 1,
                threads: shells.filter((s) => opts?.threadIds?.includes(s.id)),
                archivedThreads: [],
              });
            },
            getThreadRecords: (id, fields) => {
              recordReads.push({ id, fields: [...fields] });
              const subagents: ReadonlyArray<
                Pick<OrchestrationV2Subagent, "id" | "threadId" | "status" | "childThreadId">
              > = [
                {
                  id: NodeId.make("sub-direct"),
                  threadId: topic.id,
                  status: "running",
                  childThreadId: directLiveChild.id,
                },
                {
                  id: NodeId.make("native-1"),
                  threadId: topic.id,
                  status: "running",
                  childThreadId: null,
                },
                {
                  id: NodeId.make("sub-done"),
                  threadId: topic.id,
                  status: "completed",
                  childThreadId: directDoneChild.id,
                },
              ];
              return Effect.succeed({
                messages: [
                  { role: "user", text: "Audit release" },
                  { role: "assistant", text: "Started two checks." },
                ],
                runs: [],
                subagents,
              } as never);
            },
          },
        });

        assert.deepStrictEqual(recordReads, [
          { id: topic.id, fields: ["messages", "runs", "subagents"] },
        ]);
        assert.isFalse(
          snapshotRequests.some(
            (ids) => ids.includes(siblingTopic.id) || ids.includes(otherTopicChild.id),
          ),
        );
        assert.strictEqual(context.threads.length, 1);
        assert.strictEqual(context.threads[0]?.branch, "feat/ios-voice");
        assert.strictEqual(context.threads[0]?.activeChildCount, 2);
        assert.isUndefined(context.threads[0]?.childTitles);
        assert.strictEqual(context.threads[0]?.status, "running");

        const prompt = voiceWorkspacePrompt(context);
        for (const expected of [
          '"bot":"Orchid"',
          '"project":"Website"',
          '"branch":"feat/ios-voice"',
          '"status":"working"',
          '"generating":true',
          '"activeSubagents":2',
        ]) {
          assert.include(prompt, expected);
        }
        for (const forbidden of [
          "Secret Subagent Title",
          "subagentTitles",
          "Private Sibling Topic",
          "Other Topic Subagent",
        ]) {
          assert.notInclude(prompt, forbidden);
        }
      }),
  );

  it.effect(
    "tracks accurate in-flight run status and never presents an old reply as the new answer",
    () =>
      Effect.gen(function* () {
        const readContext = (input: {
          readonly shell: OrchestrationV2ThreadShell;
          readonly messages?: ReadonlyArray<Record<string, unknown>>;
          readonly runs?: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "status">>;
        }) =>
          voiceChatContext({
            environmentId: LOCAL_ENV,
            threadId: input.shell.id,
            projectService: {
              getById: () => Effect.succeedSome(makeProject({ id: "p", title: "Website" })),
            },
            threadManagement: {
              getShellSnapshot: (opts) =>
                Effect.succeed({
                  schemaVersion: 1,
                  snapshotSequence: 1,
                  threads: opts?.threadIds?.includes(input.shell.id) ? [input.shell] : [],
                  archivedThreads: [],
                }),
              ...(input.messages !== undefined || input.runs !== undefined
                ? {
                    getThreadRecords: () =>
                      Effect.succeed({
                        messages: input.messages ?? [],
                        runs: input.runs ?? [],
                        subagents: [],
                      } as never),
                  }
                : {}),
            },
          });

        // 1. New run in flight in records.runs while shell still says completed + stale latestVisibleMessage.
        const laggedShell = makeShell({
          id: "thread-in-flight",
          projectId: "p",
          title: "Release plan",
          status: "completed",
          latestRunId: "run-1",
          latestVisibleMessage: {
            id: MessageId.make("m-old"),
            role: "assistant",
            text: "Old finished reply",
            updatedAt: DateTime.makeUnsafe(BASE_NOW_MS - 10_000),
          },
        });
        const awaitingNewReply = yield* readContext({
          shell: laggedShell,
          runs: [
            { id: RunId.make("run-1"), ordinal: 1, status: "completed" },
            { id: RunId.make("run-2"), ordinal: 2, status: "running" },
          ],
          messages: [
            { role: "user", text: "Check build", runId: RunId.make("run-1"), streaming: false },
            {
              role: "assistant",
              text: "Old finished reply",
              runId: RunId.make("run-1"),
              streaming: false,
            },
            {
              role: "user",
              text: "Now run iOS tests",
              runId: RunId.make("run-2"),
              streaming: false,
            },
          ],
        });
        assert.strictEqual(awaitingNewReply.threads[0]?.status, "running");
        assert.strictEqual(awaitingNewReply.threads[0]?.latestUserMessage, "Now run iOS tests");
        assert.isNull(awaitingNewReply.threads[0]?.latestAssistantMessage);
        const awaitingPrompt = voiceWorkspacePrompt(awaitingNewReply);
        assert.include(awaitingPrompt, '"generating":true');
        assert.include(awaitingPrompt, '"latestReply":null');
        assert.notInclude(awaitingPrompt, "Old finished reply");

        // 2. Empty streaming placeholder must keep status running and never fall back to old reply.
        const emptyStreaming = yield* readContext({
          shell: laggedShell,
          messages: [
            { role: "user", text: "Check build", streaming: false },
            { role: "assistant", text: "Old finished reply", streaming: false },
            { role: "user", text: "Now run iOS tests", streaming: false },
            { role: "assistant", text: "   ", streaming: true },
          ],
        });
        assert.strictEqual(emptyStreaming.threads[0]?.status, "running");
        assert.isNull(emptyStreaming.threads[0]?.latestAssistantMessage);

        // 3. Partial streaming text for the current turn is surfaced while keeping generating=true.
        const partialStreaming = yield* readContext({
          shell: laggedShell,
          messages: [
            { role: "user", text: "Check build", runId: RunId.make("run-1"), streaming: false },
            {
              role: "assistant",
              text: "Old finished reply",
              runId: RunId.make("run-1"),
              streaming: false,
            },
            {
              role: "user",
              text: "Now run iOS tests",
              runId: RunId.make("run-2"),
              streaming: false,
            },
            {
              role: "assistant",
              text: "Running iOS suite now...",
              runId: RunId.make("run-2"),
              streaming: true,
            },
          ],
        });
        assert.strictEqual(partialStreaming.threads[0]?.status, "running");
        assert.strictEqual(
          partialStreaming.threads[0]?.latestAssistantMessage,
          "Running iOS suite now...",
        );
        const streamingPrompt = voiceWorkspacePrompt(partialStreaming);
        assert.include(streamingPrompt, '"generating":true');
        assert.include(streamingPrompt, "Running iOS suite now...");

        // 4. Wake/continuation run in flight (no new user message) hides previous run's assistant reply.
        const continuation = yield* readContext({
          shell: makeShell({
            id: "thread-in-flight",
            projectId: "p",
            title: "Release plan",
            status: "running",
            activeRunId: "run-2",
            latestRunId: "run-2",
          }),
          messages: [
            { role: "user", text: "Deploy staging", runId: RunId.make("run-1"), streaming: false },
            {
              role: "assistant",
              text: "Old deploy summary",
              runId: RunId.make("run-1"),
              streaming: false,
            },
          ],
        });
        assert.strictEqual(continuation.threads[0]?.status, "running");
        assert.isNull(continuation.threads[0]?.latestAssistantMessage);

        // 5. Completed run in records.runs supersedes a stale running shell.
        const finished = yield* readContext({
          shell: makeShell({
            id: "thread-in-flight",
            projectId: "p",
            title: "Release plan",
            status: "running",
            activeRunId: "run-2",
            latestRunId: "run-2",
          }),
          runs: [{ id: RunId.make("run-2"), ordinal: 2, status: "completed" }],
          messages: [
            {
              role: "user",
              text: "Now run iOS tests",
              runId: RunId.make("run-2"),
              streaming: false,
            },
            {
              role: "assistant",
              text: "All 12 iOS tests passed.",
              runId: RunId.make("run-2"),
              streaming: false,
            },
          ],
        });
        assert.strictEqual(finished.threads[0]?.status, "done");
        assert.strictEqual(finished.threads[0]?.latestAssistantMessage, "All 12 iOS tests passed.");
        assert.notInclude(voiceWorkspacePrompt(finished), '"generating":true');

        // 6. Without message records, stale latestVisibleMessage older than latestUserMessageAt is suppressed.
        const fallbackStale = yield* readContext({
          shell: makeShell({
            id: "thread-in-flight",
            projectId: "p",
            title: "Release plan",
            status: "running",
            latestUserMessageAtMs: BASE_NOW_MS,
            latestVisibleMessage: {
              id: MessageId.make("m-old"),
              role: "assistant",
              text: "Old fallback reply",
              updatedAt: DateTime.makeUnsafe(BASE_NOW_MS - 5_000),
            },
          }),
        });
        assert.strictEqual(fallbackStale.threads[0]?.status, "running");
        assert.isNull(fallbackStale.threads[0]?.latestAssistantMessage);
      }),
  );

  it.effect(
    "preserves machine isolation and omits sensitive pending approval or input request payloads",
    () =>
      Effect.gen(function* () {
        const approvalShell = makeShell({
          id: "thread-approval",
          projectId: "p",
          title: "Deploy Script",
          status: "waiting",
          branch: "release/v2",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-cmd"),
            kind: "command",
            createdAt: DateTime.makeUnsafe(BASE_NOW_MS),
          },
        });
        const secretInputShell = makeShell({
          id: "thread-secret",
          projectId: "p",
          title: "Prod Secrets",
          status: "waiting",
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-secret"),
            kind: "user_input",
            userOnly: true,
            createdAt: DateTime.makeUnsafe(BASE_NOW_MS),
          },
        });

        const runWithProjection = (shell: OrchestrationV2ThreadShell) =>
          voiceChatContext({
            environmentId: LOCAL_ENV,
            threadId: shell.id,
            projectService: {
              getById: () => Effect.succeedSome(makeProject({ id: "p", title: "Website" })),
            },
            threadManagement: {
              getShellSnapshot: (opts) =>
                Effect.succeed({
                  schemaVersion: 1,
                  snapshotSequence: 1,
                  threads: opts?.threadIds?.includes(shell.id) ? [shell] : [],
                  archivedThreads: [],
                }),
              getThreadProjection: () =>
                Effect.succeed({
                  messages: [{ role: "user", text: "Prepare release" }],
                  runs: [],
                  subagents: [],
                  runtimeRequests: [
                    {
                      id: shell.pendingRuntimeRequest!.id,
                      kind: shell.pendingRuntimeRequest!.kind,
                      status: "pending",
                    },
                  ],
                  turnItems: [
                    {
                      type: "approval_request",
                      requestId: RuntimeRequestId.make("req-cmd"),
                      prompt:
                        "curl -H 'Authorization: Bearer top-secret-token' https://prod.internal",
                      reason: "Push with prod token",
                    },
                    {
                      type: "user_input_request",
                      requestId: RuntimeRequestId.make("req-secret"),
                      questions: [
                        {
                          id: "key",
                          header: "API Key",
                          question: "Paste the production API secret",
                          options: [{ label: "Use vault secret" }],
                        },
                      ],
                    },
                  ],
                } as never),
            },
          });

        const approvalCtx = yield* runWithProjection(approvalShell);
        assert.strictEqual(approvalCtx.activeEnvironmentId, LOCAL_ENV);
        assert.strictEqual(approvalCtx.threads[0]?.environmentId, LOCAL_ENV);
        assert.strictEqual(approvalCtx.threads[0]?.status, "approval");
        assert.deepStrictEqual(approvalCtx.pendingApprovals, []);
        assert.deepStrictEqual(approvalCtx.pendingQuestions, []);
        const approvalPrompt = voiceWorkspacePrompt(approvalCtx);
        assert.include(approvalPrompt, '"status":"waiting for your approval"');
        assert.include(approvalPrompt, '"branch":"release/v2"');
        for (const sensitive of [
          "top-secret-token",
          "Bearer",
          "Push with prod token",
          "pendingApprovals",
        ]) {
          assert.notInclude(approvalPrompt, sensitive);
        }

        const inputCtx = yield* runWithProjection(secretInputShell);
        assert.strictEqual(inputCtx.threads[0]?.status, "input");
        assert.deepStrictEqual(inputCtx.pendingApprovals, []);
        assert.deepStrictEqual(inputCtx.pendingQuestions, []);
        const inputPrompt = voiceWorkspacePrompt(inputCtx);
        assert.include(inputPrompt, '"status":"waiting for your answer"');
        for (const sensitive of ["production API secret", "Use vault secret", "pendingQuestions"]) {
          assert.notInclude(inputPrompt, sensitive);
        }

        // Strict machine isolation: switching activeEnvironmentId cannot read this host's chat.
        const wrongHostPrompt = voiceWorkspacePrompt({
          ...approvalCtx,
          activeEnvironmentId: REMOTE_ENV,
        });
        assert.include(wrongHostPrompt, "unavailable");
        assert.notInclude(wrongHostPrompt, "Deploy Script");
      }),
  );

  it.effect(
    "surfaces parent/main threads and child subagent hierarchy even when client sent only subagents or empty context",
    () =>
      Effect.gen(function* () {
        const now = BASE_NOW_MS;
        const project = makeProject({ id: "proj-matter", title: "Matter" });
        const archivedProject = makeProject({
          id: "proj-old",
          title: "Archived Repo",
          archived: true,
        });

        const parentShell = makeShell({
          id: "thread-main",
          projectId: "proj-matter",
          title: "Matter setup check",
          status: "running",
          updatedAtMs: now - 5_000,
          branch: "feat/voice-brain",
          latestVisibleMessage: {
            id: MessageId.make("m-parent"),
            role: "user",
            text: "Check Claude Cloud and Devin Bot setup",
            updatedAt: DateTime.makeUnsafe(now - 5_000),
          },
        });
        const childA = makeShell({
          id: "thread-child-a",
          projectId: "proj-matter",
          title: "Claude Cloud",
          status: "running",
          updatedAtMs: now - 1_000,
          parentThreadId: "thread-main",
          relationshipToParent: "subagent",
          model: "claude-opus-4-6",
        });
        const childB = makeShell({
          id: "thread-child-b",
          projectId: "proj-matter",
          title: "Devin Bot",
          status: "waiting",
          updatedAtMs: now - 2_000,
          parentThreadId: "thread-main",
          relationshipToParent: "subagent",
          providerInstanceId: "codex",
          model: "gpt-5.3-codex",
        });

        const shells = [parentShell, childA, childB];
        const shellById = new Map(shells.map((s) => [s.id, s]));

        const projectService: VoiceHydratorProjectService = {
          listPage: () =>
            Effect.succeed({ projects: [project, archivedProject], nextCursor: null }),
        };
        const threadManagement: VoiceHydratorThreadManagement = {
          listProjectThreads: () => Effect.succeed(shells.map(toListEntry)),
          listActiveShellIndex: () =>
            Effect.succeed(
              shells.map((s) => ({
                id: s.id,
                projectId: s.projectId,
                lineage: s.lineage,
                settledOverride: null,
                settledAt: null,
                pinnedAt: null,
                pinOrderKey: null,
                snoozedUntil: null,
                mayBeLive: true,
                hasRemoteTasks: false,
              })),
            ),
          getShellSnapshot: (opts) =>
            Effect.succeed({
              schemaVersion: 1,
              snapshotSequence: 1,
              threads: (opts?.threadIds ?? []).flatMap((id) => {
                const found = shellById.get(id);
                return found ? [found] : [];
              }),
              archivedThreads: [],
            }),
          getThreadRecords: () =>
            Effect.succeed({
              messages: [],
              runtimeRequests: [],
              turnItems: [],
            } as never),
        };

        // Client (e.g. iPhone) sent empty context with zero threads and zero projects.
        const hydrated = yield* hydrateVoiceWorkspaceContext({
          reqContext: emptyContext(),
          localEnvironmentId: LOCAL_ENV,
          projectService,
          threadManagement,
        });

        // Non-archived projects only
        assert.deepStrictEqual(
          hydrated.projects.map((p) => p.id),
          ["proj-matter"],
        );

        const main = hydrated.threads.find((t) => t.threadId === "thread-main");
        const subA = hydrated.threads.find((t) => t.threadId === "thread-child-a");
        const subB = hydrated.threads.find((t) => t.threadId === "thread-child-b");

        assert.isDefined(main);
        assert.strictEqual(main?.parentThreadId, null);
        assert.strictEqual(main?.relationshipToParent, null);
        assert.strictEqual(main?.activeChildCount, 2);
        assert.deepStrictEqual(main?.childTitles, ["Claude Cloud", "Devin Bot"]);
        assert.strictEqual(main?.branch, "feat/voice-brain");

        assert.isDefined(subA);
        assert.strictEqual(subA?.parentThreadId, "thread-main");
        assert.strictEqual(subA?.parentThreadTitle, "Matter setup check");
        assert.strictEqual(subA?.relationshipToParent, "subagent");
        assert.strictEqual(subA?.model, "claude-opus-4-6");

        assert.isDefined(subB);
        assert.strictEqual(subB?.parentThreadId, "thread-main");
        assert.strictEqual(subB?.parentThreadTitle, "Matter setup check");
        assert.strictEqual(subB?.relationshipToParent, "subagent");
        assert.strictEqual(subB?.providerInstanceId, "codex");
      }),
  );

  it.effect(
    "surfaces live pending user-input questions (with options & descriptions) and pending approvals even when client sent none, and merges remote entries",
    () =>
      Effect.gen(function* () {
        const now = BASE_NOW_MS;
        const project = makeProject({ id: "proj-1", title: "Matter" });

        const questionShell = makeShell({
          id: "thread-q",
          projectId: "proj-1",
          title: "Voice Mode Overhaul",
          status: "waiting",
          updatedAtMs: now - 1_000,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-q-1"),
            kind: "user_input",
            createdAt: DateTime.makeUnsafe(now - 500),
          },
        });
        const approvalShell = makeShell({
          id: "thread-a",
          projectId: "proj-1",
          title: "Deploy Script",
          status: "waiting",
          updatedAtMs: now - 2_000,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-a-1"),
            kind: "command",
            createdAt: DateTime.makeUnsafe(now - 1_000),
          },
        });
        const brokenShell = makeShell({
          id: "thread-broken",
          projectId: "proj-1",
          title: "Flaky Thread",
          status: "waiting",
          updatedAtMs: now - 3_000,
          pendingRuntimeRequest: {
            id: RuntimeRequestId.make("req-broken"),
            kind: "user_input",
            createdAt: DateTime.makeUnsafe(now - 1_500),
          },
        });

        const shells = [questionShell, approvalShell, brokenShell];
        const shellById = new Map(shells.map((s) => [s.id, s]));

        const questionRequest: OrchestrationV2RuntimeRequest = {
          id: RuntimeRequestId.make("req-q-1"),
          nodeId: NodeId.make("node-1"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: DateTime.makeUnsafe(now - 500),
          resolvedAt: null,
        };
        const questionItem: OrchestrationV2TurnItem = {
          id: TurnItemId.make("item-q-1"),
          threadId: ThreadId.make("thread-q"),
          runId: null,
          nodeId: NodeId.make("node-1"),
          providerTurnId: null,
          type: "user_input_request",
          status: "waiting",
          requestId: RuntimeRequestId.make("req-q-1"),
          questions: [
            {
              id: "tts_mode",
              header: "TTS Format",
              question: "Which audio bitrate should ElevenLabs use on 5G?",
              multiSelect: false,
              options: [
                {
                  label: "64kbps streaming (Recommended)",
                  description: "Fastest start on cellular with crisp voice quality",
                },
                {
                  label: "128kbps standard",
                  description: "Higher bitrate but slower over cell",
                },
              ],
            },
          ],
          createdAt: DateTime.makeUnsafe(now - 500),
          updatedAt: DateTime.makeUnsafe(now - 500),
        } as unknown as OrchestrationV2TurnItem;

        const approvalRequest: OrchestrationV2RuntimeRequest = {
          id: RuntimeRequestId.make("req-a-1"),
          nodeId: NodeId.make("node-2"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "command",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: DateTime.makeUnsafe(now - 1_000),
          resolvedAt: null,
        };
        const approvalItem: OrchestrationV2TurnItem = {
          id: TurnItemId.make("item-a-1"),
          threadId: ThreadId.make("thread-a"),
          runId: null,
          nodeId: NodeId.make("node-2"),
          providerTurnId: null,
          type: "approval_request",
          status: "waiting",
          requestId: RuntimeRequestId.make("req-a-1"),
          requestKind: "command",
          prompt: "pnpm run deploy:staging",
          reason: "Push build to staging cluster",
          createdAt: DateTime.makeUnsafe(now - 1_000),
          updatedAt: DateTime.makeUnsafe(now - 1_000),
        } as unknown as OrchestrationV2TurnItem;

        const qMessages: ReadonlyArray<OrchestrationV2ConversationMessage> = [
          { id: MessageId.make("m1"), role: "user", text: "Upgrade ElevenLabs TTS" } as never,
          {
            id: MessageId.make("m2"),
            role: "assistant",
            text: "Ready to switch — waiting on your bitrate choice.",
          } as never,
        ];

        const threadManagement: VoiceHydratorThreadManagement = {
          listProjectThreads: () => Effect.succeed(shells.map(toListEntry)),
          getShellSnapshot: (opts) =>
            Effect.succeed({
              schemaVersion: 1,
              snapshotSequence: 1,
              threads: (opts?.threadIds ?? []).flatMap((id) => {
                const found = shellById.get(id);
                return found ? [found] : [];
              }),
              archivedThreads: [],
            }),
          getThreadRecords: (threadId) => {
            if (threadId === "thread-q") {
              return Effect.succeed({
                runtimeRequests: [questionRequest],
                turnItems: [questionItem],
                messages: qMessages,
              } as never);
            }
            if (threadId === "thread-a") {
              return Effect.succeed({
                runtimeRequests: [approvalRequest],
                turnItems: [approvalItem],
                messages: [],
              } as never);
            }
            return Effect.fail(new Error("Simulated SQLite read failure") as never);
          },
        };

        const hydrated = yield* hydrateVoiceWorkspaceContext({
          reqContext: emptyContext({
            // Remote question should be preserved & merged; stale local question for thread-a dropped.
            pendingQuestions: [
              {
                environmentId: REMOTE_ENV,
                threadId: "remote-thread-1",
                threadTitle: "VPS Migration",
                requestId: "remote-req-9",
                questions: [
                  {
                    id: "confirm",
                    header: "Confirm",
                    question: "Restart nginx?",
                    options: ["Yes", "No"],
                  },
                ],
              },
            ],
            pendingApprovals: [
              {
                environmentId: LOCAL_ENV,
                threadId: "thread-q",
                threadTitle: "Voice Mode Overhaul",
                requestId: "stale-local-approval",
                requestKind: "command",
                title: "Stale already-answered approval",
                detail: null,
                reason: null,
              },
            ],
          }),
          localEnvironmentId: LOCAL_ENV,
          projectService: {
            listPage: () => Effect.succeed({ projects: [project], nextCursor: null }),
          },
          threadManagement,
        });

        // Local question hydrated from server + remote question preserved
        assert.strictEqual(hydrated.pendingQuestions.length, 2);
        const localQ = hydrated.pendingQuestions.find((q) => q.requestId === "req-q-1");
        assert.isDefined(localQ);
        assert.strictEqual(localQ?.threadTitle, "Voice Mode Overhaul");
        assert.strictEqual(localQ?.questions[0]?.id, "tts_mode");
        assert.deepStrictEqual(localQ?.questions[0]?.options, [
          "64kbps streaming (Recommended)",
          "128kbps standard",
        ]);
        assert.strictEqual(
          localQ?.questions[0]?.optionDetails?.[0]?.description,
          "Fastest start on cellular with crisp voice quality",
        );
        assert.isDefined(hydrated.pendingQuestions.find((q) => q.requestId === "remote-req-9"));

        // Local approval hydrated from server, stale local client approval dropped
        assert.strictEqual(hydrated.pendingApprovals.length, 1);
        assert.strictEqual(hydrated.pendingApprovals[0]?.requestId, "req-a-1");
        assert.strictEqual(hydrated.pendingApprovals[0]?.detail, "pnpm run deploy:staging");
        assert.strictEqual(hydrated.pendingApprovals[0]?.reason, "Push build to staging cluster");

        // Snippets populated on hydrated question thread
        const qThread = hydrated.threads.find((t) => t.threadId === "thread-q");
        assert.strictEqual(qThread?.status, "input");
        assert.strictEqual(qThread?.latestUserMessage, "Upgrade ElevenLabs TTS");
        assert.include(qThread?.latestAssistantMessage ?? "", "waiting on your bitrate choice");
      }),
  );

  it.effect("guarantees parent threads are never orphaned even with >40 threads", () =>
    Effect.gen(function* () {
      const now = BASE_NOW_MS;
      const project = makeProject({ id: "proj-1", title: "Matter" });

      // Old parent thread + 45 newer unrelated top-level threads + 1 live subagent of the old parent
      const oldParent = makeShell({
        id: "thread-old-parent",
        projectId: "proj-1",
        title: "Original Parent Thread",
        status: "idle",
        updatedAtMs: now - 10_000_000,
      });
      const liveChild = makeShell({
        id: "thread-live-child",
        projectId: "proj-1",
        title: "Active Subagent",
        status: "running",
        updatedAtMs: now - 100,
        parentThreadId: "thread-old-parent",
        relationshipToParent: "subagent",
      });
      const recentThreads = Array.from({ length: 45 }, (_, idx) =>
        makeShell({
          id: `thread-recent-${idx}`,
          projectId: "proj-1",
          title: `Recent Thread ${idx}`,
          status: "completed",
          updatedAtMs: now - 1_000 * (idx + 1),
        }),
      );

      const shells = [oldParent, liveChild, ...recentThreads];
      const shellById = new Map(shells.map((s) => [s.id, s]));

      const hydrated = yield* hydrateVoiceWorkspaceContext({
        reqContext: emptyContext(),
        localEnvironmentId: LOCAL_ENV,
        projectService: {
          listPage: () => Effect.succeed({ projects: [project], nextCursor: null }),
        },
        threadManagement: {
          listProjectThreads: () => Effect.succeed(shells.map(toListEntry)),
          getShellSnapshot: (opts) =>
            Effect.succeed({
              schemaVersion: 1,
              snapshotSequence: 1,
              threads: (opts?.threadIds ?? []).flatMap((id) => {
                const found = shellById.get(id);
                return found ? [found] : [];
              }),
              archivedThreads: [],
            }),
        },
      });

      assert.strictEqual(hydrated.threads.length, 40);
      assert.isTrue(hydrated.threads.some((t) => t.threadId === "thread-live-child"));
      assert.isTrue(hydrated.threads.some((t) => t.threadId === "thread-old-parent"));
      const childSummary = hydrated.threads.find((t) => t.threadId === "thread-live-child");
      assert.strictEqual(childSummary?.parentThreadTitle, "Original Parent Thread");
    }),
  );
});
