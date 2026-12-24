import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { afterEach, expect, it, vi } from "vite-plus/test";

import appleAppSiteAssociation from "../web/public/.well-known/apple-app-site-association.json";
import assetLinks from "../web/public/.well-known/assetlinks.json";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({
    APP_VARIANT: process.env.APP_VARIANT,
    T3CODE_IOS_PERSONAL_TEAM: process.env.T3CODE_IOS_PERSONAL_TEAM,
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: process.env.T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID,
    T3CODE_IOS_APPLE_TEAM_ID: process.env.T3CODE_IOS_APPLE_TEAM_ID,
    T3CODE_IOS_VOICE_ACTIVITY: process.env.T3CODE_IOS_VOICE_ACTIVITY,
    T3CODE_RELAY_URL: process.env.T3CODE_RELAY_URL,
    T3CODE_CLERK_PUBLISHABLE_KEY: process.env.T3CODE_CLERK_PUBLISHABLE_KEY,
    T3CODE_CLERK_JWT_TEMPLATE: process.env.T3CODE_CLERK_JWT_TEMPLATE,
    T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: process.env.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID,
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined, env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  // app.config.ts copies the (mocked) env into process.env, so unset keys must be reset explicitly.
  for (const key of [
    "T3CODE_IOS_PERSONAL_TEAM",
    "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID",
    "T3CODE_IOS_APPLE_TEAM_ID",
    "T3CODE_IOS_VOICE_ACTIVITY",
    "T3CODE_RELAY_URL",
    "T3CODE_CLERK_PUBLISHABLE_KEY",
    "T3CODE_CLERK_JWT_TEMPLATE",
    "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
  ]) {
    vi.stubEnv(key, env[key] ?? "");
  }
  return (await import("./app.config.ts")).default;
}

it.each(["prod"])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "com.t3tools.t3code"],
  ["production", "com.t3tools.t3code"],
])("keeps the iOS and Android identifiers for APP_VARIANT=%j", async (value, identifier) => {
  const config = await loadConfig(value);
  expect(config.ios?.bundleIdentifier).toBe(identifier);
  expect(config.android?.package).toBe(identifier);
  // Copied thread links open this app only while app.t3.codes lists it.
  const host = new URL(DEFAULT_HOSTED_APP_URL).host;
  expect(config.ios?.associatedDomains).toContain(`applinks:${host}`);
  expect(appleAppSiteAssociation.applinks.details[0]?.appIDs).toContain(
    `${config.ios?.appleTeamId}.${identifier}`,
  );
  expect(config.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host, pathPrefix: "/threads/" },
  ]);
  expect(assetLinks.map((link) => link.target.package_name)).toContain(identifier);
});

it.each([
  [undefined, "Matter"],
  ["development", "Matter Dev"],
  ["preview", "Matter Preview"],
])("brands APP_VARIANT=%j as %j", async (value, name) => {
  const config = await loadConfig(value);
  expect(config.name).toBe(name);
  expect(config.scheme).toMatch(/^t3code/);
  expect(config.ios?.infoPlist?.NSLocalNetworkUsageDescription).toContain("Matter");
  expect(JSON.stringify(config.ios?.infoPlist)).not.toContain("T3 Code");
  expect(JSON.stringify(config.plugins)).not.toContain("T3 Code");
  expect(config.icon).toContain("assets/nightly/nightly-ios-1024.png");
  expect(config.ios?.icon).toContain("assets/matter/MatterDark.icon");
  expect(config.plugins).toContain("./plugins/withMatterAppIcon.cjs");
});

it("keeps Voice Mode listening and speaking with the screen locked", async () => {
  const config = await loadConfig(undefined);
  const audio = config.plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === "expo-audio",
  );
  expect(audio).toEqual([
    "expo-audio",
    expect.objectContaining({ enableBackgroundPlayback: true, enableBackgroundRecording: true }),
  ]);
  expect(config.ios?.infoPlist?.UIBackgroundModes).toContain("audio");
  expect(config.ios?.infoPlist?.NSSpeechRecognitionUsageDescription).toContain("Matter");
});

it.each([
  [undefined, "com.current.antimatter.mobile"],
  ["development", "com.current.antimatter.mobile.dev"],
  ["preview", "com.current.antimatter.mobile.preview"],
])("signs Personal Team builds for APP_VARIANT=%j without paid capabilities", async (value, id) => {
  const config = await loadConfig(value, {
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
  });
  expect(config.ios?.bundleIdentifier).toBe(id);
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
  expect(config.ios?.icon).toContain("assets/matter/MatterDark.icon");
  expect(config.plugins).toContain("./plugins/withMatterAppIcon.cjs");
  expect(config.ios).not.toHaveProperty("associatedDomains");
  expect(config.ios?.entitlements?.["keychain-access-groups"]).toEqual([
    `$(AppIdentifierPrefix)${id}`,
  ]);
  expect(config.updates?.enabled).toBe(false);
  // First in the list, so its mod runs after expo-notifications adds aps-environment.
  expect(config.plugins?.[0]).toBe("./plugins/withoutIosPersonalTeamCapabilities.cjs");
  expect(
    config.plugins?.filter(
      (plugin) => plugin === "./plugins/withoutIosPersonalTeamCapabilities.cjs",
    ),
  ).toHaveLength(1);
  expect(config.plugins).toContainEqual([
    "./plugins/withVoiceLiveActivity.cjs",
    { extension: true },
  ]);
});

it("asks for your own Apple team on Personal Team builds", async () => {
  await expect(loadConfig(undefined, { T3CODE_IOS_PERSONAL_TEAM: "1" })).rejects.toThrow(
    "T3CODE_IOS_APPLE_TEAM_ID",
  );
});

it("leaves the Live Activity extension out only when asked", async () => {
  const config = await loadConfig("preview", {
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
    T3CODE_IOS_VOICE_ACTIVITY: "0",
  });
  expect(config.plugins).toContainEqual([
    "./plugins/withVoiceLiveActivity.cjs",
    { extension: false },
  ]);
});

it("keeps the paid team and runs the Voice Activity mod after the app icon and Expo mods", async () => {
  const config = await loadConfig(undefined);
  expect(config.ios?.appleTeamId).toBe("ARK85ZXQ4Z");
  expect(config.plugins).not.toContain("./plugins/withoutIosPersonalTeamCapabilities.cjs");
  expect(config.plugins?.slice(0, 3)).toEqual([
    ["./plugins/withVoiceLiveActivity.cjs", { extension: true }],
    "./plugins/withMatterAppIcon.cjs",
    "expo-asset",
  ]);
});

it("honors Personal Team bundle id and team id overrides", async () => {
  const config = await loadConfig(undefined, {
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "com.example.matter",
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
  });
  expect(config.ios?.bundleIdentifier).toBe("com.example.matter");
  expect(config.ios?.appleTeamId).toBe("ABCDE12345");
});

it("rejects an invalid Personal Team bundle id", async () => {
  await expect(
    loadConfig(undefined, {
      T3CODE_IOS_PERSONAL_TEAM: "1",
      T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "nope",
    }),
  ).rejects.toThrow("T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID");
});

it("carries Matter Connect only with a whole deployment that isn't T3 Code's", async () => {
  const deployment = {
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
    T3CODE_RELAY_URL: "https://relay.example.com",
    T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_example",
    T3CODE_CLERK_JWT_TEMPLATE: "relay",
    T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "client",
  };
  const configured = await loadConfig(undefined, deployment);
  expect(configured.extra?.relay).toEqual({ url: "https://relay.example.com" });
  expect(configured.extra?.clerk).toEqual({
    publishableKey: "pk_test_example",
    jwtTemplate: "relay",
  });

  for (const partial of [
    { T3CODE_CLERK_PUBLISHABLE_KEY: "" },
    { T3CODE_RELAY_URL: "https://relay.t3.codes" },
  ]) {
    const off = await loadConfig(undefined, { ...deployment, ...partial });
    expect(off.extra?.relay).toEqual({ url: null });
    expect(off.extra?.clerk).toEqual({ publishableKey: null, jwtTemplate: null });
  }
});

it("leaves upstream's usage widget to Android, where Matter has none of its own", async () => {
  const config = await loadConfig(undefined, {
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
  });
  const plugin = config.plugins?.find(
    (entry) => Array.isArray(entry) && entry[0] === "expo-widgets",
  );
  expect(plugin?.[1]).toMatchObject({ widgets: [{ name: "SubscriptionUsage", ios: null }] });
});

it("blackholes expo-observe and strips Axiom observability traces", async () => {
  const config = await loadConfig(undefined, {
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_APPLE_TEAM_ID: "ABCDE12345",
  });
  expect(config.extra?.eas?.observe?.endpointUrl).toBe("https://observe.invalid");
  expect(config.extra?.observability).toEqual({
    tracesUrl: null,
    tracesDataset: null,
    tracesToken: null,
  });
});
