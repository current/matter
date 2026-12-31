import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, beforeEach, describe, it } from "@effect/vitest";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import type { Project } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Etag from "effect/http/Etag";
import * as HttpPlatform from "effect/http/HttpPlatform";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AddonConfigService from "../bots/AddonConfigService.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ClaudeCloudRunner from "./ClaudeCloudRunner.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "./ClaudeCloudSessionsApi.ts";
import { layerClaudeCloudRoutes } from "./claudeCloudHttp.ts";

const PROJECT = ProjectId.make("project:matter");
const ROOT = "/repo/matter";
const ALT_CONFIG_DIR = "/Users/example/.claude-alt";
const DEFAULT_INSTANCE = ProviderInstanceId.make("claudeAgent");
const ALT_INSTANCE = ProviderInstanceId.make("claude-alt");
const ALT_SERVICE = "Claude Code-credentials-465abecf";
const DEFAULT_SERVICE = "Claude Code-credentials";
const KEYCHAIN_ACCOUNT = "synthetic-user";

interface RecordedExec {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
}

interface RecordedHttp {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly anthropicVersion: string | undefined;
  readonly anthropicBeta: string | undefined;
  readonly organizationUuid: string | undefined;
  readonly body: unknown;
}

type HttpResponder = (request: {
  readonly method: string;
  readonly url: string;
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
}) => Effect.Effect<{ readonly status: number; readonly body: unknown }>;

let state: {
  execCalls: Array<RecordedExec>;
  httpCalls: Array<RecordedHttp>;
  keychain: Record<string, Array<{ readonly exitCode: number; readonly stdout: string }>>;
  keychainReads: Record<string, number>;
  accountLoggedIn: Record<string, boolean>;
  httpResponder: HttpResponder;
};

const makeTokenPayload = (token: string, expiresAt: number, asHex = false) => {
  const json = JSON.stringify({
    claudeAiOauth: { accessToken: token, expiresAt },
  });
  return asHex ? Buffer.from(json, "utf8").toString("hex") : json;
};

const makeRemoteSessionApi = (overrides: Record<string, unknown> = {}) => ({
  id: "session_01SYNTH000001",
  title: "Synthetic cloud run",
  session_status: "idle",
  status_bucket: "idle",
  unread: false,
  connection_status: "disconnected",
  environment_kind: "anthropic_cloud",
  origin: "cli",
  created_at: "2026-11-20T10:00:00.000Z",
  updated_at: "2026-11-20T12:00:00.000Z",
  configured_model: "claude-opus-5-5",
  post_turn_summary: {
    status_category: "completed",
    status_detail: "Finished synthetic checks",
    recent_action: "Ran checks",
    needs_action: null,
  },
  external_metadata: {
    current_branches: { "": "claude/synthetic-branch" },
    context_usage: { used_tokens: 1200, max_tokens: 200000 },
  },
  session_context: {
    sources: [{ type: "git_repository", url: "https://github.com/acme/widget.git" }],
    cwd: "",
    model: "claude-opus-5-5",
    permission_mode: "auto",
  },
  ...overrides,
});

const FAR_FUTURE_MS = 4_000_000_000_000;

beforeEach(() => {
  state = {
    execCalls: [],
    httpCalls: [],
    keychain: {
      [DEFAULT_SERVICE]: [
        { exitCode: 0, stdout: makeTokenPayload("tok-default-1", FAR_FUTURE_MS) },
      ],
      [ALT_SERVICE]: [{ exitCode: 0, stdout: makeTokenPayload("tok-alt-1", FAR_FUTURE_MS, true) }],
    },
    keychainReads: {},
    accountLoggedIn: { default: true, alt: true },
    httpResponder: () => Effect.succeed({ status: 200, body: { data: [], has_more: false } }),
  };
});

const okExec = (stdout: string) => ({ exitCode: 0, stdout, stderr: "", timedOut: false });
const failExec = (stderr: string) => ({ exitCode: 1, stdout: "", stderr, timedOut: false });

const layerFakeRunner = Layer.succeed(ClaudeCloudRunner.ClaudeCloudRunner, {
  exec: (input) =>
    Effect.sync(() => {
      state.execCalls.push({
        command: input.command,
        args: input.args,
        cwd: input.cwd,
        env: input.env,
      });
      if (input.command === "security") {
        const serviceIndex = input.args.indexOf("-s");
        const service = serviceIndex >= 0 ? (input.args[serviceIndex + 1] ?? "") : "";
        const accountIndex = input.args.indexOf("-a");
        // Entries keyed `service#account` match only that account; plain keys match any.
        const accountKey =
          accountIndex >= 0 ? `${service}#${input.args[accountIndex + 1] ?? ""}` : undefined;
        const count = state.keychainReads[service] ?? 0;
        state.keychainReads[service] = count + 1;
        const responses =
          (accountKey === undefined ? undefined : state.keychain[accountKey]) ??
          state.keychain[service];
        if (!responses || responses.length === 0) {
          return failExec("item not found");
        }
        const entry = responses[Math.min(count, responses.length - 1)]!;
        return { exitCode: entry.exitCode, stdout: entry.stdout, stderr: "", timedOut: false };
      }
      if (input.command === "git") {
        const args = input.args.join(" ");
        if (args === "remote get-url origin") return okExec("git@github.com:acme/widget.git\n");
        if (args === "rev-parse --abbrev-ref HEAD") return okExec("main\n");
        if (args.startsWith("rev-parse --abbrev-ref --symbolic-full-name")) {
          return okExec("origin/main\n");
        }
        if (args.startsWith("rev-list --count")) return okExec("0\n");
        if (args === "status --porcelain") return okExec("");
        return failExec(`unexpected git ${args}`);
      }
      const args = input.args.join(" ");
      if (args === "auth status --json") {
        const isAlt = input.env.CLAUDE_CONFIG_DIR === ALT_CONFIG_DIR;
        const loggedIn = isAlt ? state.accountLoggedIn.alt : state.accountLoggedIn.default;
        return okExec(
          JSON.stringify(
            loggedIn
              ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" }
              : { loggedIn: false },
          ),
        );
      }
      return failExec(`unexpected command ${input.command} ${args}`);
    }),
  runPty: (input) =>
    Effect.sync(() => {
      const output = "https://claude.ai/code/session_01TRACKED0001\n";
      return { match: input.match(output), output, exitCode: null, timedOut: false };
    }),
});

const layerFakeHttpClient = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) =>
    Effect.gen(function* () {
      const parsedUrl = new URL(request.url);
      for (const [key, value] of request.urlParams) {
        parsedUrl.searchParams.append(
          key,
          Redacted.isRedacted(value) ? Redacted.value(value) : value,
        );
      }
      const headers = request.headers as Readonly<Record<string, string>>;
      state.httpCalls.push({
        method: request.method,
        url: parsedUrl.toString(),
        authorization: headers.authorization,
        anthropicVersion: headers["anthropic-version"],
        anthropicBeta: headers["anthropic-beta"],
        organizationUuid: headers["x-organization-uuid"],
        body:
          request.body._tag === "Uint8Array"
            ? JSON.parse(new TextDecoder().decode(request.body.body))
            : undefined,
      });
      const result = yield* state.httpResponder({
        method: request.method,
        url: parsedUrl.toString(),
        pathname: parsedUrl.pathname,
        searchParams: parsedUrl.searchParams,
        headers,
      });
      const webResponse = new Response(JSON.stringify(result.body), {
        status: result.status,
        headers: { "content-type": "application/json" },
      });
      return HttpClientResponse.fromWeb(request, webResponse);
    }),
  ),
);

const makeBaseLayer = (homeDir: string, platform: NodeJS.Platform = "darwin") =>
  Layer.mergeAll(
    layerFakeRunner,
    layerFakeHttpClient,
    ServerSettings.layerTest({
      providerInstances: {
        [DEFAULT_INSTANCE]: {
          driver: "claudeAgent",
          displayName: "Claude Default",
          config: {},
        },
        [ALT_INSTANCE]: {
          driver: "claudeAgent",
          displayName: "Claude Alt",
          config: { homePath: ALT_CONFIG_DIR },
        },
      },
    }),
    Layer.mock(ProjectService.ProjectService)({
      getById: (projectId) =>
        Effect.succeed(
          projectId === PROJECT
            ? Option.some({ id: PROJECT, workspaceRoot: ROOT } as unknown as Project)
            : Option.none(),
        ),
    }),
    Layer.mock(ThreadManagementService.ThreadManagementService)({}),
  ).pipe(
    Layer.provideMerge(AddonConfigService.layer),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-claude-sessions-api-" }),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    Layer.provideMerge(Layer.succeed(HostProcess.Platform, platform)),
    Layer.provideMerge(Layer.succeed(HostProcess.HomeDirectory, homeDir)),
    Layer.provideMerge(Layer.succeed(HostProcess.Environment, { USER: KEYCHAIN_ACCOUNT })),
  );

const enableAddon = Effect.gen(function* () {
  const addons = yield* AddonConfigService.AddonConfigService;
  yield* addons.setEnabled({ id: CLAUDE_CLOUD_ADDON_ID, enabled: true });
});

const makeLayerWithServices = (homeDir: string) => {
  const base = makeBaseLayer(homeDir);
  const cloudLayer = Layer.effect(
    ClaudeCloudService.ClaudeCloudService,
    ClaudeCloudService.make,
  ).pipe(Layer.provideMerge(base));
  return Layer.effect(
    ClaudeCloudSessionsApi.ClaudeCloudSessionsApi,
    ClaudeCloudSessionsApi.make,
  ).pipe(Layer.provideMerge(cloudLayer));
};

describe("ClaudeCloudSessionsApi", () => {
  it.effect("derives macOS Keychain service names from configDir", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* ClaudeCloudSessionsApi.claudeKeychainServiceName(undefined),
        DEFAULT_SERVICE,
      );
      assert.strictEqual(
        yield* ClaudeCloudSessionsApi.claudeKeychainServiceName(ALT_CONFIG_DIR),
        ALT_SERVICE,
      );
    }).pipe(Effect.provide(NodeCrypto.layer)),
  );

  it.effect(
    "caches tokens until expiry, sends required headers, re-reads once on 401 and never refreshes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        const fakeHome = path.join(config.stateDir, "fake-home");
        yield* fs.makeDirectory(fakeHome, { recursive: true });
        yield* fs.writeFileString(
          path.join(fakeHome, ".claude.json"),
          JSON.stringify({ oauthAccount: { organizationUuid: "org-synthetic-123" } }),
        );

        yield* Effect.gen(function* () {
          yield* enableAddon;
          state.keychain[DEFAULT_SERVICE] = [
            { exitCode: 0, stdout: makeTokenPayload("tok-default-1", 60_000) },
          ];
          const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
          let authAttempts = 0;

          state.httpResponder = ({ headers }) =>
            Effect.sync(() => {
              if (headers.authorization === "Bearer tok-default-1") {
                authAttempts += 1;
                if (authAttempts === 3) {
                  return { status: 401, body: { error: "unauthorized" } };
                }
              }
              return {
                status: 200,
                body: makeRemoteSessionApi({ id: "session_01CACHE00001" }),
              };
            });

          // Two calls before expiry hit the keychain only once.
          yield* api.getSession({
            sessionId: "session_01CACHE00001",
            instanceId: DEFAULT_INSTANCE,
          });
          yield* api.getSession({
            sessionId: "session_01CACHE00001",
            instanceId: DEFAULT_INSTANCE,
          });
          assert.strictEqual(state.keychainReads[DEFAULT_SERVICE], 1);
          assert.strictEqual(state.httpCalls[0]?.authorization, "Bearer tok-default-1");
          assert.strictEqual(state.httpCalls[0]?.anthropicVersion, "2023-06-01");
          assert.strictEqual(state.httpCalls[0]?.anthropicBeta, "ccr-byoc-2025-07-29");
          assert.strictEqual(state.httpCalls[0]?.organizationUuid, "org-synthetic-123");

          // 401 triggers a single keychain re-read and retries once with the fresh token.
          state.keychain[DEFAULT_SERVICE] = [
            { exitCode: 0, stdout: makeTokenPayload("tok-default-1", 60_000) },
            { exitCode: 0, stdout: makeTokenPayload("tok-default-2", 120_000) },
          ];
          yield* api.getSession({
            sessionId: "session_01CACHE00001",
            instanceId: DEFAULT_INSTANCE,
          });
          assert.strictEqual(state.keychainReads[DEFAULT_SERVICE], 2);
          assert.strictEqual(state.httpCalls.at(-1)?.authorization, "Bearer tok-default-2");

          // Advancing past expiry re-reads once; if still expired, fails with api_unavailable and never leaks the token.
          state.keychain[DEFAULT_SERVICE] = [
            { exitCode: 0, stdout: makeTokenPayload("tok-default-1", 60_000) },
            { exitCode: 0, stdout: makeTokenPayload("tok-default-2", 120_000) },
            { exitCode: 0, stdout: makeTokenPayload("tok-secret-expired-xyz", 100_000) },
          ];
          yield* TestClock.adjust("130 seconds");
          const failure = yield* api
            .getSession({ sessionId: "session_01CACHE00001", instanceId: DEFAULT_INSTANCE })
            .pipe(Effect.flip);
          assert.strictEqual(failure.code, "api_unavailable");
          assert.strictEqual(
            failure.message,
            ClaudeCloudSessionsApi.CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL,
          );
          assert.notInclude(failure.message, "tok-secret-expired-xyz");
          assert.strictEqual(state.keychainReads[DEFAULT_SERVICE], 3);

          // Never calls any refresh endpoint or non-GET method.
          assert.isTrue(state.httpCalls.every((call) => call.method === "GET"));
          assert.isFalse(
            state.httpCalls.some(
              (call) => call.url.includes("oauth") || call.url.includes("refresh"),
            ),
          );

          // If 401 persists after the single re-read, fail cleanly without looping.
          state.keychain[DEFAULT_SERVICE] = [
            { exitCode: 0, stdout: makeTokenPayload("tok-default-valid-ts", FAR_FUTURE_MS) },
          ];
          let readsBefore = state.keychainReads[DEFAULT_SERVICE] ?? 0;
          let callsBefore = state.httpCalls.length;
          state.httpResponder = () => Effect.succeed({ status: 401, body: { error: "revoked" } });
          const revoked = yield* api
            .getSession({ sessionId: "session_01CACHE00001", instanceId: DEFAULT_INSTANCE })
            .pipe(Effect.flip);
          assert.strictEqual(revoked.code, "api_unavailable");
          assert.strictEqual(
            revoked.message,
            ClaudeCloudSessionsApi.CLAUDE_CLOUD_REFRESH_REQUIRED_DETAIL,
          );
          assert.strictEqual((state.keychainReads[DEFAULT_SERVICE] ?? 0) - readsBefore, 2);
          assert.strictEqual(state.httpCalls.length - callsBefore, 2);
        }).pipe(Effect.provide(makeLayerWithServices(fakeHome)));
      }).pipe(
        Effect.scoped,
        Effect.provide(
          ServerConfig.layerTest(process.cwd(), { prefix: "t3-claude-home-setup-" }).pipe(
            Layer.provideMerge(NodeServices.layer),
          ),
        ),
      ),
  );

  it.effect("reads the Keychain item of the CLI's own account and names a missing sign-in", () =>
    Effect.gen(function* () {
      yield* enableAddon;
      // Another writer's same-named item under a different account holds only MCP sign-ins,
      // and an unqualified read finds it first.
      state.keychain[DEFAULT_SERVICE] = [
        { exitCode: 0, stdout: JSON.stringify({ mcpOAuth: { "doop|abc": { accessToken: "" } } }) },
      ];
      state.keychain[`${DEFAULT_SERVICE}#${KEYCHAIN_ACCOUNT}`] = [
        {
          exitCode: 0,
          stdout: JSON.stringify({
            mcpOAuth: {},
            claudeAiOauth: {
              accessToken: "tok-account-1",
              refreshToken: "refresh-synthetic",
              expiresAt: FAR_FUTURE_MS,
              scopes: ["user:inference"],
              subscriptionType: "max",
            },
          }),
        },
        {
          exitCode: 0,
          stdout: JSON.stringify({
            claudeAiOauth: { accessToken: "", refreshToken: "", expiresAt: 0 },
          }),
        },
      ];
      state.httpResponder = () =>
        Effect.succeed({ status: 200, body: makeRemoteSessionApi({ id: "session_01ACCT000001" }) });
      const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;

      yield* api.getSession({ sessionId: "session_01ACCT000001", instanceId: DEFAULT_INSTANCE });
      assert.strictEqual(state.httpCalls[0]?.authorization, "Bearer tok-account-1");
      assert.deepStrictEqual(state.execCalls.find((call) => call.command === "security")?.args, [
        "find-generic-password",
        "-a",
        KEYCHAIN_ACCOUNT,
        "-s",
        DEFAULT_SERVICE,
        "-w",
      ]);

      // A signed-out item says so instead of "could not be parsed".
      state.httpResponder = () => Effect.succeed({ status: 401, body: { error: "revoked" } });
      const failure = yield* api
        .getSession({ sessionId: "session_01ACCT000001", instanceId: DEFAULT_INSTANCE })
        .pipe(Effect.flip);
      assert.strictEqual(failure.message, "Claude is signed out. Run `claude` and sign in again.");
    }).pipe(Effect.scoped, Effect.provide(makeLayerWithServices("/tmp/matter-test-home"))),
  );

  it.effect("reads credentials from .credentials.json off macOS", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const fakeHome = path.join(config.stateDir, "linux-home");
      yield* fs.makeDirectory(path.join(fakeHome, ".claude"), { recursive: true });
      yield* fs.writeFileString(
        path.join(fakeHome, ".claude", ".credentials.json"),
        makeTokenPayload("tok-linux-1", FAR_FUTURE_MS),
      );

      const linuxBase = makeBaseLayer(fakeHome, "linux");
      const linuxCloud = Layer.effect(
        ClaudeCloudService.ClaudeCloudService,
        ClaudeCloudService.make,
      ).pipe(Layer.provideMerge(linuxBase));
      const linuxApi = Layer.effect(
        ClaudeCloudSessionsApi.ClaudeCloudSessionsApi,
        ClaudeCloudSessionsApi.make,
      ).pipe(Layer.provideMerge(linuxCloud));

      state.httpResponder = () =>
        Effect.succeed({
          status: 200,
          body: makeRemoteSessionApi({ id: "session_01LINUX00001" }),
        });

      yield* Effect.gen(function* () {
        yield* enableAddon;
        const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
        const session = yield* api.getSession({
          sessionId: "session_01LINUX00001",
          instanceId: DEFAULT_INSTANCE,
        });
        assert.strictEqual(session.id, "session_01LINUX00001");
        assert.strictEqual(state.httpCalls[0]?.authorization, "Bearer tok-linux-1");
        assert.isFalse(state.execCalls.some((call) => call.command === "security"));
      }).pipe(Effect.provide(linuxApi));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-claude-linux-home-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
  );

  it.effect(
    "excludes bridge sessions, collects per-account problems, merges tracked sessions and sorts newest first",
    () =>
      Effect.gen(function* () {
        yield* enableAddon;
        const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;

        // An older Matter launched one session on the default account.
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        yield* fs.writeFileString(
          path.join(stateDir, ClaudeCloudService.CLAUDE_CLOUD_SESSIONS_FILENAME),
          JSON.stringify({
            version: 1,
            sessions: [
              {
                id: "session_01TRACKED0001",
                url: "https://claude.ai/code/session_01TRACKED0001",
                title: "Tracked task",
                promptPreview: "Synthetic tracked task",
                instanceId: DEFAULT_INSTANCE,
                projectId: PROJECT,
                cwd: ROOT,
                branch: "main",
                createdBy: "user",
                sourceThreadId: null,
                reason: null,
                createdAt: "2026-11-20T10:00:00.000Z",
                lastMessageAt: null,
                lastReplyPreview: null,
                teleportedThreadId: null,
                teleportedWorktreePath: null,
              },
            ],
          }),
        );

        // Alt account returns one valid cloud session, one bridge session (excluded), one archived session.
        // Default account returns one tracked remote session and one newer remote session.
        state.httpResponder = ({ headers }) => {
          if (headers.authorization === "Bearer tok-default-1") {
            return Effect.succeed({
              status: 200,
              body: {
                data: [
                  makeRemoteSessionApi({
                    id: "session_01TRACKED0001",
                    title: "Tracked task (remote title)",
                    updated_at: "2026-11-22T10:00:00.000Z",
                  }),
                  makeRemoteSessionApi({
                    id: "session_01NEWEST00001",
                    title: "Newest remote task",
                    session_status: "running",
                    updated_at: "2026-11-24T15:00:00.000Z",
                  }),
                ],
                has_more: false,
              },
            });
          }
          return Effect.succeed({
            status: 200,
            body: {
              data: [
                makeRemoteSessionApi({
                  id: "session_01BRIDGE00001",
                  title: "Local machine bridge",
                  environment_kind: "bridge",
                  updated_at: "2026-11-25T00:00:00.000Z",
                }),
                makeRemoteSessionApi({
                  id: "session_01ARCHIVED001",
                  title: "Archived session",
                  session_status: "archived",
                  updated_at: "2026-11-23T12:00:00.000Z",
                }),
                makeRemoteSessionApi({
                  id: "session_01ALTCLOUD001",
                  title: "Alt account session",
                  updated_at: "2026-11-21T08:00:00.000Z",
                  post_turn_summary: {
                    status_category: "need_input",
                    status_detail: "Waiting for review",
                    needs_action: "Approve migration",
                  },
                }),
              ],
              has_more: false,
            },
          });
        };

        const active = yield* api.listRemoteSessions();
        assert.deepStrictEqual(active.problems, []);
        assert.deepStrictEqual(
          active.sessions.map((session) => session.id),
          ["session_01NEWEST00001", "session_01TRACKED0001", "session_01ALTCLOUD001"],
        );
        assert.strictEqual(active.sessions[0]?.state, "running");
        assert.strictEqual(active.sessions[1]?.tracked?.id, "session_01TRACKED0001");
        assert.strictEqual(active.sessions[1]?.repository, "acme/widget");
        assert.strictEqual(active.sessions[1]?.branch, "claude/synthetic-branch");
        assert.strictEqual(active.sessions[2]?.state, "needs_input");
        assert.strictEqual(active.sessions[2]?.needsAction, "Approve migration");
        assert.strictEqual(active.sessions[2]?.instanceId, ALT_INSTANCE);

        // Archived sessions appear only when requested.
        const withArchived = yield* api.listRemoteSessions({ includeArchived: true });
        assert.include(
          withArchived.sessions.map((session) => session.id),
          "session_01ARCHIVED001",
        );
        assert.isFalse(
          withArchived.sessions.some((session) => session.id === "session_01BRIDGE00001"),
        );

        // When default account's API fails, it reports a problem and keeps its tracked session.
        state.httpResponder = ({ headers }) => {
          if (headers.authorization === "Bearer tok-default-1") {
            return Effect.succeed({ status: 503, body: { error: "down" } });
          }
          return Effect.succeed({
            status: 200,
            body: {
              data: [
                makeRemoteSessionApi({
                  id: "session_01ALTCLOUD001",
                  updated_at: "2026-11-21T08:00:00.000Z",
                }),
              ],
              has_more: false,
            },
          });
        };

        const degraded = yield* api.listRemoteSessions();
        assert.strictEqual(degraded.problems.length, 1);
        assert.strictEqual(degraded.problems[0]?.instanceId, DEFAULT_INSTANCE);
        assert.isTrue(degraded.sessions.some((session) => session.id === "session_01TRACKED0001"));
        assert.isTrue(degraded.sessions.some((session) => session.id === "session_01ALTCLOUD001"));
      }).pipe(Effect.scoped, Effect.provide(makeLayerWithServices("/tmp/matter-test-home"))),
  );

  it("maps session states in priority order", () => {
    const stateOf = (sessionStatus: string, postTurnSummaryCategory: string | null) =>
      ClaudeCloudSessionsApi.mapClaudeCloudSessionState({ sessionStatus, postTurnSummaryCategory });
    assert.strictEqual(stateOf("archived", "need_input"), "archived");
    assert.strictEqual(stateOf("running", "need_input"), "running");
    assert.strictEqual(stateOf("idle", "need_input"), "needs_input");
    assert.strictEqual(stateOf("idle", "completed"), "idle");
  });

  it.effect("tries a refused change once more with the sign-in stored now", () =>
    Effect.gen(function* () {
      yield* enableAddon;
      const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      const archive = api.setArchived({
        sessionId: "session_01REFUSED0001",
        instanceId: DEFAULT_INSTANCE,
        archived: true,
      });
      const answering = (status: number) => {
        state.httpResponder = () => Effect.succeed({ status, body: {} });
        state.httpCalls.length = 0;
        state.keychainReads[DEFAULT_SERVICE] = 0;
      };
      // An account, a payment or a lock may clear up, so what is owed is still tried later.
      for (const status of [402, 403, 423]) {
        answering(status);
        const error = yield* archive.pipe(Effect.flip);
        assert.strictEqual(error.code, "invalid_request");
        assert.isUndefined(error.refused, String(status));
        assert.strictEqual(state.httpCalls.length, status === 403 ? 2 : 1);
      }
      answering(422);
      assert.isTrue((yield* archive.pipe(Effect.flip)).refused);
    }).pipe(Effect.scoped, Effect.provide(makeLayerWithServices("/tmp/matter-test-home"))),
  );

  it.effect("writes archiving and titles to the session's owner", () =>
    Effect.gen(function* () {
      yield* enableAddon;
      const api = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
      const sessionId = "session_01WRITES00001";
      state.httpResponder = ({ pathname }) =>
        Effect.succeed(
          pathname.endsWith("/unarchive")
            ? { status: 409, body: { error: { message: "not archived" } } }
            : { status: 200, body: makeRemoteSessionApi({ id: sessionId }) },
        );

      yield* api.setArchived({ sessionId, instanceId: DEFAULT_INSTANCE, archived: true });
      // 409 means the session is already where it was asked to go.
      yield* api.setArchived({ sessionId, instanceId: DEFAULT_INSTANCE, archived: false });
      yield* api.renameSession({ sessionId, instanceId: DEFAULT_INSTANCE, title: "Fix the build" });

      const codePath = "https://api.anthropic.com/v1/code/sessions/cse_01WRITES00001";
      const posts = state.httpCalls.filter((call) => call.method === "POST");
      assert.deepStrictEqual(
        posts.map(({ url, body, authorization, anthropicBeta }) => ({
          url,
          body,
          authorization,
          anthropicBeta,
        })),
        ["archive", "unarchive"].map((action) => ({
          url: `${codePath}/${action}`,
          body: {},
          authorization: "Bearer tok-default-1",
          anthropicBeta: undefined,
        })),
      );
      // A title lives on the legacy path, as the CLI's own rename writes it.
      assert.deepStrictEqual(
        state.httpCalls
          .filter((call) => call.method === "PATCH")
          .map((call) => [call.url, call.body]),
        [[`https://api.anthropic.com/v1/sessions/${sessionId}`, { title: "Fix the build" }]],
      );
    }).pipe(Effect.scoped, Effect.provide(makeLayerWithServices("/tmp/matter-test-home"))),
  );

  it.effect("enforces auth scopes and addon enablement on HTTP routes", () =>
    Effect.gen(function* () {
      const fakeHome = "/tmp/matter-http-home";
      let grantedScopes: ReadonlyArray<string> = [AuthOrchestrationReadScope];
      let addonEnabled = false;

      const mockAuthLayer = Layer.mock(EnvironmentAuth.EnvironmentAuth)({
        authenticateHttpRequest: () =>
          Effect.succeed({
            scopes: grantedScopes,
          } as unknown as EnvironmentAuth.AuthenticatedSession),
      });

      const makeHttpLayer = (enabled: boolean) => {
        const base = makeBaseLayer(fakeHome);
        const enableLayer = Layer.effectDiscard(
          Effect.gen(function* () {
            const addons = yield* AddonConfigService.AddonConfigService;
            yield* addons.setEnabled({ id: CLAUDE_CLOUD_ADDON_ID, enabled });
          }),
        ).pipe(Layer.provideMerge(base));
        const cloudLayer = Layer.effect(
          ClaudeCloudService.ClaudeCloudService,
          ClaudeCloudService.make,
        ).pipe(Layer.provideMerge(enableLayer));
        const apiLayer = Layer.effect(
          ClaudeCloudSessionsApi.ClaudeCloudSessionsApi,
          ClaudeCloudSessionsApi.make,
        ).pipe(Layer.provideMerge(cloudLayer));
        return layerClaudeCloudRoutes.pipe(
          Layer.provide(apiLayer),
          Layer.provideMerge(mockAuthLayer),
          Layer.provideMerge(
            HttpPlatform.layer.pipe(
              Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
              Layer.provideMerge(Etag.layerWeak),
            ),
          ),
        );
      };

      state.httpResponder = ({ headers, pathname }) => {
        if (pathname === "/v1/sessions") {
          if (headers.authorization === "Bearer tok-alt-1") {
            return Effect.succeed({
              status: 200,
              body: {
                data: [makeRemoteSessionApi({ id: "session_01UNTRACKED99", title: "From web" })],
                has_more: false,
              },
            });
          }
          return Effect.succeed({ status: 200, body: { data: [], has_more: false } });
        }
        return Effect.succeed({ status: 404, body: {} });
      };

      // 1. Add-on disabled -> 409.
      const disabledWeb = HttpRouter.toWebHandler(makeHttpLayer(addonEnabled), {
        disableLogger: true,
      });
      yield* Effect.ensuring(
        Effect.promise(async () => {
          grantedScopes = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
          const r1 = await disabledWeb.handler(
            new Request("http://127.0.0.1/api/mattr/claude-cloud/remote-sessions"),
          );
          assert.strictEqual(r1.status, 409);
          assert.strictEqual(((await r1.json()) as { error: string }).error, "addon_disabled");
        }),
        Effect.promise(() => disabledWeb.dispose()),
      );

      // 2. Add-on enabled -> read scope lists but can't write.
      addonEnabled = true;
      const enabledWeb = HttpRouter.toWebHandler(makeHttpLayer(addonEnabled), {
        disableLogger: true,
      });
      yield* Effect.ensuring(
        Effect.promise(async () => {
          grantedScopes = [AuthOrchestrationReadScope];
          const listResp = await enabledWeb.handler(
            new Request("http://127.0.0.1/api/mattr/claude-cloud/remote-sessions"),
          );
          assert.strictEqual(listResp.status, 200);
          const listJson = (await listResp.json()) as {
            sessions: ReadonlyArray<{ id: string; instanceId: string }>;
          };
          assert.strictEqual(listJson.sessions.length, 1);
          assert.strictEqual(listJson.sessions[0]?.id, "session_01UNTRACKED99");
          assert.strictEqual(listJson.sessions[0]?.instanceId, ALT_INSTANCE);

          const archive = () =>
            enabledWeb.handler(
              new Request("http://127.0.0.1/api/mattr/claude-cloud/archive", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ sessionId: "session_01UNTRACKED99", archived: true }),
              }),
            );
          assert.strictEqual((await archive()).status, 403);
          assert.isFalse(state.httpCalls.some((call) => call.method === "POST"));
        }),
        Effect.promise(() => enabledWeb.dispose()),
      );
    }).pipe(Effect.scoped),
  );
});
