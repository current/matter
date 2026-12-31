import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { availableAccountSelection, resolveNewThreadModelSelection } from "./usageLimits.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const selection = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-5" };

const account = (id: string, usedPercent: number, driver = "claudeAgent"): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-03T11:00:00.000Z",
  models: [
    {
      slug: driver === "claudeAgent" ? selection.model : "gpt-6.1-sol",
      name: "Model",
      isCustom: false,
      isDefault: true,
      capabilities: null,
    },
  ],
  slashCommands: [],
  skills: [],
  usageLimits: {
    checkedAt: "2026-09-03T11:00:00.000Z",
    windows: [
      {
        id: "five_hour",
        kind: "session",
        label: "Session",
        usedPercent,
        resetsAt: "2026-09-03T14:00:00.000Z",
      },
    ],
  },
});

const limited = account("claudeAgent", 100);

const settingsFor = (providers: ServerProvider[], excluded: string[]) => ({
  ...DEFAULT_SERVER_SETTINGS,
  fallbackToAvailableAccounts: true,
  fallbackExcludedInstanceIds: excluded.map((id) => ProviderInstanceId.make(id)),
  providerInstances: Object.fromEntries(
    providers.map((entry) => [entry.instanceId, { driver: entry.driver, enabled: true }]),
  ),
});

const choose = (others: ServerProvider[], excluded: string[]) => {
  const providers = [limited, ...others];
  const settings = settingsFor(providers, excluded);
  return {
    send: availableAccountSelection({ selection, providers, now, settings }),
    newThread: resolveNewThreadModelSelection({
      defaultSelection: selection,
      fallbackSelection: null,
      providers,
      settings,
      now,
    }),
  };
};

describe("accounts excluded from automatic switching", () => {
  it("skips an excluded account even when it has the most headroom", () => {
    const result = choose(
      [account("claude-alt", 0), account("claude-alt-2", 60), account("codex", 0, "codex")],
      ["claude-alt"],
    );
    expect(result.send).toEqual({ ...selection, instanceId: "claude-alt-2" });
    expect(result.newThread.selection).toEqual({ ...selection, instanceId: "claude-alt-2" });
  });

  it("skips an excluded account on another provider", () => {
    const result = choose([account("claude-alt", 100), account("codex", 0, "codex")], ["codex"]);
    expect(result.send).toBeNull();
  });

  it("falls through like no account having usage when every candidate is excluded", () => {
    const others = [account("claude-alt", 0), account("codex", 0, "codex")];
    const noneLeft = choose(
      others.map((entry) => account(entry.instanceId, 100, entry.driver)),
      [],
    );
    const allExcluded = choose(others, ["claude-alt", "codex"]);
    expect(allExcluded.send).toBeNull();
    expect(allExcluded.send).toEqual(noneLeft.send);
    expect(allExcluded.newThread).toEqual(noneLeft.newThread);
    expect(allExcluded.newThread.selection).toEqual(selection);
  });

  it("moves work off an excluded account that ran out", () => {
    const providers = [account("claude-alt", 100), account("claude-alt-2", 30)];
    const settings = settingsFor(providers, ["claude-alt"]);
    expect(
      availableAccountSelection({
        selection: { ...selection, instanceId: ProviderInstanceId.make("claude-alt") },
        providers,
        now,
        settings,
      }),
    ).toEqual({ ...selection, instanceId: "claude-alt-2" });
  });
});

describe("accounts that may go over their limit", () => {
  const overage = (id: string): ServerProvider => {
    const full = account(id, 100);
    const windows = full.usageLimits!.windows.map((entry) => ({ ...entry, overageAllowed: true }));
    return { ...full, usageLimits: { ...full.usageLimits!, windows } };
  };

  const from = (first: ServerProvider, others: ServerProvider[], excluded: string[] = []) => {
    const providers = [first, ...others];
    const settings = settingsFor(providers, excluded);
    return {
      send: availableAccountSelection({ selection, providers, now, settings }),
      newThread: resolveNewThreadModelSelection({
        defaultSelection: selection,
        fallbackSelection: null,
        providers,
        settings,
        now,
      }).selection,
    };
  };

  it("leaves an account on overage for one with included usage", () => {
    const alt = { ...selection, instanceId: "claude-alt" };
    expect(
      from(overage("claudeAgent"), [overage("claude-alt-2"), account("claude-alt", 95)]),
    ).toEqual({ send: alt, newThread: alt });
  });

  it("stays on overage when no allowed account has included usage", () => {
    const stays = { send: null, newThread: selection };
    expect(from(overage("claudeAgent"), [account("claude-alt", 100)])).toEqual(stays);
    expect(from(overage("claudeAgent"), [overage("claude-alt")])).toEqual(stays);
    expect(from(overage("claudeAgent"), [account("claude-alt", 0)], ["claude-alt"])).toEqual(stays);
  });

  it("keeps an account the user chose for a new chat", () => {
    const providers = [overage("claudeAgent"), account("claude-alt", 0)];
    expect(
      resolveNewThreadModelSelection({
        defaultSelection: selection,
        explicitSelection: selection,
        fallbackSelection: null,
        providers,
        settings: settingsFor(providers, []),
        now,
      }).selection,
    ).toEqual(selection);
  });

  it("takes switched work only after accounts with allowance left", () => {
    expect(choose([overage("claude-alt"), account("claude-alt-2", 90)], []).send).toEqual({
      ...selection,
      instanceId: "claude-alt-2",
    });
  });

  it("spends overage by itself only on an account the user ticked", () => {
    const providers = [limited, overage("claude-alt"), account("claude-alt-2", 100)];
    const settings = settingsFor(providers, []);
    const input = { selection, providers, now };
    const alt = { ...selection, instanceId: ProviderInstanceId.make("claude-alt") };
    // Installs from before the pay-per-use setting have it on, and nobody there was asked.
    const existing = { ...settings, mattrDelegationAllowPayPerUse: true };
    expect(availableAccountSelection({ ...input, settings })).toBeNull();
    expect(availableAccountSelection({ ...input, settings: existing })).toBeNull();
    const ticked = { ...existing, mattrDelegationAllowedPayPerUseInstanceIds: [alt.instanceId] };
    expect(availableAccountSelection({ ...input, settings: ticked })).toEqual(alt);
    // An offer the user presses is their own choice.
    expect(availableAccountSelection({ ...input, settings, offersOverage: true })).toEqual(alt);
  });
});
