import {
  DEFAULT_SERVER_SETTINGS,
  MAX_MATTER_DELEGATION_PER_ACCOUNT,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  MATTER_DELEGATION_CAP_CHOICES,
  matterSwitchableAccounts,
  withMatterAccountSwitchable,
} from "./delegationSettings.ts";

const id = (value: string) => ProviderInstanceId.make(value);
const driver = (value: string) => ProviderDriverKind.make(value);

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
