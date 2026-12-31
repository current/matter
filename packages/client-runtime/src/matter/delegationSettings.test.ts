import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  DEFAULT_SERVER_SETTINGS,
  MAX_MATTER_DELEGATION_PER_ACCOUNT,
} from "@t3tools/contracts/settings";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  isInMatterDelegationPool,
  isPayPerUseProvider,
  MATTER_DELEGATION_CAP_CHOICES,
  matterDelegationPoolPatch,
  matterSwitchableAccounts,
  withMatterAccountSwitchable,
} from "./delegationSettings.ts";

const id = (value: string) => ProviderInstanceId.make(value);
const driver = (value: string) => ProviderDriverKind.make(value);

describe("delegation pool", () => {
  const account = (instanceId: string, overrides: Partial<ServerProvider>): ServerProvider => ({
    instanceId: id(instanceId),
    driver: driver("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", type: "max" },
    checkedAt: "2026-12-31T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  });
  const paid = account("api", { auth: { status: "authenticated", type: "apiKey" } });
  const plan = account("plan", {});

  it("leaves an account billed per use out until it is ticked", () => {
    const settings = DEFAULT_SERVER_SETTINGS;
    expect(isInMatterDelegationPool(settings, plan)).toBe(true);
    expect(isInMatterDelegationPool(settings, paid)).toBe(false);
    const ticked = { ...settings, ...matterDelegationPoolPatch(settings, paid, true) };
    expect(isInMatterDelegationPool(ticked, paid)).toBe(true);
    const unticked = { ...ticked, ...matterDelegationPoolPatch(ticked, paid, false) };
    expect(isInMatterDelegationPool(unticked, paid)).toBe(false);
    const again = { ...unticked, ...matterDelegationPoolPatch(unticked, paid, true) };
    expect(isInMatterDelegationPool(again, paid)).toBe(true);
  });

  it("takes an account past its included usage out until it is ticked or refills", () => {
    const now = Date.parse("2026-12-31T00:00:00.000Z");
    const later = Date.parse("2027-01-02T00:00:00.000Z");
    const copilot = account("githubCopilot", {
      driver: driver("githubCopilot"),
      usageLimits: {
        checkedAt: "2026-12-31T00:00:00.000Z",
        windows: [
          {
            id: "premium_interactions",
            kind: "monthly",
            label: "Monthly",
            usedPercent: 100,
            overageAllowed: true,
            resetsAt: "2027-01-01T00:00:00.000Z",
          },
        ],
      },
    });
    expect(isPayPerUseProvider(copilot, now)).toBe(true);
    expect(isPayPerUseProvider(copilot, later)).toBe(false);
    for (const settings of [
      DEFAULT_SERVER_SETTINGS,
      { ...DEFAULT_SERVER_SETTINGS, mattrDelegationAllowPayPerUse: true },
    ]) {
      expect(isInMatterDelegationPool(settings, copilot, now)).toBe(false);
      expect(isInMatterDelegationPool(settings, copilot, later)).toBe(true);
      const ticked = { ...settings, ...matterDelegationPoolPatch(settings, copilot, true, now) };
      expect(isInMatterDelegationPool(ticked, copilot, now)).toBe(true);
      // Unticking also takes back what the tick let account switching and predictions spend.
      const unticked = { ...ticked, ...matterDelegationPoolPatch(ticked, copilot, false, now) };
      expect(isInMatterDelegationPool(unticked, copilot, now)).toBe(false);
      expect(unticked.mattrDelegationAllowedPayPerUseInstanceIds).toEqual([]);
    }
  });

  it("keeps it in where the install already allowed it", () => {
    const settings = { ...DEFAULT_SERVER_SETTINGS, mattrDelegationAllowPayPerUse: true };
    expect(isInMatterDelegationPool(settings, paid)).toBe(true);
    // Servers without the opt-in list never get it.
    expect(matterDelegationPoolPatch(settings, paid, true)).toEqual({
      mattrDelegationExcludedInstanceIds: [],
    });
  });
});

describe("matterSwitchableAccounts", () => {
  it("lists the instances the machine's own settings enable", () => {
    const providers = [
      { instanceId: id("claudeAgent") },
      { instanceId: id("claude-alt") },
      { instanceId: id("codex") },
      { instanceId: id("cursor") },
    ];
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [id("claude-alt")]: { driver: driver("claudeAgent") },
        [id("codex")]: { driver: driver("codex"), enabled: false },
      },
      // A project turning an instance on doesn't put it in the machine's pool.
      projectSettingsOverrides: {
        [ProjectId.make("p1")]: { providerInstances: { [id("cursor")]: { enabled: true } } },
      },
    };
    expect(
      matterSwitchableAccounts(providers, settings).map((provider) => provider.instanceId),
    ).toEqual(["claudeAgent", "claude-alt"]);
  });
});

describe("withMatterAccountSwitchable", () => {
  it("adds an id once when it is kept out and drops it when let in", () => {
    const alt = id("claude-alt");
    const codex = id("codex");
    expect(withMatterAccountSwitchable([], alt, false)).toEqual([alt]);
    expect(withMatterAccountSwitchable([alt], alt, false)).toEqual([alt]);
    expect(withMatterAccountSwitchable([alt, codex], alt, true)).toEqual([codex]);
    expect(withMatterAccountSwitchable([codex], alt, true)).toEqual([codex]);
  });
});

describe("MATTER_DELEGATION_CAP_CHOICES", () => {
  it("runs from one to the maximum, then no limit", () => {
    expect(MATTER_DELEGATION_CAP_CHOICES[0]).toBe(1);
    expect(MATTER_DELEGATION_CAP_CHOICES.at(-2)).toBe(MAX_MATTER_DELEGATION_PER_ACCOUNT);
    expect(MATTER_DELEGATION_CAP_CHOICES.at(-1)).toBe(0);
    expect(MATTER_DELEGATION_CAP_CHOICES).toHaveLength(MAX_MATTER_DELEGATION_PER_ACCOUNT + 1);
  });
});
