import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

// Public build config shared by standalone builds, ship-local and Live UI.
export const BUILD_ENV = {
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  T3CODE_DESKTOP_UPDATE_REPOSITORY: "current/matter",
  T3CODE_CLERK_PUBLISHABLE_KEY: "pk_test_YmFsYW5jZWQtc3R1cmdlb24tNTMwOS5jbGVyay5hY2NvdW50cy5kZXYk",
  T3CODE_CLERK_JWT_TEMPLATE: "t3-relay",
  T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: "xOFMMJnk7c6kfL78",
  T3CODE_RELAY_URL: "https://connect.christopherdahl.dev",
};

// loadRepoEnv normalizes aliases. Keep a custom relay and its Clerk deployment together,
// even if the checkout configured only part of one. An empty variable counts as unset.
export function connectBuildEnv(env) {
  return env.T3CODE_RELAY_URL?.trim() ||
    env.T3CODE_CLERK_PUBLISHABLE_KEY?.trim() ||
    env.T3CODE_CLERK_JWT_TEMPLATE?.trim() ||
    env.T3CODE_CLERK_CLI_OAUTH_CLIENT_ID?.trim()
    ? env
    : BUILD_ENV;
}

/** The Node version of a checkout, for mise. Upstream bumps it in package.json, which CI reads too. */
export const nodeSpec = (checkout) =>
  `node@${JSON.parse(NodeFS.readFileSync(NodePath.join(checkout, "package.json"), "utf8")).engines.node}`;
