import type {
  MatterBotGmailAccess as AccessRequest,
  MatterBotGmailDiscovery,
  MatterBotGmailState,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";

export type { MatterBotGmailState };
export type MatterBotGmailAccess = AccessRequest["mode"];
export type MatterBotGmailAccount = MatterBotGmailState["accounts"][number];

export const MATTER_BOT_GMAIL_ACCESS: ReadonlyArray<MatterBotGmailAccess> = [
  "off",
  "read",
  "draft",
  "send",
];

const BASE = "/api/mattr/bot-gmail";
const post = (config: MatterApiConfig, suffix: string, body: unknown) =>
  matterApiRequest<MatterBotGmailState>(config, BASE + suffix, { method: "POST", body });

/** Gmail accounts signed in to Aside on the host, and what each bot may do in them. */
export const matterBotGmailApi = {
  state: (config: MatterApiConfig) => matterApiRequest<MatterBotGmailState>(config, BASE),
  /** Asks Aside which Gmail accounts are signed in. Only on demand: it wakes Aside. */
  discover: (config: MatterApiConfig) =>
    matterApiRequest<MatterBotGmailDiscovery>(config, `${BASE}/discover`, {
      method: "POST",
      body: {},
    }).then((r) => r.emails),
  connect: (config: MatterApiConfig, email: string) => post(config, "/connect", { email }),
  disconnect: (config: MatterApiConfig, email: string) => post(config, "/disconnect", { email }),
  setAccess: (config: MatterApiConfig, email: string, botId: string, mode: MatterBotGmailAccess) =>
    post(config, "/access", { email, botId, mode }),
};

export function gmailAccess(account: MatterBotGmailAccount, botId: string): MatterBotGmailAccess {
  return account.grants.find((grant) => grant.botId === botId)?.mode ?? "off";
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
