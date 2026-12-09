import {
  ASIDE_HTTP_ROUTES,
  AsideTranscriptResponse,
  type AsideLaunchRequest,
  type AsideLaunchResponse,
  type AsideSendRequest,
  type AsideSessionActionRequest,
  type AsideSessionsResponse,
  type AsideSettingsPatch,
  type AsideStatusResponse,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { type MatterApiConfig, matterApiRequest } from "./matterApi";

/** The path of a contract route, `"GET /api/x/:id?q=<v>"` → `/api/x/<id>`. */
function routePath(route: keyof typeof ASIDE_HTTP_ROUTES, id?: string): string {
  const path = ASIDE_HTTP_ROUTES[route].split(" ")[1]!.split("?")[0]!;
  return id === undefined ? path : path.replace(":id", encodeURIComponent(id));
}

const withSignal = (signal: AbortSignal | undefined) => (signal ? { signal } : {});

export function fetchAsideStatus(
  config: MatterApiConfig,
  options: { readonly signal?: AbortSignal } = {},
): Promise<AsideStatusResponse> {
  return matterApiRequest(config, routePath("status"), withSignal(options.signal));
}

export function updateAsideSettings(
  config: MatterApiConfig,
  patch: AsideSettingsPatch,
): Promise<AsideStatusResponse> {
  return matterApiRequest(config, routePath("settings"), { method: "POST", body: patch });
}

export function fetchAsideSessions(
  config: MatterApiConfig,
  options: { readonly signal?: AbortSignal } = {},
): Promise<AsideSessionsResponse> {
  return matterApiRequest(config, routePath("sessions"), withSignal(options.signal));
}

const decodeTranscript = Schema.decodeUnknownSync(Schema.toCodecJson(AsideTranscriptResponse));

/** Turn items carry DateTimes, so the response is decoded rather than cast. */
export async function fetchAsideTranscript(
  config: MatterApiConfig,
  sessionId: string,
  options: { readonly sinceRev?: number | null; readonly signal?: AbortSignal } = {},
): Promise<AsideTranscriptResponse> {
  const search = options.sinceRev == null ? "" : `?sinceRev=${options.sinceRev}`;
  const raw = await matterApiRequest<unknown>(
    config,
    `${routePath("transcript", sessionId)}${search}`,
    withSignal(options.signal),
  );
  return decodeTranscript(raw);
}

export function launchAsideChat(
  config: MatterApiConfig,
  request: AsideLaunchRequest,
): Promise<AsideLaunchResponse> {
  return matterApiRequest(config, routePath("launch"), { method: "POST", body: request });
}

export async function sendAsideMessage(
  config: MatterApiConfig,
  request: AsideSendRequest,
): Promise<void> {
  await matterApiRequest(config, routePath("send"), { method: "POST", body: request });
}

export async function runAsideAction(
  config: MatterApiConfig,
  request: AsideSessionActionRequest,
): Promise<void> {
  await matterApiRequest(config, routePath("action"), { method: "POST", body: request });
}
