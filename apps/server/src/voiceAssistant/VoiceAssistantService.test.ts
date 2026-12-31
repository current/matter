import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { AuthSessionId, EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ServerCommand,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as SqlClient from "effect/sql/SqlClient";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { vi } from "vite-plus/test";

import type {
  VoiceAssistantTurnRequest,
  VoiceWorkspaceContext,
} from "../../../../matter/voice-assistant/types.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { VOICE_LLM_ROUTES } from "../matter/voiceRuntime/voiceLlm.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VoiceAssistantService from "./VoiceAssistantService.ts";
import * as VoiceAssistantFluxWs from "./voiceAssistantFluxWs.ts";
import * as VoiceTtsService from "./VoiceTtsService.ts";

const LOCAL_ENV_ID = EnvironmentId.make("env-local-test");

const emptyContext = (overrides: Partial<VoiceWorkspaceContext> = {}): VoiceWorkspaceContext => ({
  activeEnvironmentId: LOCAL_ENV_ID,
  activeThreadId: null,
  activeRoute: "/",
  mainWindowFocused: true,
  composerFocused: false,
  projects: [],
  threads: [],
  pendingApprovals: [],
  pendingQuestions: [],
  ...overrides,
});

function makeTestHarness(options: {
  readonly llmReplies?: ReadonlyArray<string>;
  readonly llmFail?: boolean;
  readonly onCreateNamedProject?: (name: string) => {
    readonly projectId: ProjectId;
    readonly workspaceRoot: string;
  };
  readonly onLaunchThread?: (input: ThreadLaunchService.ThreadLaunchInput) => void;
  readonly onDispatch?: (
    command: OrchestrationV2ServerCommand,
  ) => Effect.Effect<{ readonly sequence: number }, Error>;
  readonly threadProjections?: Readonly<Record<string, OrchestrationV2ThreadProjection>>;
  readonly projectsById?: Readonly<Record<string, Project>>;
  readonly settings?: Parameters<typeof ServerSettings.layerTest>[0];
  readonly secretValues?: Readonly<Record<string, string>>;
}) {
  let replyIndex = 0;
  const llmPrompts: Array<string> = [];
  const launchedInputs: Array<ThreadLaunchService.ThreadLaunchInput> = [];
  const createdNames: Array<string> = [];
  const dispatchedCommands: Array<OrchestrationV2ServerCommand> = [];
  const projectMap = new Map<string, Project>(Object.entries(options.projectsById ?? {}));

  const fakeProvider = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: "claudeAgent",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    supportsTextGeneration: true,
    supportedRuntimeModes: ["approval-required", "full-access"],
    models: [{ slug: "claude-sonnet-4-6", name: "Claude Sonnet 4.6" }],
  } as unknown as ServerProvider;

  const stops: string[] = [];
  const layer = VoiceAssistantService.layer.pipe(
    Layer.provideMerge(Sqlite.layerMemory),
    Layer.provide(
      ServerSettings.layerTest({
        defaultModelSelection: {
          instanceId: ProviderInstanceId.make("claudeAgent"),
          model: "claude-sonnet-4-6",
        },
        ...options.settings,
      }),
    ),
    Layer.provide(
      Layer.succeed(SecretResolver.SecretResolver, {
        read: (ref: { readonly key?: string }) => {
          const val = ref?.key ? options.secretValues?.[ref.key] : undefined;
          return Effect.succeed(val ? [{ value: val }] : []);
        },
        label: () => Effect.succeed("test"),
        invalidate: () => Effect.void,
      } as unknown as SecretResolver.SecretResolver["Service"]),
    ),
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(
      Layer.succeed(TextGeneration.TextGeneration, {
        generateTranscriptionPostProcessing: (input: { readonly prompt: string }) => {
          llmPrompts.push(input.prompt);
          if (options.llmFail) {
            return Effect.fail(new Error("LLM unavailable") as never);
          }
          const next = options.llmReplies?.[replyIndex] ?? "{}";
          replyIndex++;
          return Effect.succeed({ transcription: next });
        },
      } as unknown as TextGeneration.TextGeneration["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ProjectService.ProjectService, {
        getById: (projectId: ProjectId) =>
          Effect.succeed(Option.fromUndefinedOr(projectMap.get(projectId))),
        listPage: () => Effect.succeed({ projects: [...projectMap.values()], nextCursor: null }),
        create: (input: ProjectService.ProjectCreateInput) => {
          const now = DateTime.nowUnsafe();
          const created = {
            id: input.projectId,
            title: input.title,
            workspaceRoot: input.workspaceRoot,
            repositoryIdentity: null,
            faviconPath: null,
            defaultModelSelection: null,
            defaultThreadEnvMode: null,
            autoPull: false,
            projectIcon: null,
            scripts: [],
            trackedFolders: [],
            pinnedAt: null,
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          } as unknown as Project;
          projectMap.set(created.id, created);
          return Effect.succeed(created);
        },
      } as unknown as ProjectService.ProjectService["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
        createNamedProject: (input: { readonly name: string }) => {
          createdNames.push(input.name);
          const result = options.onCreateNamedProject?.(input.name) ?? {
            projectId: ProjectId.make("project-placket-123"),
            workspaceRoot: "/tmp/projects/placket",
          };
          const now = DateTime.nowUnsafe();
          projectMap.set(result.projectId, {
            id: result.projectId,
            title: input.name,
            workspaceRoot: result.workspaceRoot,
            repositoryIdentity: null,
            faviconPath: null,
            defaultModelSelection: null,
            defaultThreadEnvMode: null,
            autoPull: false,
            projectIcon: null,
            scripts: [],
            trackedFolders: [],
            pinnedAt: null,
            archivedAt: null,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          } as unknown as Project);
          return Effect.succeed(result);
        },
        ensureScratchProject: Effect.succeed({
          projectId: ProjectId.make("project-scratch"),
        }),
      } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
        checkWorktreeBase: () => Effect.void,
        launch: (input: ThreadLaunchService.ThreadLaunchInput) => {
          launchedInputs.push(input);
          options.onLaunchThread?.(input);
          const now = DateTime.nowUnsafe();
          const threadId = input.threadId ?? ThreadId.make(`thread-${launchedInputs.length}`);
          return Effect.succeed({
            threadId,
            resumed: false,
            projection: {
              thread: {
                id: threadId,
                projectId: input.projectId,
                title: input.title,
                modelSelection: input.modelSelection,
                updatedAt: now,
              },
              runs: [],
              messages: [],
              turnItems: [],
            },
          } as unknown as ThreadLaunchService.ThreadLaunchResult);
        },
      } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ThreadManagementService.ThreadManagementService, {
        interruptThread: ({ commandId }: { commandId: string }) => {
          stops.push(commandId);
          return Effect.succeed({ type: "interrupt_requested" });
        },
        dispatch: (command: OrchestrationV2ServerCommand) => {
          dispatchedCommands.push(command);
          if (options.onDispatch) {
            return options.onDispatch(command) as never;
          }
          return Effect.succeed({ sequence: dispatchedCommands.length, storedEvents: [] } as never);
        },
        listProjectThreads: () =>
          Effect.succeed(
            Object.values(options.threadProjections ?? {}).map((projection) => ({
              id: projection.thread.id,
              projectId: projection.thread.projectId,
              title: projection.thread.title,
              lineage: projection.thread.lineage ?? {
                parentThreadId: null,
                relationshipToParent: null,
                rootThreadId: projection.thread.id,
              },
              delegatedFrom: undefined,
              settledOverride: null,
              settledAt: null,
              snoozedUntil: undefined,
              updatedAt: projection.thread.updatedAt,
            })),
          ),
        getThreadShell: (threadId: ThreadId) => {
          const projection = options.threadProjections?.[threadId];
          return Effect.succeed(projection ? projection.thread : null);
        },
        getThreadRecords: (threadId: ThreadId) => {
          const projection = options.threadProjections?.[threadId];
          return projection
            ? Effect.succeed({
                thread: projection.thread,
                runs: projection.runs ?? [],
                messages: projection.messages ?? [],
                runtimeRequests: projection.runtimeRequests ?? [],
                turnItems: projection.turnItems ?? [],
              } as never)
            : Effect.fail(new Error(`Missing thread ${threadId}`) as never);
        },
        getThreadProjection: (threadId: ThreadId) => {
          const projection = options.threadProjections?.[threadId];
          return projection
            ? Effect.succeed(projection)
            : Effect.fail(new Error(`Missing thread ${threadId}`) as never);
        },
      } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ProviderRegistry.ProviderRegistry, {
        getProviders: Effect.succeed([fakeProvider]),
      } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
    ),
    Layer.provide(
      Layer.succeed(GitVcsDriver.GitVcsDriver, {
        execute: () =>
          Effect.succeed({
            exitCode: 0,
            stdout: "main\n",
            stderr: "",
          }),
      } as unknown as GitVcsDriver.GitVcsDriver["Service"]),
    ),
    Layer.provide(
      Layer.succeed(ServerEnvironment.ServerEnvironment, {
        getEnvironmentId: Effect.succeed(LOCAL_ENV_ID),
      } as unknown as ServerEnvironment.ServerEnvironment["Service"]),
    ),
    Layer.provide(NodeCrypto.layer),
    Layer.provide(NodeServices.layer),
  );

  return { layer, stops, llmPrompts, launchedInputs, createdNames, dispatchedCommands };
}

// Read once outside Effect code: a developer key in the shell changes the expected error.
const DEEPGRAM_ENV_KEY = process.env.DEEPGRAM_API_KEY?.trim();

describe("VoiceAssistantService", () => {
  it.effect(
    "reads only the voice run, scopes requests and answers, and retries stops by run across calls",
    () => {
      const { layer, stops } = makeTestHarness({});
      return Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const work = (yield* VoiceAssistantService.VoiceAssistantService).runtime.work!;
        const event = {
          type: "work",
          taskId: "delegate-1",
          turnId: 1,
          environmentId: LOCAL_ENV_ID,
          threadId: "chat",
          runId: "one",
          status: "running",
          summary: "",
          revision: 1,
        } as const;
        yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
        VALUES ('chat','project','A','codex','default','default','1','1','{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES ('one','chat',1,'codex','waiting','1','{"rootNodeId":"root"}'), ('two','chat',2,'codex','running','2','{"rootNodeId":"other"}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
        VALUES ('ask','chat','root','user_input','pending','1','{}')`;
        assert.deepEqual(yield* work(event, false), { status: "needsInput", requestId: "ask" });
        assert.deepEqual(yield* work({ ...event, runId: "two" }, false), {
          status: "running",
          quick: [],
        });
        for (const runId of ["one", "one", "two"]) yield* work({ ...event, runId }, true);
        assert.deepEqual(stops, ["voice-stop:one", "voice-stop:one", "voice-stop:two"]);
        yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id='one'`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('a','chat','one','assistant',0,'2','2','{"text":"done"}'), ('b','chat','two','assistant',0,'3','3','{"text":"unrelated"}'),
          ('run:native-item:side-answer%3Amine%3A2','chat','one','assistant',0,'4','4',${JSON.stringify(
            {
              text: '**Side answer** to "how far" while the run continues\n\nHalfway.',
            },
          )})`;
        assert.deepEqual(yield* work(event, false), {
          status: "completed",
          summary: "done",
          isAnswer: true,
          quick: [{ messageId: "mine:2", text: "Halfway." }],
        });
        // Queued words sent into a running turn: their own run is cancelled, and that turn answers.
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES ('moved','chat',3,'codex','cancelled','3','{"userMessageId":"said"}'), ('removed','chat',4,'codex','cancelled','4','{"userMessageId":"gone"}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_messages(message_id,thread_id,run_id,role,streaming,created_at,updated_at,payload_json)
        VALUES ('said','chat','two','user',0,'3','3','{"text":"hi"}'), ('gone','chat','removed','user',0,'4','4','{"text":"no"}')`;
        assert.deepEqual(yield* work({ ...event, runId: "moved" }, false), {
          status: "running",
          quick: [],
          runId: "two",
        });
        yield* work({ ...event, runId: "moved" }, true);
        assert.equal(stops.at(-1), "voice-stop:two");
        assert.deepEqual(yield* work({ ...event, runId: "removed" }, false), {
          status: "cancelled",
        });
      }).pipe(Effect.provide(layer));
    },
  );
  it.effect("chains create_project into multiple launch_thread actions in one turn", () =>
    Effect.gen(function* () {
      const createdProjectId = ProjectId.make("project-placket-new");
      const planJson = JSON.stringify({
        route: "assistant",
        actions: [
          { type: "create_project", title: "Placket" },
          {
            type: "launch_thread",
            projectName: "Placket",
            title: "Security Audit",
            prompt: "Run a security audit across auth and API endpoints.",
            useWorktree: true,
          },
          {
            type: "launch_thread",
            title: "Performance Audit",
            prompt: "Profile startup latency and memory usage.",
            useWorktree: false,
          },
        ],
        spokenReply:
          "Created the Placket project and opened two threads for security and performance audits.",
        displayReply: "Created Placket · Launched 2 audit threads",
        expectFollowUp: false,
      });

      const harness = makeTestHarness({
        llmReplies: [planJson],
        onCreateNamedProject: () => ({
          projectId: createdProjectId,
          workspaceRoot: "/tmp/projects/placket",
        }),
      });

      const req: VoiceAssistantTurnRequest = {
        utterance:
          "Start a new project for my Placket app and open two threads to run security and perf audits",
        mode: "voice-mode",
        history: [],
        context: emptyContext(),
      };

      const result = yield* VoiceAssistantService.VoiceAssistantService.pipe(
        Effect.flatMap((service) => service.handleTurn(req)),
        Effect.provide(harness.layer),
      );

      assert.strictEqual(result.route, "assistant");
      assert.deepStrictEqual(harness.createdNames, ["Placket"]);
      assert.strictEqual(harness.launchedInputs.length, 2);
      assert.strictEqual(harness.launchedInputs[0]?.projectId, createdProjectId);
      assert.strictEqual(harness.launchedInputs[1]?.projectId, createdProjectId);
      assert.strictEqual(harness.launchedInputs[0]?.workspaceStrategy.type, "worktree");
      assert.strictEqual(harness.launchedInputs[1]?.workspaceStrategy.type, "root");
      assert.strictEqual(result.toolResults.length, 3);
      assert.isTrue(result.toolResults.every((entry) => entry.ok));
      assert.strictEqual(result.toolResults[0]?.projectId, createdProjectId);
      assert.strictEqual(result.toolResults[1]?.projectId, createdProjectId);
      assert.strictEqual(result.toolResults[2]?.projectId, createdProjectId);
    }),
  );

  it.effect("runs a second pass when read_thread is requested", () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("thread-auth-refactor");
      const projectId = ProjectId.make("project-matter");
      const now = DateTime.nowUnsafe();

      const firstPlan = JSON.stringify({
        route: "assistant",
        actions: [{ type: "read_thread", threadTitle: "auth refactor" }],
        spokenReply: "Let me check that thread.",
        displayReply: "Checking Auth Refactor…",
        expectFollowUp: false,
      });
      const secondPlan = JSON.stringify({
        route: "assistant",
        actions: [],
        spokenReply:
          "Auth Refactor finished updating the token middleware and all twelve tests are passing.",
        displayReply: "Auth Refactor done · 12 tests passing",
        expectFollowUp: true,
      });

      const harness = makeTestHarness({
        llmReplies: [firstPlan, secondPlan],
        threadProjections: {
          [threadId]: {
            thread: {
              id: threadId,
              projectId,
              title: "Auth Refactor",
              deletedAt: null,
              updatedAt: now,
            },
            runs: [{ id: "run-1", ordinal: 1, status: "completed" }],
            messages: [
              { id: "m1", role: "user", text: "Refactor token middleware" },
              {
                id: "m2",
                role: "assistant",
                text: "Updated token middleware in `auth/middleware.ts`. All 12 unit tests pass.",
              },
            ],
          } as unknown as OrchestrationV2ThreadProjection,
        },
      });

      const result = yield* VoiceAssistantService.VoiceAssistantService.pipe(
        Effect.flatMap((service) =>
          service.handleTurn({
            utterance: "What did the auth refactor thread finish?",
            mode: "assistant",
            history: [],
            context: emptyContext({
              threads: [
                {
                  environmentId: LOCAL_ENV_ID,
                  threadId,
                  title: "Auth Refactor",
                  projectId,
                  projectTitle: "Matter",
                  status: "done",
                  updatedAt: DateTime.formatIso(now),
                  latestUserMessage: "Refactor token middleware",
                  latestAssistantMessage: null,
                },
              ],
            }),
          }),
        ),
        Effect.provide(harness.layer),
      );

      assert.strictEqual(harness.llmPrompts.length, 2);
      assert.include(harness.llmPrompts[1] ?? "", "All 12 unit tests pass");
      assert.strictEqual(result.toolResults.length, 1);
      assert.strictEqual(result.toolResults[0]?.tool, "read_thread");
      assert.strictEqual(result.toolResults[0]?.ok, true);
      assert.include(result.spokenReply, "twelve tests are passing");
      assert.strictEqual(result.expectFollowUp, true);
    }),
  );

  it.effect(
    "keeps persistent permissions and ambiguous approval fragments on screen for both local and remote chats",
    () =>
      Effect.gen(function* () {
        const approvalPlan = JSON.stringify({
          route: "approval",
          actions: [{ type: "respond_approval", decision: "acceptForSession" }],
          spokenReply: "Approved for this session.",
          displayReply: "Approved for session",
          expectFollowUp: false,
        });

        const harness = makeTestHarness({
          llmReplies: [
            approvalPlan,
            approvalPlan,
            approvalPlan.replace("acceptForSession", "accept"),
          ],
        });

        const localApprovalResult = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Allow that for this session",
              mode: "smart",
              history: [],
              context: emptyContext({
                pendingApprovals: [
                  {
                    environmentId: LOCAL_ENV_ID,
                    threadId: "thread-1",
                    threadTitle: "Deploy Script",
                    requestId: "req-42",
                    requestKind: "command",
                    title: "Run npm test",
                    detail: "npm test",
                    reason: null,
                  },
                ],
              }),
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.isEmpty(localApprovalResult.clientActions);
        assert.isEmpty(localApprovalResult.toolResults);
        assert.isEmpty(harness.dispatchedCommands);

        const remoteEnvId = EnvironmentId.make("env-remote-vps");
        const remoteApprovalResult = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Allow that for this session",
              mode: "smart",
              history: [],
              context: emptyContext({
                pendingApprovals: [
                  {
                    environmentId: remoteEnvId,
                    threadId: "thread-remote-1",
                    threadTitle: "Remote Deploy",
                    requestId: "req-remote-42",
                    requestKind: "command",
                    title: "Run deploy",
                    detail: "deploy.sh",
                    reason: null,
                  },
                ],
              }),
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.isEmpty(remoteApprovalResult.clientActions);
        assert.isEmpty(harness.dispatchedCommands);

        const echo = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "yes",
              mode: "voice-mode",
              history: [],
              context: emptyContext({
                pendingApprovals: [
                  {
                    environmentId: LOCAL_ENV_ID,
                    threadId: "chat",
                    threadTitle: "Chat",
                    requestId: "new",
                    requestKind: "command",
                    title: "Run tests",
                    detail: null,
                    reason: null,
                  },
                ],
              }),
            }),
          ),
          Effect.provide(harness.layer),
        );
        assert.isEmpty(echo.clientActions);
        assert.isEmpty(harness.dispatchedCommands);
        assert.include(echo.spokenReply, "review");
        const dictationResult = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Fix the retry backoff in WebSocket client",
              mode: "dictation",
              history: [],
              context: emptyContext({ composerFocused: true }),
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(dictationResult.route, "dictation");
        assert.strictEqual(dictationResult.spokenReply, "");
        assert.deepStrictEqual(dictationResult.clientActions, [
          {
            type: "insert-dictation",
            text: "Fix the retry backoff in WebSocket client",
            autoSend: false,
          },
        ]);
      }),
  );

  it.effect(
    "resolves natural-language answers (option numbers, partial labels, single-question shorthand) and executes respond_question / dismiss_question directly on server",
    () =>
      Effect.gen(function* () {
        const questionContext = emptyContext({
          pendingQuestions: [
            {
              environmentId: LOCAL_ENV_ID,
              threadId: "thread-voice-q",
              threadTitle: "Voice Mode Polish",
              requestId: "req-q-99",
              questions: [
                {
                  id: "bitrate_choice",
                  header: "Bitrate",
                  question: "Which ElevenLabs bitrate should we use?",
                  options: ["64kbps streaming (Recommended)", "128kbps standard"],
                },
              ],
            },
          ],
        });

        // Pure helper unit assertions
        assert.deepStrictEqual(
          VoiceAssistantService.resolveQuestionAnswers(
            { answer: "option 2" },
            questionContext.pendingQuestions[0],
          ),
          { bitrate_choice: "128kbps standard" },
        );
        assert.deepStrictEqual(
          VoiceAssistantService.resolveQuestionAnswers(
            { bitrate_choice: "1" },
            questionContext.pendingQuestions[0],
          ),
          { bitrate_choice: "64kbps streaming (Recommended)" },
        );
        assert.deepStrictEqual(
          VoiceAssistantService.resolveQuestionAnswers(
            { default: "128kbps" },
            questionContext.pendingQuestions[0],
          ),
          { bitrate_choice: "128kbps standard" },
        );

        const respondPlan = JSON.stringify({
          route: "question",
          actions: [
            {
              type: "respond_question",
              threadTitle: "voice mode",
              answers: { answer: "the first one" },
            },
          ],
          spokenReply: "Got it, I selected 64kbps streaming for Voice Mode Polish.",
          displayReply: "Answered Voice Mode Polish",
          expectFollowUp: false,
        });
        const dismissPlan = JSON.stringify({
          route: "question",
          actions: [{ type: "dismiss_question", threadTitle: "voice mode" }],
          spokenReply: "Dismissed that question.",
          displayReply: "Dismissed question",
          expectFollowUp: false,
        });

        const harness = makeTestHarness({ llmReplies: [respondPlan, dismissPlan] });

        const answered = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Pick option 1",
              mode: "voice-mode",
              history: [],
              context: questionContext,
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.deepStrictEqual(answered.clientActions, []);
        assert.strictEqual(answered.toolResults[0]?.tool, "respond_question");
        assert.strictEqual(answered.toolResults[0]?.ok, true);
        assert.deepStrictEqual(
          {
            type: harness.dispatchedCommands[0]?.type,
            threadId: (harness.dispatchedCommands[0] as { threadId?: string })?.threadId,
            requestId: (harness.dispatchedCommands[0] as { requestId?: string })?.requestId,
            answers: (harness.dispatchedCommands[0] as { answers?: unknown })?.answers,
          },
          {
            type: "runtime-request.respond",
            threadId: "thread-voice-q",
            requestId: "req-q-99",
            answers: { bitrate_choice: "64kbps streaming (Recommended)" },
          },
        );

        const dismissed = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Skip that question",
              mode: "voice-mode",
              history: [],
              context: questionContext,
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.deepStrictEqual(dismissed.clientActions, []);
        assert.strictEqual(dismissed.toolResults[0]?.tool, "dismiss_question");
        assert.strictEqual(dismissed.toolResults[0]?.ok, true);
        assert.strictEqual(harness.dispatchedCommands[1]?.type, "thread.user-input.dismiss");
      }),
  );

  it("scrubs <think> blocks and leaked third-person meta-narration from spoken replies", () => {
    assert.strictEqual(
      VoiceAssistantService.scrubVoiceReasoning(
        "<think>Let me analyze the threats.</think> You have two threads running right now.",
      ),
      "You have two threads running right now.",
    );
    assert.strictEqual(
      VoiceAssistantService.scrubVoiceReasoning(
        "User is asking about actual threats related to sub-agents. Your main thread has two subagents running.",
      ),
      "Your main thread has two subagents running.",
    );

    const parsed = VoiceAssistantService.parseVoiceAssistantPlan(
      '<think>internal chain of thought</think>{"route":"assistant","actions":[],"spokenReply":"Thinking: User is asking about threads. You have one active thread.","displayReply":"1 active thread","expectFollowUp":false}',
    );
    assert.strictEqual(parsed.spokenReply, "You have one active thread.");
    assert.notInclude(parsed.spokenReply, "<think>");
    assert.notInclude(parsed.spokenReply, "User is asking");
  });

  it.effect(
    "uses the pinned OpenRouter voice route with reasoning effort none and falls back to the second route on failure",
    () =>
      Effect.gen(function* () {
        const upstream = vi.fn<typeof fetch>(async (_input, init) => {
          const body = JSON.parse(String(init?.body)) as {
            readonly model: string;
            readonly reasoning?: { readonly effort?: string };
          };
          if (body.model === VOICE_LLM_ROUTES[0]!.model) {
            return new Response("upstream overloaded", { status: 503 });
          }
          return Response.json({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    route: "assistant",
                    actions: [],
                    spokenReply: "Everything looks healthy.",
                    displayReply: "All healthy",
                    expectFollowUp: false,
                  }),
                },
              },
            ],
          });
        });

        const harness = makeTestHarness({
          settings: {
            cloudSpeechCredentials: {
              openrouter: "or-test-key",
            } as never,
          },
        });

        const result = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "How are my threads looking?",
              mode: "voice-mode",
              history: [],
              context: emptyContext(),
            }),
          ),
          Effect.provideService(FetchHttpClient.Fetch, upstream),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(result.spokenReply, "Everything looks healthy.");
        assert.strictEqual(upstream.mock.calls.length, 2);
        const firstBody = JSON.parse(String(upstream.mock.calls[0]![1]?.body));
        assert.strictEqual(firstBody.model, VOICE_LLM_ROUTES[0]!.model);
        assert.deepStrictEqual(firstBody.reasoning, { effort: "none" });
        const secondBody = JSON.parse(String(upstream.mock.calls[1]![1]?.body));
        assert.strictEqual(secondBody.model, VOICE_LLM_ROUTES[1]!.model);
        assert.isUndefined(secondBody.reasoning);
      }),
  );

  it.effect(
    "supports search_workspace across threads and project files while skipping secrets, and enforces path-traversal and secret rejection on read_project_file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempRoot = yield* fs.makeTempDirectoryScoped({ prefix: "matter-voice-search-" });
        yield* fs.makeDirectory(path.join(tempRoot, "docs"), { recursive: true });
        yield* fs.makeDirectory(path.join(tempRoot, "apps/server"), { recursive: true });
        yield* fs.writeFileString(
          path.join(tempRoot, "docs/grok-bot.md"),
          "# Grok Bot Integration\nGrok Bot connects over loopback CDP on port 9222 and never launches Grok Bot.app.\n",
        );
        yield* fs.writeFileString(
          path.join(tempRoot, ".env"),
          "GROK_BOT_SECRET=super-secret-value-never-leak\n",
        );
        yield* fs.writeFileString(
          path.join(tempRoot, "mattr-voice-secrets.json"),
          '{"elevenlabsApiKey":"top-secret-key"}\n',
        );

        const projectId = ProjectId.make("project-matter");
        const now = DateTime.nowUnsafe();
        const project: Project = {
          id: projectId,
          title: "Matter",
          workspaceRoot: tempRoot,
          repositoryIdentity: null,
          faviconPath: null,
          defaultModelSelection: null,
          defaultThreadEnvMode: null,
          autoPull: false,
          projectIcon: null,
          scripts: [],
          trackedFolders: [],
          pinnedAt: null,
          archivedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        } as unknown as Project;

        const searchPlan = JSON.stringify({
          route: "assistant",
          actions: [{ type: "search_workspace", query: "Grok Bot CDP", depth: "deep" }],
          spokenReply: "Let me look that up.",
          displayReply: "Searching workspace…",
          expectFollowUp: false,
        });
        const synthesisReply = JSON.stringify({
          route: "assistant",
          actions: [],
          spokenReply:
            "Grok Bot connects over loopback CDP on port 9222 and never launches the app itself.",
          displayReply: "Grok Bot uses loopback CDP on port 9222",
          expectFollowUp: true,
        });

        const harness = makeTestHarness({
          llmReplies: [searchPlan, synthesisReply],
          projectsById: { [projectId]: project },
          threadProjections: {
            "thread-grok": {
              thread: {
                id: ThreadId.make("thread-grok"),
                projectId,
                title: "Grok Bot Setup",
                deletedAt: null,
                updatedAt: now,
              },
              runs: [],
              messages: [
                {
                  id: "m1",
                  role: "assistant",
                  text: "Configured Grok Bot CDP probe on port 9222.",
                },
              ],
            } as unknown as OrchestrationV2ThreadProjection,
          },
        });

        const searchResult = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "How does the Grok Bot integration work? Dig deeper.",
              mode: "voice-mode",
              history: [],
              context: emptyContext(),
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(searchResult.toolResults[0]?.tool, "search_workspace");
        assert.strictEqual(searchResult.toolResults[0]?.ok, true);
        assert.include(harness.llmPrompts[1] ?? "", "loopback CDP on port 9222");
        assert.include(harness.llmPrompts[1] ?? "", "Grok Bot Setup");
        assert.notInclude(harness.llmPrompts[1] ?? "", "super-secret-value-never-leak");
        assert.notInclude(harness.llmPrompts[1] ?? "", "top-secret-key");

        // Verify read_project_file succeeds on valid doc and blocks traversal + secret files
        const securityPlan = JSON.stringify({
          route: "assistant",
          actions: [
            { type: "read_project_file", projectName: "Matter", relativePath: "docs/grok-bot.md" },
            { type: "read_project_file", projectName: "Matter", relativePath: "../../etc/passwd" },
            { type: "read_project_file", projectName: "Matter", relativePath: ".env" },
            {
              type: "read_project_file",
              projectName: "Matter",
              relativePath: "mattr-voice-secrets.json",
            },
          ],
          spokenReply: "Checking files.",
          displayReply: "Checking files",
          expectFollowUp: false,
        });
        const securityHarness = makeTestHarness({
          llmReplies: [securityPlan, synthesisReply],
          projectsById: { [projectId]: project },
        });
        const fileCheck = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.handleTurn({
              utterance: "Read the grok bot doc",
              mode: "voice-mode",
              history: [],
              context: emptyContext(),
            }),
          ),
          Effect.provide(securityHarness.layer),
        );

        assert.strictEqual(fileCheck.toolResults.length, 4);
        assert.strictEqual(fileCheck.toolResults[0]?.ok, true);
        assert.strictEqual(fileCheck.toolResults[1]?.ok, false);
        assert.include(fileCheck.toolResults[1]?.summary.toLowerCase() ?? "", "traversal");
        assert.strictEqual(fileCheck.toolResults[2]?.ok, false);
        assert.include(fileCheck.toolResults[2]?.summary.toLowerCase() ?? "", "secret");
        assert.strictEqual(fileCheck.toolResults[3]?.ok, false);
        assert.include(fileCheck.toolResults[3]?.summary.toLowerCase() ?? "", "secret");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "generates deterministic briefings for approvals, questions, and fallback completions",
    () =>
      Effect.gen(function* () {
        const harness = makeTestHarness({ llmFail: true });

        const approval = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.generateBriefing({
              kind: "approval",
              threadTitle: "API Migration",
              projectTitle: "Matter",
              detail: "run database migration",
              latestAssistantMessage: null,
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(harness.llmPrompts.length, 0);
        assert.strictEqual(approval.expectFollowUp, true);
        assert.include(approval.spokenText, "API Migration");
        assert.include(approval.spokenText, "run database migration");
        assert.include(approval.spokenText, "Review the request in chat.");

        const question = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.generateBriefing({
              kind: "question",
              threadTitle: "UI Polish",
              projectTitle: "Matter",
              detail: null,
              latestAssistantMessage: null,
              questionPrompts: ["Should we keep the compact header on mobile?"],
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(harness.llmPrompts.length, 0);
        assert.strictEqual(question.expectFollowUp, true);
        assert.include(question.spokenText, "UI Polish has a question");
        assert.include(question.spokenText, "compact header on mobile?");

        const completion = yield* VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) =>
            service.generateBriefing({
              kind: "completed",
              threadTitle: "Voice Engine",
              projectTitle: "Matter",
              detail: null,
              latestAssistantMessage:
                "## Summary\n\nImplemented `VoiceTtsService` and verified **all tests** pass.\n\n```ts\nconst ok = true;\n```",
            }),
          ),
          Effect.provide(harness.layer),
        );

        assert.strictEqual(completion.expectFollowUp, false);
        assert.include(completion.spokenText, "Voice Engine finished.");
        assert.notInclude(completion.spokenText, "```");
        assert.notInclude(completion.spokenText, "**");
        assert.notInclude(completion.spokenText, "##");
      }),
  );
});

function sseResponse(lines: ReadonlyArray<string>): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const line of lines) controller.enqueue(encoder.encode(line));
        controller.close();
      },
    }),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

const openAiDelta = (content: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe("VoiceAssistantService.streamTurn", () => {
  const directLlmSettings = {
    textGenerators: {
      [ProviderInstanceId.make("voice-llm")]: {
        kind: "openaiCompatible" as const,
        baseUrl: "https://llm.test/v1",
        apiKey: "sk-test",
        enabled: true,
      },
    },
    textGenerationModelSelection: {
      instanceId: ProviderInstanceId.make("voice-llm"),
      model: "gpt-test",
    },
  };

  it("parses OpenAI-compatible and Anthropic SSE deltas", () => {
    assert.strictEqual(VoiceAssistantService.parseSseTextDelta(openAiDelta("Hi").trim()), "Hi");
    assert.strictEqual(
      VoiceAssistantService.parseSseTextDelta(
        'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Yo"}}',
      ),
      "Yo",
    );
    assert.strictEqual(VoiceAssistantService.parseSseTextDelta("data: [DONE]"), "");
    assert.strictEqual(VoiceAssistantService.parseSseTextDelta("event: ping"), "");
  });

  it.effect("speaks an action-free plan while the model is still streaming it", () =>
    Effect.gen(function* () {
      // The plan arrives in pieces that split the field name and the reply mid-sentence.
      const upstream = vi.fn<typeof fetch>(async () =>
        sseResponse([
          openAiDelta('{"route":"assistant","actions":[],"spo'),
          openAiDelta('kenReply":"Hey! Two threads'),
          openAiDelta(' are running."'),
          openAiDelta(',"displayReply":"2 running","expectFollowUp":true}'),
          "data: [DONE]\n\n",
        ]),
      );
      const harness = makeTestHarness({ settings: directLlmSettings });
      const deltas: string[] = [];
      const result = yield* VoiceAssistantService.VoiceAssistantService.pipe(
        Effect.flatMap((service) =>
          service.streamTurn(
            { utterance: "what's up", mode: "voice-mode", history: [], context: emptyContext() },
            {
              onSpokenDelta: (text) => Effect.sync(() => deltas.push(text)),
              onToolResults: () => Effect.die("no tools in this plan"),
            },
          ),
        ),
        Effect.provideService(FetchHttpClient.Fetch, upstream),
        Effect.provide(harness.layer),
      );

      assert.deepStrictEqual(deltas, ["Hey! Two threads", " are running."]);
      assert.strictEqual(result.spokenReply, "Hey! Two threads are running.");
      assert.strictEqual(result.expectFollowUp, true);
      assert.strictEqual(harness.llmPrompts.length, 0);
      const [url, init] = upstream.mock.calls[0]!;
      assert.strictEqual(String(url), "https://llm.test/v1/chat/completions");
      assert.strictEqual(JSON.parse(String(init?.body)).stream, true);
    }),
  );

  it.effect("says a launch line first, and starts the thread only when the client comes back", () =>
    Effect.gen(function* () {
      const harness = makeTestHarness({
        llmReplies: [
          JSON.stringify({
            route: "assistant",
            actions: [
              {
                type: "launch_thread",
                prompt: "Fix the login in src/auth/login.ts. Then run the tests.",
              },
            ],
            spokenReply: "Started it.",
            displayReply: "Started it.",
            expectFollowUp: false,
          }),
        ],
      });
      const request: VoiceAssistantTurnRequest = {
        utterance: "start a thread to fix the login",
        mode: "voice-mode",
        history: [],
        context: emptyContext(),
        confirmLaunches: true,
      };
      const handle = (turn: VoiceAssistantTurnRequest) =>
        VoiceAssistantService.VoiceAssistantService.pipe(
          Effect.flatMap((service) => service.handleTurn(turn)),
          Effect.provide(harness.layer),
        );

      const proposed = yield* handle(request);
      assert.lengthOf(harness.launchedInputs, 0);
      assert.match(
        proposed.spokenReply,
        /^Starting an? .+ thread to fix the login.*Say stop to cancel\.$/,
      );
      const action = proposed.clientActions[0];
      if (action?.type !== "launch-thread") return assert.fail("no launch to confirm");
      assert.strictEqual(action.line, proposed.spokenReply);

      const started = yield* handle({ ...request, launches: action.launches });
      assert.lengthOf(harness.launchedInputs, 1);
      assert.lengthOf(harness.llmPrompts, 1);
      assert.isTrue(started.toolResults[0]?.ok);

      yield* handle({ ...request, utterance: "what's up", launches: action.launches });
      assert.lengthOf(harness.launchedInputs, 1);
    }),
  );

  it.effect("holds a plan with actions until its tools ran, then reports them", () =>
    Effect.gen(function* () {
      const harness = makeTestHarness({
        llmReplies: [
          JSON.stringify({
            route: "assistant",
            actions: [{ type: "launch_thread", prompt: "Run the audit", title: "Audit" }],
            spokenReply: "Started the audit thread.",
            displayReply: "Launched Audit",
            expectFollowUp: false,
          }),
        ],
      });
      const deltas: string[] = [];
      const toolBatches: Array<ReadonlyArray<{ readonly tool: string }>> = [];
      const result = yield* VoiceAssistantService.VoiceAssistantService.pipe(
        Effect.flatMap((service) =>
          service.streamTurn(
            {
              utterance: "start a thread to run an audit",
              mode: "voice-mode",
              history: [],
              context: emptyContext(),
            },
            {
              onSpokenDelta: (text) => Effect.sync(() => deltas.push(text)),
              onToolResults: (results) => Effect.sync(() => toolBatches.push(results)),
            },
          ),
        ),
        Effect.provide(harness.layer),
      );

      assert.deepStrictEqual(deltas, []);
      assert.strictEqual(toolBatches.length, 1);
      assert.strictEqual(toolBatches[0]?.[0]?.tool, "launch_thread");
      assert.strictEqual(result.spokenReply, "Started the audit thread.");
    }),
  );
});

describe("VoiceTtsService", () => {
  it("sanitizes markdown, code blocks, and URLs for speech", () => {
    const raw = [
      "## Build Complete",
      "",
      "- Fixed `VoiceTtsService` in [PR #42](https://github.com/current/matter/pull/42)",
      "- See https://example.com/logs/123 for details",
      "",
      "```ts",
      "console.log('should not be spoken');",
      "```",
      "",
      "**All checks passed.**",
    ].join("\n");

    const sanitized = VoiceTtsService.sanitizeSpeechText(raw);
    assert.notInclude(sanitized, "```");
    assert.notInclude(sanitized, "console.log");
    assert.notInclude(sanitized, "https://");
    assert.notInclude(sanitized, "**");
    assert.notInclude(sanitized, "##");
    assert.include(sanitized, "Build Complete");
    assert.include(sanitized, "PR #42");
    assert.include(sanitized, "All checks passed.");
  });

  it("caps long speech text cleanly", () => {
    const longText = "Sentence one is short. ".repeat(80);
    const capped = VoiceTtsService.sanitizeSpeechText(longText, 120);
    assert.isAtMost(capped.length, 120);
    assert.isTrue(capped.endsWith("."));
  });

  it.effect("synthesizes RIFF WAVE audio via macOS say", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "darwin") {
        return;
      }
      const ttsLayer = VoiceTtsService.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "matter-voice-tts-macos-" })),
        Layer.provide(ServerSettings.layerTest({})),
        Layer.provide(
          Layer.succeed(SecretResolver.SecretResolver, {
            read: () => Effect.succeed([]),
            label: () => Effect.succeed("test"),
            invalidate: () => Effect.void,
          } as unknown as SecretResolver.SecretResolver["Service"]),
        ),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ProcessRunner.layer),
        Layer.provide(NodeServices.layer),
      );

      const [info, audio] = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        const available = yield* tts.getAvailableTtsInfo;
        const spoken = yield* tts.speak({
          text: "Hello from Matter voice assistant.",
          provider: "macos",
          voice: "Samantha",
          speed: 1.08,
        });
        return [available, spoken] as const;
      }).pipe(Effect.provide(ttsLayer));

      assert.strictEqual(info.macosAvailable, true);
      assert.isAbove(info.macosVoices.length, 0);
      assert.strictEqual(audio.contentType, "audio/wav");
      assert.isAbove(audio.bytes.byteLength, 44);
      const header = new TextDecoder().decode(audio.bytes.slice(0, 4));
      const format = new TextDecoder().decode(audio.bytes.slice(8, 12));
      assert.strictEqual(header, "RIFF");
      assert.strictEqual(format, "WAVE");
    }),
  );

  it.effect("synthesizes MP3 audio via Deepgram Aura-2 TTS with Token auth", () =>
    Effect.gen(function* () {
      const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01, 0x02]);
      const upstream = vi.fn<typeof fetch>(
        async () =>
          new Response(mp3Bytes, {
            status: 200,
            headers: { "content-type": "audio/mpeg" },
          }),
      );
      const ttsLayer = VoiceTtsService.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "matter-voice-dg-tts-" })),
        Layer.provide(ServerSettings.layerTest({})),
        Layer.provide(
          Layer.succeed(SecretResolver.SecretResolver, {
            read: () => Effect.succeed([]),
            label: () => Effect.succeed("test"),
            invalidate: () => Effect.void,
          } as unknown as SecretResolver.SecretResolver["Service"]),
        ),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ProcessRunner.layer),
        Layer.provide(NodeServices.layer),
      );

      const [info, audio] = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        const saved = yield* tts.saveDeepgramApiKey("test-deepgram-key-tts");
        assert.strictEqual(saved.deepgramAvailable, true);
        const available = yield* tts.getAvailableTtsInfo;
        const spoken = yield* tts
          .speak({
            text: "Hello from Deepgram Aura two.",
            provider: "deepgram",
          })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        return [available, spoken] as const;
      }).pipe(Effect.provide(ttsLayer));

      assert.strictEqual(info.deepgramAvailable, true);
      assert.strictEqual(info.defaultProvider, "deepgram");
      assert.include(info.deepgramVoices, "aura-2-thalia-en");
      assert.strictEqual(audio.contentType, "audio/mpeg");
      assert.deepStrictEqual(audio.bytes, mp3Bytes);

      assert.strictEqual(upstream.mock.calls.length, 1);
      const [url, init] = upstream.mock.calls[0]!;
      assert.strictEqual(
        String(url),
        "https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=mp3",
      );
      assert.strictEqual(
        new Headers(init?.headers).get("authorization"),
        "Token test-deepgram-key-tts",
      );
      assert.deepStrictEqual(JSON.parse(String(init?.body)), {
        text: "Hello from Deepgram Aura two.",
      });
    }),
  );

  it.effect("transcribes WAV audio via Deepgram Nova-3 STT with Token auth", () =>
    Effect.gen(function* () {
      const upstream = vi.fn<typeof fetch>(async () =>
        Response.json({
          results: {
            channels: [
              {
                alternatives: [{ transcript: "Approve the iOS build." }],
              },
            ],
          },
        }),
      );
      const ttsLayer = VoiceTtsService.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "matter-voice-dg-stt-" })),
        Layer.provide(ServerSettings.layerTest({})),
        Layer.provide(
          Layer.succeed(SecretResolver.SecretResolver, {
            read: () => Effect.succeed([]),
            label: () => Effect.succeed("test"),
            invalidate: () => Effect.void,
          } as unknown as SecretResolver.SecretResolver["Service"]),
        ),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ProcessRunner.layer),
        Layer.provide(NodeServices.layer),
      );

      const fakeWav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00]);
      const result = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveDeepgramApiKey("test-deepgram-key-stt");
        return yield* tts
          .transcribeDeepgram(fakeWav, "en")
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      }).pipe(Effect.provide(ttsLayer));

      assert.deepStrictEqual(result, {
        text: "Approve the iOS build.",
        provider: "deepgram",
      });
      assert.strictEqual(upstream.mock.calls.length, 1);
      const [url, init] = upstream.mock.calls[0]!;
      assert.strictEqual(
        String(url),
        "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&language=en",
      );
      const headers = new Headers(init?.headers);
      assert.strictEqual(headers.get("authorization"), "Token test-deepgram-key-stt");
      assert.strictEqual(headers.get("content-type"), "audio/wav");
    }),
  );

  it.effect("persists and clears the Deepgram API key in stateDir/mattr-voice-secrets.json", () =>
    Effect.gen(function* () {
      const configLayer = ServerConfig.layerTest(process.cwd(), {
        prefix: "matter-voice-dg-secrets-",
      }).pipe(Layer.provide(NodeServices.layer));
      const fullLayer = Layer.mergeAll(
        configLayer,
        NodeServices.layer,
        VoiceTtsService.layer.pipe(
          Layer.provide(configLayer),
          Layer.provide(ServerSettings.layerTest({})),
          Layer.provide(
            Layer.succeed(SecretResolver.SecretResolver, {
              read: () => Effect.succeed([]),
              label: () => Effect.succeed("test"),
              invalidate: () => Effect.void,
            } as unknown as SecretResolver.SecretResolver["Service"]),
          ),
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(ProcessRunner.layer),
          Layer.provide(NodeServices.layer),
        ),
      );

      yield* Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tts = yield* VoiceTtsService.VoiceTtsService;
        const secretsPath = path.join(config.stateDir, "mattr-voice-secrets.json");

        const saved = yield* tts.saveDeepgramApiKey("  dg-persisted-key  ");
        assert.strictEqual(saved.deepgramAvailable, true);
        assert.strictEqual(yield* tts.resolveDeepgramApiKey(), "dg-persisted-key");
        const rawSaved = yield* fs.readFileString(secretsPath);
        assert.deepStrictEqual(JSON.parse(rawSaved), { deepgramApiKey: "dg-persisted-key" });

        const cleared = yield* tts.saveDeepgramApiKey("   ");
        const rawCleared = yield* fs.readFileString(secretsPath);
        assert.deepStrictEqual(JSON.parse(rawCleared), {});
        // oxlint-disable-next-line t3code/prefer-redacted-config -- the key is read once and passed straight to the provider's request headers
        const envKey = yield* Config.String("DEEPGRAM_API_KEY").pipe(
          Config.withDefault(""),
          Effect.orElseSucceed(() => ""),
        );
        if (!envKey.trim()) {
          assert.strictEqual(cleared.deepgramAvailable, false);
          assert.strictEqual(yield* tts.resolveDeepgramApiKey(), null);
        }
      }).pipe(Effect.provide(fullLayer));
    }),
  );
});

const makeTtsTestLayer = (prefix: string) => {
  const configLayer = ServerConfig.layerTest(process.cwd(), { prefix }).pipe(
    Layer.provide(NodeServices.layer),
  );
  return Layer.mergeAll(
    configLayer,
    NodeServices.layer,
    VoiceTtsService.layer.pipe(
      Layer.provide(configLayer),
      Layer.provide(ServerSettings.layerTest({})),
      Layer.provide(
        Layer.succeed(SecretResolver.SecretResolver, {
          read: () => Effect.succeed([]),
          label: () => Effect.succeed("test"),
          invalidate: () => Effect.void,
        } as unknown as SecretResolver.SecretResolver["Service"]),
      ),
      Layer.provide(FetchHttpClient.layer),
      Layer.provide(ProcessRunner.layer),
      Layer.provide(NodeServices.layer),
    ),
  );
};

const mp3Response = (bytes: Uint8Array) =>
  new Response(bytes, { status: 200, headers: { "content-type": "audio/mpeg" } });

describe("VoiceTtsService ElevenLabs", () => {
  it.effect("synthesizes MP3 via ElevenLabs with xi-api-key, River, and Eleven v4 Turbo", () =>
    Effect.gen(function* () {
      const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x04]);
      const upstream = vi.fn<typeof fetch>(async () => mp3Response(mp3Bytes));

      const [status, audio] = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        const saved = yield* tts.saveCredentials({ elevenlabsApiKey: " xi-test-key " });
        const spoken = yield* tts
          .speak({ text: "Hello from **ElevenLabs**.", provider: "elevenlabs" })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        return [saved, spoken] as const;
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-tts-")));

      assert.strictEqual(status.elevenlabsConfigured, true);
      assert.notInclude(JSON.stringify(status), "xi-test-key");
      assert.strictEqual(audio.contentType, "audio/mpeg");
      assert.deepStrictEqual(audio.bytes, mp3Bytes);
      assert.strictEqual(upstream.mock.calls.length, 1);
      const [url, init] = upstream.mock.calls[0]!;
      assert.strictEqual(
        String(url),
        "https://api.elevenlabs.io/v1/text-to-speech/SAz9YHcvj6GT2YYXdXww/stream?output_format=mp3_44100_64",
      );
      assert.strictEqual(new Headers(init?.headers).get("xi-api-key"), "xi-test-key");
      assert.deepStrictEqual(JSON.parse(String(init?.body)), {
        text: "Hello from ElevenLabs.",
        model_id: "eleven_v4_turbo",
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0.15,
          speed: 1,
          use_speaker_boost: true,
        },
      });
    }),
  );

  it.effect("allowlists ElevenLabs models and accepts custom voice ids", () =>
    Effect.gen(function* () {
      const upstream = vi.fn<typeof fetch>(async () => mp3Response(new Uint8Array([1])));
      yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key" });
        yield* tts
          .speak({
            text: "One.",
            provider: "elevenlabs",
            voice: "customVoiceId1234567890",
            model: "eleven_flash_v2_5",
          })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        yield* tts
          .speak({
            text: "Two.",
            provider: "elevenlabs",
            voice: "../../v1/user",
            model: "eleven_multilingual_evil",
          })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-allow-")));

      const [firstUrl, firstInit] = upstream.mock.calls[0]!;
      assert.include(
        String(firstUrl),
        "/text-to-speech/customVoiceId1234567890/stream?output_format=mp3_44100_64&optimize_streaming_latency=3",
      );
      assert.strictEqual(JSON.parse(String(firstInit?.body)).model_id, "eleven_flash_v2_5");
      const [secondUrl, secondInit] = upstream.mock.calls[1]!;
      assert.include(
        String(secondUrl),
        "/text-to-speech/SAz9YHcvj6GT2YYXdXww/stream?output_format=mp3_44100_64",
      );
      assert.strictEqual(JSON.parse(String(secondInit?.body)).model_id, "eleven_v4_turbo");
    }),
  );

  it.effect("auto prefers ElevenLabs and falls back to Deepgram when ElevenLabs fails", () =>
    Effect.gen(function* () {
      const dgBytes = new Uint8Array([0xff, 0xfb]);
      const upstream = vi.fn<typeof fetch>(async (input) =>
        String(input).startsWith("https://api.elevenlabs.io/")
          ? new Response("quota", { status: 401 })
          : mp3Response(dgBytes),
      );

      const [info, audio] = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key", deepgramApiKey: "dg-key" });
        const available = yield* tts.getAvailableTtsInfo;
        const spoken = yield* tts
          .speak({ text: "Fallback please." })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        return [available, spoken] as const;
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-fallback-")));

      assert.strictEqual(info.elevenlabsAvailable, true);
      assert.strictEqual(info.deepgramAvailable, true);
      assert.strictEqual(info.defaultProvider, "elevenlabs");
      assert.include(info.elevenlabsModels, "eleven_v4_turbo");
      assert.include(info.elevenlabsVoices, "SAz9YHcvj6GT2YYXdXww");
      assert.deepStrictEqual(audio.bytes, dgBytes);
      assert.deepStrictEqual(
        upstream.mock.calls.map(([url]) => new URL(String(url)).host),
        ["api.elevenlabs.io", "api.deepgram.com"],
      );
    }),
  );

  it.effect("uses saved server preferences when a client sends no provider", () =>
    Effect.gen(function* () {
      const upstream = vi.fn<typeof fetch>(async () => mp3Response(new Uint8Array([1])));

      const [saved, info] = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key", deepgramApiKey: "dg-key" });
        const prefs = yield* tts.saveTtsPreferences({
          ttsProvider: "deepgram",
          deepgramVoice: "aura-2-luna-en",
          elevenlabsModel: "not-a-model",
        });
        yield* tts
          .speak({ text: "Deepgram from the phone." })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));

        yield* tts.saveTtsPreferences({
          ttsProvider: "elevenlabs",
          elevenlabsVoice: "EXAVITQu4vr4xnSDxMaL",
          elevenlabsModel: "eleven_v3_conversational",
        });
        yield* tts
          .speak({ text: "ElevenLabs from the phone." })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
        return [prefs, yield* tts.getAvailableTtsInfo] as const;
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-prefs-")));

      assert.deepStrictEqual(saved, {
        ttsProvider: "deepgram",
        elevenlabsModel: "eleven_v4_turbo",
        elevenlabsVoice: "SAz9YHcvj6GT2YYXdXww",
        deepgramVoice: "aura-2-luna-en",
        customVoiceId: "",
        customVoiceName: "",
        stability: 0.5,
        similarityBoost: 0.75,
        style: 0.15,
        speed: 1,
        useSpeakerBoost: true,
      });
      assert.deepStrictEqual(info.preferences, {
        ttsProvider: "elevenlabs",
        elevenlabsModel: "eleven_v3_conversational",
        elevenlabsVoice: "EXAVITQu4vr4xnSDxMaL",
        deepgramVoice: "aura-2-luna-en",
        customVoiceId: "",
        customVoiceName: "",
        stability: 0.5,
        similarityBoost: 0.75,
        style: 0.15,
        speed: 1,
        useSpeakerBoost: true,
      });
      assert.strictEqual(info.defaultProvider, "elevenlabs");
      const [dgUrl] = upstream.mock.calls[0]!;
      assert.strictEqual(
        String(dgUrl),
        "https://api.deepgram.com/v1/speak?model=aura-2-luna-en&encoding=mp3",
      );
      const [elUrl, elInit] = upstream.mock.calls[1]!;
      assert.include(String(elUrl), "/text-to-speech/EXAVITQu4vr4xnSDxMaL/stream?");
      assert.strictEqual(JSON.parse(String(elInit?.body)).model_id, "eleven_v3_conversational");
    }),
  );

  it.effect(
    "persists, validates/clamps, and forwards custom ElevenLabs voice_settings and customVoiceId override",
    () =>
      Effect.gen(function* () {
        const upstream = vi.fn<typeof fetch>(async () => mp3Response(new Uint8Array([1, 2])));

        const prefs = yield* Effect.gen(function* () {
          const tts = yield* VoiceTtsService.VoiceTtsService;
          yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key" });
          const saved = yield* tts.saveTtsPreferences({
            elevenlabsVoice: "SAz9YHcvj6GT2YYXdXww",
            customVoiceId: "MyCustomLibraryVoice1234",
            stability: 1.8, // clamps to 1.0
            similarityBoost: -0.5, // clamps to 0.0
            style: 0.42,
            speed: 1.15,
            useSpeakerBoost: false,
          });
          yield* tts
            .speak({ text: "Custom tuned ElevenLabs voice." })
            .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream));
          return saved;
        }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-tuning-")));

        assert.strictEqual(prefs.customVoiceId, "MyCustomLibraryVoice1234");
        assert.strictEqual(prefs.stability, 1);
        assert.strictEqual(prefs.similarityBoost, 0);
        assert.strictEqual(prefs.style, 0.42);
        assert.strictEqual(prefs.speed, 1.15);
        assert.strictEqual(prefs.useSpeakerBoost, false);

        const [url, init] = upstream.mock.calls[0]!;
        assert.strictEqual(
          String(url),
          "https://api.elevenlabs.io/v1/text-to-speech/MyCustomLibraryVoice1234/stream?output_format=mp3_44100_64",
        );
        assert.deepStrictEqual(JSON.parse(String(init?.body)).voice_settings, {
          stability: 1,
          similarity_boost: 0,
          style: 0.42,
          speed: 1.15,
          use_speaker_boost: false,
        });
      }),
  );

  it.effect("server browser preference disables server TTS for auto requests", () =>
    Effect.gen(function* () {
      const upstream = vi.fn<typeof fetch>(async () => mp3Response(new Uint8Array([1])));
      const error = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key" });
        yield* tts.saveTtsPreferences({ ttsProvider: "browser" });
        return yield* tts
          .speak({ text: "Hello." })
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-browser-")));

      assert.strictEqual(error._tag, "VoiceTtsUnavailableError");
      assert.strictEqual(upstream.mock.calls.length, 0);
    }),
  );

  it.effect("merges ElevenLabs and Deepgram keys in one owner-only secrets file", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tts = yield* VoiceTtsService.VoiceTtsService;
      const secretsPath = path.join(config.stateDir, "mattr-voice-secrets.json");

      yield* tts.saveDeepgramApiKey("dg-key");
      const status = yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key" });
      assert.strictEqual(status.deepgramConfigured, true);
      assert.strictEqual(status.deepgramAvailable, true);
      assert.strictEqual(status.elevenlabsConfigured, true);
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(secretsPath)), {
        deepgramApiKey: "dg-key",
        elevenlabsApiKey: "xi-key",
      });
      assert.strictEqual((yield* fs.stat(secretsPath)).mode & 0o777, 0o600);

      yield* tts.saveCredentials({ elevenlabsApiKey: "" });
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(secretsPath)), {
        deepgramApiKey: "dg-key",
      });
    }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-secrets-"))),
  );

  it.effect("keeps speech-to-text on Deepgram even when only ElevenLabs is configured", () =>
    Effect.gen(function* () {
      const upstream = vi.fn<typeof fetch>(async () => Response.json({}));
      const error = yield* Effect.gen(function* () {
        const tts = yield* VoiceTtsService.VoiceTtsService;
        yield* tts.saveCredentials({ elevenlabsApiKey: "xi-key" });
        return yield* tts
          .transcribeDeepgram(new Uint8Array([0x52, 0x49, 0x46, 0x46]), "en")
          .pipe(Effect.provideService(FetchHttpClient.Fetch, upstream), Effect.flip);
      }).pipe(Effect.provide(makeTtsTestLayer("matter-voice-el-stt-")));

      if (!DEEPGRAM_ENV_KEY) {
        assert.strictEqual(error._tag, "VoiceTtsUnavailableError");
      }
      assert.isFalse(upstream.mock.calls.some(([url]) => String(url).includes("elevenlabs")));
    }),
  );
});

describe("voiceAssistantFluxWs", () => {
  it("parses Deepgram Flux Connected, TurnInfo, and Error events", () => {
    assert.deepStrictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({ type: "Connected", request_id: "req-flux-1", sequence_id: 0 }),
      ),
      { type: "Connected", request_id: "req-flux-1" },
    );

    assert.deepStrictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({
          type: "TurnInfo",
          event: "StartOfTurn",
          turn_index: 0,
          transcript: "",
        }),
      ),
      { type: "TurnInfo", event: "StartOfTurn", transcript: "", turn_index: 0 },
    );

    assert.deepStrictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({
          type: "TurnInfo",
          event: "Update",
          turn_index: 0,
          transcript: "open the auth",
        }),
      ),
      { type: "TurnInfo", event: "Update", transcript: "open the auth", turn_index: 0 },
    );

    assert.deepStrictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({
          type: "TurnInfo",
          event: "EndOfTurn",
          turn_index: 0,
          transcript: "open the auth thread",
          end_of_turn_confidence: 0.91,
        }),
      ),
      {
        type: "TurnInfo",
        event: "EndOfTurn",
        transcript: "open the auth thread",
        turn_index: 0,
        end_of_turn_confidence: 0.91,
      },
    );

    assert.deepStrictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({ type: "FatalError", description: "quota exceeded" }),
      ),
      { type: "Error", description: "quota exceeded" },
    );

    assert.strictEqual(VoiceAssistantFluxWs.parseDeepgramFluxEvent("not-json"), null);
    assert.strictEqual(
      VoiceAssistantFluxWs.parseDeepgramFluxEvent(
        JSON.stringify({ type: "TurnInfo", event: "UnknownEvent", transcript: "hi" }),
      ),
      null,
    );
  });

  const makeAuthLayers = (options: {
    readonly authorized: boolean;
    readonly scopes?: ReadonlyArray<
      typeof AuthOrchestrationOperateScope | typeof AuthOrchestrationReadScope
    >;
  }) =>
    Layer.mergeAll(
      Layer.succeed(EnvironmentAuth.EnvironmentAuth, {
        authenticateWebSocketUpgrade: () =>
          options.authorized
            ? Effect.succeed({
                sessionId: AuthSessionId.make("sess-flux-test"),
                subject: "test-user",
                method: "bearer-access-token" as const,
                scopes: options.scopes ?? [AuthOrchestrationOperateScope],
              })
            : Effect.fail(new EnvironmentAuth.ServerAuthMissingCredentialError({})),
      } as unknown as EnvironmentAuth.EnvironmentAuth["Service"]),
      Layer.succeed(SessionStore.SessionStore, {
        awaitInvalidation: () => Effect.never,
      } as unknown as SessionStore.SessionStore["Service"]),
    );

  it.live("closes with 4401 deepgram_not_configured when no Deepgram API key is set", () =>
    Effect.gen(function* () {
      const route = VoiceAssistantFluxWs.makeVoiceAssistantFluxRoute({
        resolveDeepgramApiKey: () => Effect.succeed(null),
      });
      yield* Layer.build(HttpRouter.serve(route, { disableLogger: true, disableListenLog: true }));
      const server = yield* HttpServer.HttpServer;
      const address = server.address as NetAddress.InetAddress;
      const host = address._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
      const wsUrl = `ws://${host}:${address.port}${VoiceAssistantFluxWs.VOICE_ASSISTANT_FLUX_WS_PATH}`;

      const closed = yield* Effect.promise(
        () =>
          new Promise<{ readonly code: number; readonly reason: string }>((resolve, reject) => {
            const ws = new WebSocket(wsUrl);
            ws.addEventListener("close", (event) => {
              resolve({ code: event.code, reason: event.reason });
            });
            ws.addEventListener("error", () => {
              reject(new Error("Unexpected WebSocket error before close"));
            });
          }),
      );

      assert.strictEqual(closed.code, VoiceAssistantFluxWs.FLUX_NOT_CONFIGURED_CLOSE_CODE);
      assert.strictEqual(closed.reason, "deepgram_not_configured");
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeHttpServer.layerTest, makeAuthLayers({ authorized: true }))),
    ),
  );

  it("rejects unauthenticated and read-only WebSocket upgrades before upgrading", async () => {
    const unauth = HttpRouter.toWebHandler(
      VoiceAssistantFluxWs.makeVoiceAssistantFluxRoute({
        resolveDeepgramApiKey: () => Effect.succeed("dg-test-key"),
      }).pipe(Layer.provideMerge(makeAuthLayers({ authorized: false }))),
    );
    try {
      const res401 = await unauth.handler(
        new Request(`http://localhost${VoiceAssistantFluxWs.VOICE_ASSISTANT_FLUX_WS_PATH}`, {
          headers: { upgrade: "websocket" },
        }),
      );
      assert.strictEqual(res401.status, 401);
    } finally {
      await unauth.dispose();
    }

    const readOnly = HttpRouter.toWebHandler(
      VoiceAssistantFluxWs.makeVoiceAssistantFluxRoute({
        resolveDeepgramApiKey: () => Effect.succeed("dg-test-key"),
      }).pipe(
        Layer.provideMerge(
          makeAuthLayers({
            authorized: true,
            scopes: [AuthOrchestrationReadScope],
          }),
        ),
      ),
    );
    try {
      const res403 = await readOnly.handler(
        new Request(`http://localhost${VoiceAssistantFluxWs.VOICE_ASSISTANT_FLUX_WS_PATH}`, {
          headers: { upgrade: "websocket" },
        }),
      );
      assert.strictEqual(res403.status, 403);
    } finally {
      await readOnly.dispose();
    }
  });

  it.effect("holds Flux finals through silence and merges only resumed speech", () =>
    Effect.gen(function* () {
      const frames = yield* Queue.unbounded<string>();
      const received: VoiceAssistantFluxWs.DeepgramFluxEvent[] = [];
      const upstream = Socket.make({
        reader: Effect.succeed({
          pull: Queue.take(frames).pipe(Effect.map((frame) => [frame] as const)),
          upgrade: () => Effect.void,
        }),
        writer: Effect.succeed({ write: () => Effect.void, writeAll: () => Effect.void }),
      });
      const client = Socket.make({
        reader: Effect.succeed({ pull: Effect.never, upgrade: () => Effect.void }),
        writer: Effect.succeed({
          write: (frame) =>
            Effect.sync(() => {
              const parsed = VoiceAssistantFluxWs.parseDeepgramFluxEvent(String(frame));
              if (parsed) received.push(parsed);
            }),
          writeAll: () => Effect.void,
        }),
      });
      yield* VoiceAssistantFluxWs.runVoiceAssistantFluxProxy(client, upstream, {
        endpointPreset: "balanced",
      }).pipe(Effect.forkChild);
      const send = (event: VoiceAssistantFluxWs.DeepgramFluxTurnEventKind, transcript: string) =>
        Queue.offer(frames, JSON.stringify({ type: "TurnInfo", event, transcript }));
      const question = "Hey. Can you hear me?";
      yield* send("Update", "");
      yield* send("Update", "Hey");
      yield* send("StartOfTurn", "Hey. Can");
      yield* send("Update", question);
      yield* send("EagerEndOfTurn", question);
      yield* send("EndOfTurn", question);
      yield* TestClock.adjust(80);
      yield* send("Update", "");
      yield* send("Update", "");
      yield* TestClock.adjust(219);
      assert.strictEqual(received.length, 5);
      yield* TestClock.adjust(1);
      assert.deepStrictEqual(received.slice(5), [
        { type: "TurnInfo", event: "EndOfTurn", transcript: question },
      ]);

      received.length = 0;
      yield* send("EndOfTurn", question);
      yield* TestClock.adjust(80);
      yield* send("Update", "actually wait");
      yield* send("Update", "  ");
      yield* TestClock.adjust(300);
      const merged = question + " actually wait";
      assert.deepStrictEqual(received, [{ type: "TurnInfo", event: "Update", transcript: merged }]);
      yield* send("EndOfTurn", "actually wait");
      yield* TestClock.adjust(300);
      assert.deepStrictEqual(received.slice(1), [
        { type: "TurnInfo", event: "EndOfTurn", transcript: merged },
      ]);

      received.length = 0;
      yield* send("EndOfTurn", "I was wondering");
      yield* TestClock.adjust(80);
      yield* send("Update", "");
      yield* TestClock.adjust(1619);
      assert.deepStrictEqual(received, []);
      yield* TestClock.adjust(1);
      assert.deepStrictEqual(received, [
        { type: "TurnInfo", event: "EndOfTurn", transcript: "I was wondering" },
      ]);
    }),
  );

  it.live("proxies binary PCM to upstream Flux WS and forwards TurnInfo events back", () =>
    Effect.gen(function* () {
      let receivedAuthHeader: string | undefined;
      const receivedBinaryLengths: Array<number> = [];
      const upstreamClosed = Promise.withResolvers<void>();

      const mockUpstreamRoute = HttpRouter.add(
        "GET",
        "/v2/listen",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          receivedAuthHeader = request.headers.authorization;
          const socket = yield* request.upgrade;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const writer = yield* socket.writer;
              const { pull } = yield* socket.reader;
              yield* writer.write(JSON.stringify({ type: "Connected", request_id: "mock-dg-1" }));
              const frames = yield* pull;
              for (const frame of frames) {
                if (frame instanceof Uint8Array) {
                  receivedBinaryLengths.push(frame.byteLength);
                }
              }
              yield* writer.write(
                JSON.stringify({
                  type: "TurnInfo",
                  event: "StartOfTurn",
                  turn_index: 0,
                  transcript: "",
                }),
              );
              yield* writer.write(
                JSON.stringify({
                  type: "TurnInfo",
                  event: "Update",
                  turn_index: 0,
                  transcript: "check build",
                }),
              );
              yield* writer.write(
                JSON.stringify({
                  type: "TurnInfo",
                  event: "EndOfTurn",
                  turn_index: 0,
                  transcript: "check build status",
                  end_of_turn_confidence: 0.94,
                }),
              );
              // Wait until client disconnects so we verify cleanup.
              while (true) {
                yield* pull;
              }
            }),
          ).pipe(Effect.ensuring(Effect.sync(() => upstreamClosed.resolve())), Effect.ignoreCause);
          return HttpServerResponse.empty();
        }),
      );

      yield* Layer.build(
        HttpRouter.serve(mockUpstreamRoute, { disableLogger: true, disableListenLog: true }),
      );
      const upstreamServer = yield* HttpServer.HttpServer;
      const upstreamAddress = upstreamServer.address as NetAddress.InetAddress;
      const upstreamHost = upstreamAddress._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
      const upstreamUrl = `ws://${upstreamHost}:${upstreamAddress.port}/v2/listen`;

      const proxyRoute = VoiceAssistantFluxWs.makeVoiceAssistantFluxRoute(
        { resolveDeepgramApiKey: () => Effect.succeed("dg-secret-token") },
        { upstreamUrl },
      );
      const proxyContext = yield* Layer.build(
        HttpRouter.serve(proxyRoute, { disableLogger: true, disableListenLog: true }).pipe(
          Layer.provideMerge(Layer.fresh(NodeHttpServer.layerTest)),
        ),
      );
      const proxyServer = Context.get(proxyContext, HttpServer.HttpServer);
      const proxyAddress = proxyServer.address as NetAddress.InetAddress;
      const proxyHost = proxyAddress._tag === "InetAddressV6" ? "[::1]" : "127.0.0.1";
      const proxyUrl = `ws://${proxyHost}:${proxyAddress.port}${VoiceAssistantFluxWs.VOICE_ASSISTANT_FLUX_WS_PATH}`;

      const events = yield* Effect.promise(
        () =>
          new Promise<Array<VoiceAssistantFluxWs.DeepgramFluxEvent>>((resolve, reject) => {
            const received: Array<VoiceAssistantFluxWs.DeepgramFluxEvent> = [];
            const ws = new WebSocket(proxyUrl);
            ws.addEventListener("open", () => {
              ws.send(new Uint8Array(2560));
            });
            ws.addEventListener("message", (event) => {
              const parsed = VoiceAssistantFluxWs.parseDeepgramFluxEvent(String(event.data));
              if (parsed) received.push(parsed);
              if (parsed?.type === "TurnInfo" && parsed.event === "EndOfTurn") {
                ws.close(1000);
                resolve(received);
              }
            });
            ws.addEventListener("error", () => {
              reject(new Error("Proxy WebSocket error"));
            });
          }),
      );

      yield* Effect.promise(() => upstreamClosed.promise);

      assert.strictEqual(receivedAuthHeader, "Token dg-secret-token");
      assert.deepStrictEqual(receivedBinaryLengths, [2560]);
      assert.deepStrictEqual(events, [
        { type: "Connected", request_id: "mock-dg-1" },
        { type: "TurnInfo", event: "StartOfTurn", transcript: "", turn_index: 0 },
        { type: "TurnInfo", event: "Update", transcript: "check build", turn_index: 0 },
        {
          type: "TurnInfo",
          event: "EndOfTurn",
          transcript: "check build status",
          turn_index: 0,
          end_of_turn_confidence: 0.94,
        },
      ]);
    }).pipe(
      Effect.scoped,
      Effect.provide(Layer.merge(NodeHttpServer.layerTest, makeAuthLayers({ authorized: true }))),
    ),
  );
});

describe("VoiceTtsService saved keys", () => {
  it.effect("keeps both of two keys saved at once", () =>
    Effect.gen(function* () {
      const tts = yield* VoiceTtsService.VoiceTtsService;
      yield* Effect.all(
        [
          tts.saveCredentials({ deepgramApiKey: "dg" }),
          tts.saveCredentials({ elevenlabsApiKey: "xi" }),
        ],
        { concurrency: "unbounded" },
      );
      const status = yield* tts.getCredentialsStatus;
      assert.isTrue(status.deepgramConfigured && status.elevenlabsConfigured);
    }).pipe(Effect.provide(makeTtsTestLayer("voice-two-keys-"))),
  );
});
