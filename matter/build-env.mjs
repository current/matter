import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

// Public build config shared by ship-local, live-main and Live UI.
export const BUILD_ENV = {
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  T3CODE_DESKTOP_UPDATE_REPOSITORY: "current/matter",
};

const CONNECT_KEYS = [
  "T3CODE_RELAY_URL",
  "T3CODE_CLERK_PUBLISHABLE_KEY",
  "T3CODE_CLERK_JWT_TEMPLATE",
  "T3CODE_CLERK_CLI_OAUTH_CLIENT_ID",
];

// T3 Code's own service, which upstream's `.env.example` and workflows name.
const isT3Relay = (url) => /^https?:\/\/([^/]*\.)?t3\.codes\.?([:/]|$)/i.test(url);

/**
 * Matter's page host (infra/share), where shared artifacts open. Publishing needs a Matter account,
 * so a build without Connect carries none.
 */
const SHARE_KEY = "MATTER_SHARE_URL";

/**
 * The Matter Connect config a build carries: all four values, or none. Matter ships without Connect
 * until it has a deployment of its own, and never signs anyone in to T3 Code's.
 */
export function connectBuildEnv(env) {
  const values = CONNECT_KEYS.map((key) => [key, env[key]?.trim() ?? ""]);
  return values.every(([, value]) => value) && !isT3Relay(env.T3CODE_RELAY_URL.trim())
    ? {
        ...Object.fromEntries(values),
        ...(env[SHARE_KEY]?.trim() ? { [SHARE_KEY]: env[SHARE_KEY].trim() } : {}),
      }
    : {};
}

/** The maintainer's own Connect deployment, for builds made on this machine. Never committed. */
export function localConnectEnv(
  file = NodePath.join(NodeOS.homedir(), ".antimatter", "connect.env"),
) {
  if (!NodeFS.existsSync(file)) return {};
  if (NodeFS.statSync(file).mode & 0o077)
    throw new Error(`${file} can be read by other users. Run: chmod 600 ${file}`);
  const env = connectBuildEnv(NodeUtil.parseEnv(NodeFS.readFileSync(file, "utf8")));
  if (!Object.keys(env).length)
    throw new Error(
      `${file} needs ${CONNECT_KEYS.join(", ")}, and the relay can't be T3 Code's. Delete the file to build without Matter Connect.`,
    );
  return env;
}

/** The Node version of a checkout, for mise. Upstream bumps it in package.json, which CI reads too. */
export const nodeSpec = (checkout) =>
  `node@${JSON.parse(NodeFS.readFileSync(NodePath.join(checkout, "package.json"), "utf8")).engines.node}`;
