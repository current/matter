// Public build config shared by standalone builds, ship-local and Live UI.
// Local Connect and iOS signing overrides come from process.env, repo .env.local, or
// ~/.antimatter/build.env (override path with MATTER_BUILD_ENV_FILE).
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const REPO_ROOT = NodePath.resolve(NodeURL.fileURLToPath(import.meta.url), "../..");

const LOCAL_OVERRIDE_KEYS = [
  "T3CODE_CLERK_PUBLISHABLE_KEY",
  "T3CODE_CLERK_JWT_TEMPLATE",
  "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
  "T3CODE_RELAY_URL",
  "T3CODE_IOS_APPLE_TEAM_ID",
  "T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID",
];

function readEnvFile(filePath) {
  try {
    return NodeFS.existsSync(filePath)
      ? NodeUtil.parseEnv(NodeFS.readFileSync(filePath, "utf8"))
      : {};
  } catch {
    return {};
  }
}

function loadLocalBuildOverrides() {
  if (process.env.VITEST) return {};
  const localFile =
    process.env.MATTER_BUILD_ENV_FILE?.trim() ||
    NodePath.join(NodeOS.homedir(), ".antimatter", "build.env");
  const merged = {
    ...readEnvFile(localFile),
    ...readEnvFile(NodePath.join(REPO_ROOT, ".env.local")),
    ...process.env,
  };
  const overrides = {};
  for (const key of LOCAL_OVERRIDE_KEYS) {
    const value = merged[key]?.trim();
    if (value) overrides[key] = value;
  }
  return overrides;
}

export const BUILD_ENV = {
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  T3CODE_DESKTOP_UPDATE_REPOSITORY: "current/matter",
  ...loadLocalBuildOverrides(),
};

// loadRepoEnv normalizes aliases. Keep a custom relay and its Clerk deployment together,
// even if the checkout configured only part of one.
export function connectBuildEnv(env) {
  return env.T3CODE_RELAY_URL !== undefined ||
    env.T3CODE_CLERK_PUBLISHABLE_KEY !== undefined ||
    env.T3CODE_CLERK_JWT_TEMPLATE !== undefined ||
    env.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID !== undefined
    ? env
    : BUILD_ENV;
}
