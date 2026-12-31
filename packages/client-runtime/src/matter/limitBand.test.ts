import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { deriveMatterLimitBand } from "./limitBand.ts";

const now = Date.parse("2026-09-03T12:00:00.000Z");
const OPUS = "claude-opus-5-5";
const FABLE = "claude-fable-5-2";
const selection = { instanceId: ProviderInstanceId.make("claudeAgent"), model: OPUS };

const weekly = (usedPercent: number, extra: Partial<ServerProviderUsageWindow> = {}) => ({
  id: "seven_day",
  kind: "weekly" as const,
  label: "Weekly",
  usedPercent,
  resetsAt: "2026-09-04T09:00:00.000Z",
  ...extra,
});

const session = (usedPercent: number) => ({
  id: "five_hour",
  kind: "session" as const,
  label: "Session",
  usedPercent,
  resetsAt: "2026-09-03T14:00:00.000Z",
});

const account = (
  id: string,
  windows: ServerProviderUsageWindow[],
  driver = "claudeAgent",
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-09-03T11:00:00.000Z",
  models: (driver === "claudeAgent" ? [OPUS, FABLE] : ["gpt-6.1-sol"]).map((slug, index) => ({
    slug,
    name: slug,
    isCustom: false,
    isDefault: index === 0,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt: "2026-09-03T11:00:00.000Z", windows },
});

const settingsFor = (providers: ServerProvider[], excluded: string[] = []) => ({
  ...DEFAULT_SERVER_SETTINGS,
  fallbackToAvailableAccounts: false,
  fallbackExcludedInstanceIds: excluded.map((id) => ProviderInstanceId.make(id)),
  providerInstances: Object.fromEntries(
    providers.map((entry) => [entry.instanceId, { driver: entry.driver, enabled: true }]),
  ),
});

const band = (
  providers: ServerProvider[],
  options: {
    excluded?: string[];
    model?: string;
    canSwitchTo?: (provider: ServerProvider) => boolean;
  } = {},
) =>
  deriveMatterLimitBand({
    providers,
    selection: { ...selection, model: options.model ?? OPUS },
    settings: settingsFor(providers, options.excluded),
    now,
    ...(options.canSwitchTo ? { canSwitchTo: options.canSwitchTo } : {}),
  });

describe("deriveMatterLimitBand", () => {
  it("stays hidden below 90% and without a selection", () => {
    expect(band([account("claudeAgent", [weekly(89), session(40)])])).toBeNull();
    expect(
      deriveMatterLimitBand({
        providers: [account("claudeAgent", [weekly(99)])],
        selection: null,
        settings: undefined,
        now,
      }),
    ).toBeNull();
  });

  it("names the tightest window at 90% and over", () => {
    const result = band([account("claudeAgent", [session(91), weekly(96)])]);
    expect(result).toMatchObject({ blocked: false, target: null, window: { id: "seven_day" } });
  });

  it("names the exhausted window when the account is blocked", () => {
    const result = band([account("claudeAgent", [session(100), weekly(99)])]);
    expect(result).toMatchObject({ blocked: true, window: { id: "five_hour" } });
  });

  it("warns without blocking when the account may go over its limit", () => {
    const result = band([account("claudeAgent", [weekly(100, { overageAllowed: true })])]);
    expect(result).toMatchObject({ blocked: false, window: { id: "seven_day" } });
  });

  it("offers an account in overage only once the current one is blocked", () => {
    const overage = account("claude-alt-2", [weekly(100, { overageAllowed: true })]);
    expect(band([account("claudeAgent", [weekly(96)]), overage])?.target).toBeNull();
    expect(band([account("claudeAgent", [weekly(100)]), overage])?.target).toEqual({
      ...selection,
      instanceId: "claude-alt-2",
    });
  });

  it("ignores windows that already reset", () => {
    expect(
      band([account("claudeAgent", [weekly(100, { resetsAt: "2026-09-03T11:00:00.000Z" })])]),
    ).toBeNull();
  });

  it("counts model-scoped windows only for their model", () => {
    const fable = weekly(97, { id: "seven_day_fable", label: "Weekly · Fable", modelIds: [FABLE] });
    const providers = [account("claudeAgent", [weekly(30), fable])];
    expect(band(providers)).toBeNull();
    expect(band(providers, { model: FABLE })).toMatchObject({
      window: { id: "seven_day_fable" },
    });
  });

  it("offers the same driver first even with automatic fallback off", () => {
    const result = band([
      account("claudeAgent", [weekly(96)]),
      account("codex", [weekly(0)], "codex"),
      account("claude-alt-2", [weekly(50)]),
    ]);
    expect(result?.target).toEqual({ ...selection, instanceId: "claude-alt-2" });
  });

  it("never offers an excluded account", () => {
    const result = band(
      [
        account("claudeAgent", [weekly(96)]),
        account("claude-alt", [weekly(0)]),
        account("codex", [weekly(10)], "codex"),
      ],
      { excluded: ["claude-alt"] },
    );
    expect(result?.target).toEqual({ instanceId: "codex", model: "gpt-6.1-sol" });
  });

  it("offers no switch onto an account that is itself near its limit", () => {
    const result = band([
      account("claudeAgent", [weekly(96)]),
      account("claude-alt-2", [weekly(92)]),
    ]);
    expect(result).toMatchObject({ target: null, window: { id: "seven_day" } });
  });

  it("drops a target the composer can't switch to", () => {
    const result = band(
      [account("claudeAgent", [weekly(96)]), account("codex", [weekly(0)], "codex")],
      { canSwitchTo: (provider) => provider.driver === "claudeAgent" },
    );
    expect(result).toMatchObject({ target: null });
  });
});
