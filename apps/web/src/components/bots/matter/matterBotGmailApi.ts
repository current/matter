import type {
  MatterBotGmailAccess as AccessRequest,
  MatterBotGmailDiscovery,
  MatterBotGmailState,
} from "@t3tools/contracts/matterBotGmail";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

export type { MatterBotGmailDiscovery, MatterBotGmailState };
export type MatterBotGmailAccess = AccessRequest["mode"];
export type MatterBotGmailAccount = MatterBotGmailState["accounts"][number];

const levels: ReadonlyArray<MatterBotGmailAccess> = ["off", "read", "draft", "send"];

export function gmailAccessLevels(maxMode: MatterBotGmailAccount["maxMode"]) {
  return levels.slice(0, levels.indexOf(maxMode ?? "read") + 1);
}

const BASE = "/api/mattr/bot-gmail";
const post = (config: MatterApiConfig, suffix: string, body: unknown) =>
  matterApiRequest<MatterBotGmailState>(config, BASE + suffix, { method: "POST", body });

export const matterBotGmailApi = {
  state: (config: MatterApiConfig) => matterApiRequest<MatterBotGmailState>(config, BASE),
  discover: (config: MatterApiConfig) =>
    matterApiRequest<MatterBotGmailDiscovery>(config, `${BASE}/discover`, {
      method: "POST",
      body: {},
    }),
  connect: (config: MatterApiConfig, email: string, source: string) =>
    post(config, "/connect", { email, source }),
  disconnect: (config: MatterApiConfig, email: string) => post(config, "/disconnect", { email }),
  setAccess: (config: MatterApiConfig, email: string, botId: string, mode: MatterBotGmailAccess) =>
    post(config, "/access", { email, botId, mode }),
};

export function gmailAccess(account: MatterBotGmailAccount, botId: string): MatterBotGmailAccess {
  if (!account.connector || (account.botId !== undefined && account.botId !== botId)) return "off";
  const grant = account.grants.find((grant) => grant.botId === botId);
  if (!grant) return "off";
  const maxMode = account.maxMode ?? "read";
  return levels.indexOf(grant.mode) > levels.indexOf(maxMode) ? maxMode : grant.mode;
}

const isMatterApiError = Schema.is(MatterApiError);

/**
 * The host's error code: one of disabled, forbidden, not_found, sign_in, unavailable, storage,
 * invalid_request; `missing_route` for a host from before Gmail access; null for anything else.
 */
export function gmailErrorCode(error: unknown): string | null {
  if (!isMatterApiError(error)) return null;
  // A 404 without a JSON code is the route itself missing, not an account or bot gone.
  if (error.status === 404 && error.code === "http_404") return "missing_route";
  return error.code;
}
