import { assert, describe, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings as ServerSettingsType,
} from "@t3tools/contracts/settings";
import { buildRuntimeInstructions } from "@t3tools/provider-core/server/runtimeInstructions";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as MatterDelegationInstructions from "./MatterDelegationInstructions.ts";
import {
  buildMatterDelegationInstructions,
  matterDelegationPool,
  matterDelegationExcludes,
  matterDelegationNeedsOptIn,
} from "./matterDelegationPolicy.ts";

const claudeMain = ProviderInstanceId.make("claudeAgent");
const claudeAlt = ProviderInstanceId.make("claude-alt");
const antigravity = ProviderInstanceId.make("antigravity");

const provider = (
  instanceId: ProviderInstanceId,
  overrides: Partial<ServerProvider> = {},
): ServerProvider => ({
  instanceId,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
  ...overrides,
});

const on = { mattrMultiProviderDelegation: true, mattrDelegationBalanceByPace: true };

const now = Date.parse("2026-12-31T00:00:00.000Z");

describe("Matter delegation policy", () => {
  it("lists ready instances in the pool and keeps excluded ones out", () => {
    const pool = matterDelegationPool(
      [
        provider(claudeMain),
        provider(claudeAlt),
        provider(antigravity),
        provider(ProviderInstanceId.make("codex"), { enabled: false }),
        provider(ProviderInstanceId.make("cursor"), { auth: { status: "unauthenticated" } }),
        provider(ProviderInstanceId.make("grok"), { installed: false }),
        provider(ProviderInstanceId.make("pi"), { status: "error" }),
      ],
      { ...DEFAULT_SERVER_SETTINGS, mattrDelegationExcludedInstanceIds: [claudeAlt] },
    );
    assert.deepEqual(pool, { pool: [claudeMain, antigravity], excluded: [claudeAlt] });
  });

  it("writes a short block naming the pool and the excluded instances", () => {
    const text = buildMatterDelegationInstructions(on, {
      pool: [claudeMain, antigravity],
      excluded: [claudeAlt],
    });
    assert.match(text, /^<matter_delegation>\n/);
    assert.match(text, /\n<\/matter_delegation>$/);
    assert.include(text, "`orchestrator_capabilities` first");
    assert.include(text, "`delegate_task`");
    assert.include(text, "`delegationRank`");
    assert.notInclude(text, "leftPercent");
    assert.include(text, "- Pool: claudeAgent, antigravity");
    assert.include(text, "- Never delegate to: claude-alt");
    assert.include(text, "overrides this block");
    assert.isBelow(new TextEncoder().encode(text).length, 1500);
  });

  it("spreads by usage left instead of pace while pace balancing is off", () => {
    const text = buildMatterDelegationInstructions(
      { ...on, mattrDelegationBalanceByPace: false },
      { pool: [claudeMain, antigravity], excluded: [] },
    );
    assert.include(text, "`usage.windows[].leftPercent`");
    assert.notInclude(text, "delegationRank");
  });

  it("leaves out the never line when nothing is excluded", () => {
    const text = buildMatterDelegationInstructions(on, {
      pool: [claudeMain, antigravity],
      excluded: [],
    });
    assert.notInclude(text, "Never delegate to");
  });

  it("costs nothing while off or with fewer than two instances", () => {
    assert.equal(
      buildMatterDelegationInstructions(
        { ...on, mattrMultiProviderDelegation: false },
        { pool: [claudeMain, antigravity], excluded: [] },
      ),
      "",
    );
    assert.equal(buildMatterDelegationInstructions(on, { pool: [claudeMain], excluded: [] }), "");
  });

  it("leaves accounts billed per use out until the user allows them", () => {
    const apiId = ProviderInstanceId.make("codex-api");
    const api = provider(apiId, { auth: { status: "authenticated", type: "apiKey" } });
    const providers = [provider(claudeMain), api];
    const settings = DEFAULT_SERVER_SETTINGS;
    assert.deepEqual(matterDelegationPool(providers, settings), {
      pool: [claudeMain],
      excluded: [apiId],
    });
    assert.isTrue(matterDelegationNeedsOptIn(settings, api, claudeMain, now));
    // A chat already running on the account can start children on it.
    assert.isFalse(matterDelegationNeedsOptIn(settings, api, apiId, now));
    for (const allowed of [
      { ...settings, mattrDelegationAllowPayPerUse: true },
      { ...settings, mattrDelegationAllowedPayPerUseInstanceIds: [apiId] },
    ]) {
      assert.isFalse(matterDelegationNeedsOptIn(allowed, api, claudeMain, now));
      assert.deepEqual(matterDelegationPool(providers, allowed).pool, [claudeMain, apiId]);
    }
  });

  it("refuses an account past its included usage until the user ticks it", () => {
    const copilotId = ProviderInstanceId.make("githubCopilot");
    const copilot = (usedPercent: number) =>
      provider(copilotId, {
        usageLimits: {
          checkedAt: "2026-12-31T00:00:00.000Z",
          windows: [
            { id: "premium", kind: "monthly", label: "Monthly", usedPercent, overageAllowed: true },
          ],
        },
      });
    // An install that keeps pay-per-use accounts allowed has not agreed to paid overage.
    const settings = { ...DEFAULT_SERVER_SETTINGS, mattrDelegationAllowPayPerUse: true };
    for (const install of [settings, DEFAULT_SERVER_SETTINGS]) {
      assert.isFalse(matterDelegationNeedsOptIn(install, copilot(99), claudeMain, now));
      assert.isTrue(matterDelegationNeedsOptIn(install, copilot(100), claudeMain, now));
      assert.isFalse(matterDelegationNeedsOptIn(install, copilot(100), copilotId, now));
      const ticked = { ...install, mattrDelegationAllowedPayPerUseInstanceIds: [copilotId] };
      assert.isFalse(matterDelegationNeedsOptIn(ticked, copilot(100), claudeMain, now));
    }
    // The session's pool outlives the month, so it stays listed there.
    assert.include(
      matterDelegationPool([provider(claudeMain), copilot(100)], settings).pool,
      copilotId,
    );
  });

  it("applies exclusions only while delegation is on", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      mattrDelegationExcludedInstanceIds: [claudeAlt],
    };
    assert.isTrue(matterDelegationExcludes(settings, claudeAlt));
    assert.isFalse(
      matterDelegationExcludes({ ...settings, mattrMultiProviderDelegation: false }, claudeAlt),
    );
  });
});

describe("MatterDelegationInstructions", () => {
  const firstMatching = (predicate: (text: string) => boolean) =>
    Effect.gen(function* () {
      const service = yield* MatterDelegationInstructions.MatterDelegationInstructions;
      const text = yield* service.changes.pipe(Stream.filter(predicate), Stream.runHead);
      return Option.getOrThrow(text);
    });

  it.effect("follows settings and provider changes into new sessions' instructions", () =>
    Effect.gen(function* () {
      const providerChanges = yield* Queue.unbounded<ReadonlyArray<ServerProvider>>();
      const settingsChanges = yield* Queue.unbounded<ServerSettingsType>();
      const dependencies = Layer.mergeAll(
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
          subscribeChanges: Effect.succeed(Stream.fromQueue(settingsChanges)),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed([provider(claudeMain)]),
          streamChanges: Stream.fromQueue(providerChanges),
        }),
      );

      yield* Effect.gen(function* () {
        const session = () => buildRuntimeInstructions({ harness: "Claude Code" });
        yield* firstMatching((text) => text === "");
        assert.notInclude(session(), "<matter_delegation>");

        yield* Queue.offer(providerChanges, [
          provider(claudeMain),
          provider(claudeAlt),
          provider(antigravity),
        ]);
        yield* firstMatching((text) => text.includes("claude-alt"));
        assert.include(session(), "- Pool: claudeAgent, claude-alt, antigravity");

        const excluding = {
          ...DEFAULT_SERVER_SETTINGS,
          mattrDelegationExcludedInstanceIds: [claudeAlt],
        };
        yield* Queue.offer(settingsChanges, excluding);
        yield* firstMatching((text) => text.includes("Never delegate to"));
        assert.include(session(), "- Pool: claudeAgent, antigravity");
        assert.include(session(), "- Never delegate to: claude-alt");

        yield* Queue.offer(settingsChanges, { ...excluding, mattrMultiProviderDelegation: false });
        yield* firstMatching((text) => text === "");
        assert.notInclude(session(), "<matter_delegation>");
      }).pipe(Effect.provide(MatterDelegationInstructions.layer.pipe(Layer.provide(dependencies))));

      assert.notInclude(
        buildRuntimeInstructions({ harness: "Claude Code" }),
        "<matter_delegation>",
      );
    }),
  );
});
