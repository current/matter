import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import type { HostPowerSnapshot } from "@t3tools/contracts/background";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import {
  CLAUDE_CLOUD_ADDON_ID,
  type TrackedClaudeCloudSession,
} from "@t3tools/contracts/matterClaudeCloud";
import type { Project } from "@t3tools/contracts/project";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as AddonConfigService from "../bots/AddonConfigService.ts";
import * as ServerConfig from "../config.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ClaudeCloudRunner from "./ClaudeCloudRunner.ts";
import * as ClaudeCloudService from "./ClaudeCloudService.ts";

const ROOT = "/repo/matter";
const PROJECT = ProjectId.make("project:matter");
const CLOUD_ID = "cse_01ABCDEFGH1234";

interface Call {
  readonly kind: "exec" | "pty";
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly answers?: ReadonlyArray<{ readonly when: RegExp; readonly send: string }>;
  readonly stdin?: string;
}

/** What the fake `claude` and `git` answer; reset before each test. */
let scenario: {
  calls: Array<Call>;
  loggedIn: boolean;
  remote: string;
  ptyOutput: string;
  followUp: string;
};

beforeEach(() => {
  scenario = {
    calls: [],
    loggedIn: true,
    remote: "git@github.com:current/matter.git",
    ptyOutput: `Starting cloud session…\n\u001b[1mhttps://claude.ai/code/${CLOUD_ID}\u001b[0m\n`,
    followUp: JSON.stringify({ ok: true, session_id: CLOUD_ID, result: "All 412 tests pass." }),
  };
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-should-be-stripped";
  process.env.ANTHROPIC_AUTH_TOKEN = "token-should-be-stripped";
});

afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_AUTH_TOKEN;
});

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "", timedOut: false });
const failed = (stderr: string) => ({ exitCode: 1, stdout: "", stderr, timedOut: false });

const fakeExec = (call: Call) => {
  const args = call.args.join(" ");
  if (call.command === "git") {
    if (args === "remote get-url origin") return ok(`${scenario.remote}\n`);
    if (args === "rev-parse --abbrev-ref HEAD") return ok("main\n");
    if (args.startsWith("rev-parse --abbrev-ref --symbolic-full-name")) return ok("origin/main\n");
    if (args.startsWith("rev-list --count")) return ok("0\n");
    if (args === "status --porcelain") return ok("");
    if (args.startsWith("ls-remote")) return ok("abc123\trefs/heads/main\n");
    if (args.startsWith("rev-parse")) return ok("abc123\n");
    return failed(`unexpected git ${args}`);
  }
  if (args === "auth status --json") {
    return ok(
      JSON.stringify(
        scenario.loggedIn
          ? {
              loggedIn: true,
              authMethod: "claude.ai",
              apiProvider: "firstParty",
              email: "owner@example.com",
              planTier: "max_20x",
            }
          : { loggedIn: false },
      ),
    );
  }
  if (call.args.includes("--cloud")) return ok(scenario.followUp);
  return failed(`unexpected claude ${args}`);
};

const layerRunner = Layer.succeed(ClaudeCloudRunner.ClaudeCloudRunner, {
  exec: (input) =>
    Effect.sync(() => {
      const call: Call = { kind: "exec", ...input };
      scenario.calls.push(call);
      return fakeExec(call);
    }),
  runPty: (input) =>
    Effect.sync(() => {
      scenario.calls.push({ kind: "pty", ...input });
      const output = ClaudeCloudRunner.stripAnsi(scenario.ptyOutput);
      return { match: input.match(output), output, exitCode: null, timedOut: false };
    }),
});

const makeDependencies = (
  settings: { readonly fallbackExcludedInstanceIds?: Array<string> } = {},
  managedPolicy?: ManagedPolicySummary,
) =>
  Layer.mergeAll(
    layerRunner,
    ServerSettings.layerTest(
      {
        providerInstances: {
          [ProviderInstanceId.make("claude-alt")]: {
            driver: "claudeAgent",
            displayName: "Claude Alt",
            config: { homePath: "/Users/test/.claude-alt" },
          },
        },
        ...(settings.fallbackExcludedInstanceIds === undefined
          ? {}
          : {
              fallbackExcludedInstanceIds: settings.fallbackExcludedInstanceIds.map((id) =>
                ProviderInstanceId.make(id),
              ),
            }),
      },
      managedPolicy,
    ),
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
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-claude-cloud-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const layerDependencies = makeDependencies();

const onPower = (patch: Partial<HostPowerSnapshot>) =>
  Layer.mock(BackgroundPolicy.BackgroundPolicy)({
    snapshot: Effect.succeed({
      leases: [],
      activeForegroundLeaseCount: 0,
      activeScopeKeys: [],
      shouldRunOpportunisticWork: true,
      updatedAt: DateTime.makeUnsafe(0),
      hostPower: {
        source: "electron-main",
        idle: "false",
        idleSeconds: 0,
        locked: "false",
        suspended: false,
        onBattery: "false",
        lowPowerMode: "unknown",
        thermalState: "nominal",
        stale: false,
        updatedAt: DateTime.makeUnsafe(0),
        ...patch,
      },
    }),
  });

const withWeeklyUsage = (usedPercent: number) =>
  Layer.mock(ProviderRegistry)({
    getProviders: Effect.succeed([
      {
        instanceId: ProviderInstanceId.make("claude-alt"),
        usageLimits: {
          checkedAt: "2026-11-27T00:00:00.000Z",
          windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent }],
        },
      } as unknown as ServerProvider,
    ]),
  });

const configure = (enabled: boolean, config: Record<string, unknown> = {}) =>
  Effect.gen(function* () {
    const addons = yield* AddonConfigService.AddonConfigService;
    yield* addons.setEnabled({ id: CLAUDE_CLOUD_ADDON_ID, enabled });
    if (Object.keys(config).length > 0) yield* addons.updateConfig(CLAUDE_CLOUD_ADDON_ID, config);
  });

const failureOf = <A, R>(effect: Effect.Effect<A, ClaudeCloudService.ClaudeCloudError, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => ({ code: error.code, message: error.message })),
  );

const ALT = ProviderInstanceId.make("claude-alt");

const tracked = (
  overrides: Partial<TrackedClaudeCloudSession> = {},
): TrackedClaudeCloudSession => ({
  id: CLOUD_ID,
  url: `https://claude.ai/code/${CLOUD_ID}`,
  title: "Fix flaky tests",
  promptPreview: "Run the full test suite",
  instanceId: ALT,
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
  ...overrides,
});

/** The file an older Matter kept its launches in. */
const writeTracked = (session: TrackedClaudeCloudSession) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const file = path.join(stateDir, ClaudeCloudService.CLAUDE_CLOUD_SESSIONS_FILENAME);
    yield* fileSystem.writeFileString(file, JSON.stringify({ version: 1, sessions: [session] }));
    return file;
  });

const threadLaunch = {
  instanceId: ALT,
  cwd: ROOT,
  prompt: "Run the full test suite and fix failures",
  permissionMode: "auto",
};

const claudeCalls = () => scenario.calls.filter((call) => call.command !== "git");

describe("ClaudeCloudService", () => {
  it.effect("does nothing while the add-on is off: no CLI runs, no agent instructions", () =>
    Effect.gen(function* () {
      yield* configure(false);
      const cloud = yield* ClaudeCloudService.make;
      assert.notInclude(buildRuntimeInstructions({ harness: "Claude Code" }), "claude_cloud");
      assert.isFalse(yield* cloud.agentToolsListed);
      const status = yield* cloud.getStatus({ refresh: true });
      assert.isFalse(status.enabled);
      assert.deepStrictEqual(status.accounts, []);
      const launch = yield* failureOf(cloud.launchForThread(threadLaunch));
      assert.strictEqual(launch.code, "addon_disabled");
      assert.include(launch.message, "claude-cloud add-on is disabled");
      assert.strictEqual(
        (yield* failureOf(cloud.sendFollowUp({ sessionId: CLOUD_ID, prompt: "hi" }))).code,
        "addon_disabled",
      );
      assert.strictEqual(
        (yield* failureOf(cloud.prepareAgentLaunch({ projectId: PROJECT }))).code,
        "addon_disabled",
      );
      assert.deepStrictEqual(scenario.calls, []);
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it.effect("stays off under a policy that never allowed it, and says why", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const cloud = yield* ClaudeCloudService.make;
      const detail = "Example Corp's policy does not allow the Claude Cloud provider.";
      assert.deepStrictEqual(yield* cloud.addonStatus, { kind: "error", detail });
      const launch = yield* failureOf(cloud.launchForThread(threadLaunch));
      assert.strictEqual(launch.message, detail);
      assert.isFalse((yield* cloud.getStatus({ refresh: true })).enabled);
      assert.isFalse(yield* cloud.agentToolsListed);
      assert.notInclude(buildRuntimeInstructions({ harness: "Claude Code" }), "claude_cloud");
      assert.deepStrictEqual(scenario.calls, []);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        makeDependencies(
          {},
          {
            organization: "Example Corp",
            lockedSettings: [],
            limits: { providers: { allowedDrivers: [ProviderDriverKind.make("claudeAgent")] } },
          },
        ),
      ),
    ),
  );

  it.effect("adds the delegation note with the user's rules only while agents may delegate", () =>
    Effect.gen(function* () {
      yield* configure(true, {
        agentDelegationMode: "ask",
        delegationRules: "Only test suites over five minutes.",
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const cloud = yield* ClaudeCloudService.make;
          const text = buildRuntimeInstructions({ harness: "Claude Code" });
          assert.include(text, "claude_cloud_launch");
          assert.include(text, "Only test suites over five minutes.");
          assert.include(text, "userApproved: true");
          assert.isTrue(yield* cloud.agentToolsListed);
        }),
      );
      // Closing the service's scope removes its note.
      assert.notInclude(buildRuntimeInstructions({ harness: "Claude Code" }), "claude_cloud");

      yield* configure(true, { agentDelegationMode: "off" });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const cloud = yield* ClaudeCloudService.make;
          assert.notInclude(buildRuntimeInstructions({ harness: "Claude Code" }), "claude_cloud");
          assert.isFalse(yield* cloud.agentToolsListed);
        }),
      );
    }).pipe(Effect.provide(layerDependencies)),
  );

  it.effect("enforces the user's delegation mode and rules for agents", () =>
    Effect.gen(function* () {
      const launch = (input: Partial<ClaudeCloudService.ClaudeCloudAgentLaunch>) =>
        Effect.gen(function* () {
          const cloud = yield* ClaudeCloudService.make;
          return yield* cloud.prepareAgentLaunch({ projectId: PROJECT, ...input });
        }).pipe(Effect.scoped);

      yield* configure(true, { defaultInstanceId: "claude-alt", agentDelegationMode: "off" });
      assert.strictEqual((yield* failureOf(launch({}))).code, "delegation_off");

      yield* configure(true, { agentDelegationMode: "ask" });
      assert.strictEqual((yield* failureOf(launch({}))).code, "approval_required");
      assert.deepStrictEqual(yield* launch({ userApproved: true }), {
        instanceId: ALT,
        runtimeMode: "auto",
      });

      yield* configure(true, { agentDelegationMode: "auto", delegationRules: "Only e2e suites." });
      const missingReason = yield* failureOf(launch({}));
      assert.strictEqual(missingReason.code, "reason_required");
      assert.include(missingReason.message, "Only e2e suites.");
      yield* launch({ reason: "The e2e suite takes 20 minutes locally." });

      yield* configure(true, { permissionLevel: "auto", fullAccess: true });
      const full = yield* launch({ reason: "The e2e suite takes 20 minutes locally." });
      assert.strictEqual(full.runtimeMode, "full-access");
    }).pipe(Effect.provide(layerDependencies)),
  );

  it.effect("launches in a PTY with API keys stripped", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const cloud = yield* ClaudeCloudService.make;
      const launched = yield* cloud.launchForThread({ ...threadLaunch, title: "Fix flaky tests" });
      assert.deepStrictEqual(launched, { sessionId: CLOUD_ID, note: null });

      const pty = scenario.calls.find((call) => call.kind === "pty");
      assert.deepStrictEqual(pty?.args, [
        "-n",
        "Fix flaky tests",
        "--permission-mode",
        "auto",
        "--cloud=Run the full test suite and fix failures",
      ]);
      assert.strictEqual(pty?.cwd, ROOT);
      for (const call of claudeCalls()) {
        assert.isUndefined(call.env.ANTHROPIC_API_KEY);
        assert.isUndefined(call.env.ANTHROPIC_AUTH_TOKEN);
        assert.strictEqual(call.env.CLAUDE_CONFIG_DIR, "/Users/test/.claude-alt");
      }

      scenario.remote = "https://gitlab.com/current/matter.git";
      const elsewhere = yield* failureOf(cloud.launchForThread(threadLaunch));
      assert.strictEqual(elsewhere.code, "not_eligible");
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it.effect("refuses a first message the CLI can't carry before it starts anything", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const cloud = yield* ClaudeCloudService.make;
      const refused = yield* failureOf(
        cloud.launchForThread({ ...threadLaunch, prompt: "é".repeat(70_000) }),
      );
      assert.strictEqual(refused.code, "invalid_request");
      assert.include(refused.message, "137 KB");
      assert.deepStrictEqual(scenario.calls, []);
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it.effect("keeps the runs an older Matter launched", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const file = yield* writeTracked(tracked());
      const cloud = yield* ClaudeCloudService.make;
      assert.strictEqual((yield* cloud.listSessions(PROJECT))[0]?.title, "Fix flaky tests");
      yield* cloud.recordReportedState(CLOUD_ID, "idle");
      const fileSystem = yield* FileSystem.FileSystem;
      assert.strictEqual((yield* fileSystem.stat(file)).mode & 0o777, 0o600);

      // A fresh service, as after a restart, reads the registry back.
      const restarted = yield* ClaudeCloudService.make;
      assert.strictEqual((yield* restarted.listSessions())[0]?.reportedState, "idle");
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it("accepts the folder-trust dialog whichever option the cursor starts on", () => {
    const keysFor = (frame: string) => {
      const output = ClaudeCloudRunner.stripAnsi(frame);
      return ClaudeCloudService.CLAUDE_CLOUD_TRUST_ANSWERS.find((answer) =>
        answer.when.test(output),
      )?.send;
    };

    // Captured from claude 2.1.332 in a folder whose settings declare hooks.
    const hooksDialog =
      "\u001b[2GTrusting\u001b[11Gthis\u001b[16Gfolder\r\r\n\r\r\n" +
      "\u001b[2G\u276f\u001b[4GNo,\u001b[8Gexit\r\r\n" +
      "\u001b[4GYes,\u001b[9GI\u001b[11Gtrust\u001b[17Gthis\u001b[22Gfolder\r\r\n\r\r\n" +
      "\u001b[2GEnter\u001b[8Gto\u001b[11Gconfirm\r\r\n";
    assert.strictEqual(keysFor(hooksDialog), "\u001b[B\r");
    assert.strictEqual(
      keysFor("Do you trust the files in this folder?\n\u276f 1. Yes, proceed\n  2. No, exit\n"),
      "\r",
    );
    assert.isUndefined(keysFor("Starting cloud session\u2026\n"));
  });

  it.effect("reports a signed-out account and a launch that never prints a session", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const cloud = yield* ClaudeCloudService.make;
      scenario.loggedIn = false;
      const signedOut = yield* failureOf(cloud.launchForThread(threadLaunch));
      assert.strictEqual(signedOut.code, "account_not_ready");
      assert.deepStrictEqual(yield* cloud.addonStatus, {
        kind: "auth_required",
        detail: "No Claude instance has a claude.ai login that can run cloud sessions.",
        action: { kind: "sign-in" },
      });

      scenario.loggedIn = true;
      scenario.ptyOutput = "Error: something went wrong\n";
      yield* cloud.getStatus({ refresh: true });
      assert.deepStrictEqual(yield* cloud.addonStatus, { kind: "connected" });
      const noSession = yield* failureOf(cloud.launchForThread(threadLaunch));
      assert.strictEqual(noSession.code, "cli_failed");
      assert.include(noSession.message, "something went wrong");
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it.effect("sends follow-ups with --cloud and JSON output and records the reply", () =>
    Effect.gen(function* () {
      yield* configure(true);
      yield* writeTracked(tracked({ reportedState: "idle" }));
      const cloud = yield* ClaudeCloudService.make;
      const result = yield* cloud.sendFollowUp({
        sessionId: `https://claude.ai/code/${CLOUD_ID}`,
        prompt: "Did they pass?",
      });
      assert.deepStrictEqual(result, { sessionId: CLOUD_ID, reply: "All 412 tests pass." });
      const call = claudeCalls().find((entry) => entry.args.includes("-p"));
      assert.deepStrictEqual(call?.args, ["-p", "--cloud", CLOUD_ID, "--output-format", "json"]);
      assert.strictEqual(call?.stdin, "Did they pass?");
      const [session] = yield* cloud.listSessions();
      // Its chat hears of a run an older Matter launched once, however often it is messaged.
      assert.strictEqual(session?.reportedState, "idle");

      scenario.followUp = JSON.stringify({
        ok: false,
        session_id: CLOUD_ID,
        error: `Session not found: ${CLOUD_ID}`,
      });
      assert.strictEqual(
        (yield* failureOf(cloud.sendFollowUp({ sessionId: CLOUD_ID, prompt: "hi" }))).code,
        "not_found",
      );
      assert.strictEqual(
        (yield* failureOf(cloud.sendFollowUp({ sessionId: "not-a-session", prompt: "hi" }))).code,
        "invalid_request",
      );
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );
});

describe("ClaudeCloudService offload policy", () => {
  it.effect("advises the cloud on battery and returns the advice with status", () =>
    Effect.gen(function* () {
      yield* configure(true, { offloadPolicy: "balanced" });
      const cloud = yield* ClaudeCloudService.make;
      const status = yield* cloud.getStatus({ refresh: true, projectId: PROJECT });
      assert.deepStrictEqual(status.advice, {
        level: "prefer_cloud",
        reasons: ["On battery power"],
      });

      yield* cloud.updateSettings({ offloadPolicy: "off" });
      assert.strictEqual((yield* cloud.getStatus()).advice?.level, "unavailable");
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(onPower({ onBattery: "true" }), withWeeklyUsage(10), layerDependencies),
      ),
    ),
  );

  it.effect("keeps agent launches local near the usage limit unless the user agrees", () =>
    Effect.gen(function* () {
      yield* configure(true, { offloadPolicy: "cloud_first" });
      const cloud = yield* ClaudeCloudService.make;
      const status = yield* cloud.getStatus({ refresh: true });
      assert.deepStrictEqual(status.advice, {
        level: "prefer_local",
        reasons: ["Claude weekly limit 95% used"],
      });
      const launch = (input: Partial<ClaudeCloudService.ClaudeCloudAgentLaunch>) =>
        cloud.prepareAgentLaunch({ projectId: PROJECT, ...input });
      const refused = yield* failureOf(launch({}));
      assert.strictEqual(refused.code, "usage_limit");
      assert.include(refused.message, "Claude weekly limit 95% used");
      yield* launch({ userApproved: true });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.mergeAll(onPower({ onBattery: "true" }), withWeeklyUsage(95), layerDependencies),
      ),
    ),
  );

  it.effect("writes the policy and the older mode together so either client reads the same", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const cloud = yield* ClaudeCloudService.make;
      assert.deepInclude(yield* cloud.updateSettings({ offloadPolicy: "battery_saver" }), {
        offloadPolicy: "battery_saver",
        agentDelegationMode: "auto",
      });
      // An older client re-saving the same mode keeps the finer policy.
      assert.strictEqual(
        (yield* cloud.updateSettings({ agentDelegationMode: "auto" })).offloadPolicy,
        "battery_saver",
      );
      assert.deepInclude(yield* cloud.updateSettings({ agentDelegationMode: "ask" }), {
        offloadPolicy: "ask",
        agentDelegationMode: "ask",
      });
    }).pipe(Effect.scoped, Effect.provide(layerDependencies)),
  );

  it.effect("never picks an excluded account on its own, but uses it when chosen", () =>
    Effect.gen(function* () {
      yield* configure(true);
      const launch = Effect.gen(function* () {
        const cloud = yield* ClaudeCloudService.make;
        return yield* cloud.prepareAgentLaunch({ projectId: PROJECT });
      }).pipe(Effect.scoped);
      const refused = yield* failureOf(launch);
      assert.strictEqual(refused.code, "account_not_ready");
      assert.include(refused.message, "kept out of automatic picks");
      assert.deepStrictEqual(claudeCalls(), []);

      yield* configure(true, { defaultInstanceId: "claude-alt" });
      assert.strictEqual((yield* launch).instanceId, "claude-alt");
    }).pipe(
      Effect.provide(
        makeDependencies({ fallbackExcludedInstanceIds: ["claude-alt", "claudeAgent"] }),
      ),
    ),
  );
});

describe("findLaunchedSessionId", () => {
  it("prefers the claude.ai link and falls back to a bare id", () => {
    assert.strictEqual(
      ClaudeCloudService.findLaunchedSessionId(
        "Created session_01XYZ98765 at https://claude.ai/code/cse_0abcdEFGH999",
      ),
      "cse_0abcdEFGH999",
    );
    assert.strictEqual(
      ClaudeCloudService.findLaunchedSessionId("Cloud session session_01XYZ98765 started"),
      "session_01XYZ98765",
    );
    assert.isNull(ClaudeCloudService.findLaunchedSessionId("Quick safety check: trust?"));
  });
});
