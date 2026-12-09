import {
  ASIDE_HTTP_ROUTES,
  AsideTranscriptResponse,
  type AsideLaunchResponse,
  type AsideSendRequest,
  type AsideSessionActionRequest,
  type AsideSessionsResponse,
  type AsideSettingsPatch,
  type AsideStatusResponse,
} from "@t3tools/contracts";
import {
  asideParentId,
  asideTranscriptChildren,
  isAsideMediaPath,
  readAsideLaunchOptions,
  type AsideChildSummary,
  type AsideLaunchBody,
  type AsideLaunchOptions,
} from "@t3tools/client-runtime/matter/aside";
import * as Schema from "effect/Schema";

import {
  MatterApiError,
  type MatterApiConfig,
  matterApiFetch,
  matterApiRequest,
} from "./matterApi";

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

const isMatterApiError = Schema.is(MatterApiError);

const decodeTranscript = Schema.decodeUnknownSync(Schema.toCodecJson(AsideTranscriptResponse));

/** A transcript read, with the subagent fields the server adds beyond the contract. */
export type AsideTranscript = AsideTranscriptResponse & {
  readonly children: ReadonlyArray<AsideChildSummary>;
  readonly parentId: string | null;
};

/** Turn items carry DateTimes, so the response is decoded rather than cast. */
export async function fetchAsideTranscript(
  config: MatterApiConfig,
  sessionId: string,
  options: { readonly sinceRev?: number | null; readonly signal?: AbortSignal } = {},
): Promise<AsideTranscript> {
  const search = options.sinceRev == null ? "" : `?sinceRev=${options.sinceRev}`;
  const raw = await matterApiRequest<unknown>(
    config,
    `${routePath("transcript", sessionId)}${search}`,
    withSignal(options.signal),
  );
  const record = typeof raw === "object" && raw !== null ? (raw as { session?: unknown }) : {};
  return {
    ...decodeTranscript(raw),
    children: asideTranscriptChildren(raw),
    parentId: asideParentId(record.session),
  };
}

/** What a new chat can start with. A server without the route answers Aside's defaults. */
export async function fetchAsideLaunchOptions(
  config: MatterApiConfig,
  options: { readonly signal?: AbortSignal } = {},
): Promise<AsideLaunchOptions> {
  const raw = await matterApiRequest<unknown>(
    config,
    "/api/mattr/aside/options",
    withSignal(options.signal),
  ).catch((cause: unknown) => {
    if (isMatterApiError(cause) && cause.status === 404) return null;
    throw cause;
  });
  return readAsideLaunchOptions(raw);
}

/** A tool screenshot behind the Aside routes, read with the connection's credentials. */
export async function fetchAsideMedia(config: MatterApiConfig, path: string): Promise<Blob> {
  if (!isAsideMediaPath(path)) throw new Error("Not an Aside screenshot");
  const response = await matterApiFetch(config, path, { method: "GET" });
  if (!response.ok) throw new Error(`Screenshot unavailable (${response.status})`);
  return response.blob();
}

export function launchAsideChat(
  config: MatterApiConfig,
  request: AsideLaunchBody,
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
