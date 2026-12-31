import type {
  MatterBotCalendarAccess as AccessRequest,
  MatterBotCalendarDiscovery,
  MatterBotCalendarState,
} from "@t3tools/contracts/matterBotCalendar";

import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { gmailErrorCode } from "./matterBotGmailApi";

export type { MatterBotCalendarDiscovery, MatterBotCalendarState };
export type MatterBotCalendarAccess = AccessRequest["mode"];
export type MatterBotCalendarAccount = MatterBotCalendarState["accounts"][number];

/** The bot page's Calendar section; a connect card for a calendar opens it. */
export const CALENDAR_TARGET = "bot-calendar";

const BASE = "/api/mattr/bot-calendar";
const post = (config: MatterApiConfig, suffix: string, body: unknown) =>
  matterApiRequest<MatterBotCalendarState>(config, BASE + suffix, { method: "POST", body });

export const matterBotCalendarApi = {
  state: (config: MatterApiConfig) => matterApiRequest<MatterBotCalendarState>(config, BASE),
  discover: (config: MatterApiConfig) =>
    matterApiRequest<MatterBotCalendarDiscovery>(config, `${BASE}/discover`, {
      method: "POST",
      body: {},
    }),
  connect: (config: MatterApiConfig, email: string, source: string) =>
    post(config, "/connect", { email, source }),
  subscribe: (config: MatterApiConfig, url: string, label?: string) =>
    post(config, "/subscribe", { url, ...(label ? { label } : {}) }),
  disconnect: (config: MatterApiConfig, id: string) => post(config, "/disconnect", { id }),
  setAccess: (config: MatterApiConfig, id: string, botId: string, mode: MatterBotCalendarAccess) =>
    post(config, "/access", { id, botId, mode }),
};

export function calendarAccessLevels(
  maxMode: MatterBotCalendarAccount["maxMode"],
): ReadonlyArray<MatterBotCalendarAccess> {
  return maxMode === "add" ? ["off", "read", "add"] : ["off", "read"];
}

export function calendarAccess(
  account: MatterBotCalendarAccount,
  botId: string,
): MatterBotCalendarAccess {
  const grant = account.grants.find((candidate) => candidate.botId === botId);
  if (!grant) return "off";
  return grant.mode === "add" && account.maxMode !== "add" ? "read" : grant.mode;
}

/** The same codes as Gmail's routes; `missing_route` is a host from before calendars. */
export const calendarErrorCode = gmailErrorCode;
