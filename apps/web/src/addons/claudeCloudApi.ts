import type {
  ClaudeCloudAddonSettings,
  ClaudeCloudArchiveRequest,
  ClaudeCloudOpenRequest,
  ClaudeCloudOpenResponse,
  ClaudeCloudRemoteSessionsResponse,
  ClaudeCloudSettingsPatch,
  ClaudeCloudStatus,
} from "@t3tools/contracts/matterClaudeCloud";
import { matterErrorText } from "./matterErrorText";

import { type MatterApiConfig, matterApiRequest } from "./matterApi";

/** Client for `/api/mattr/claude-cloud/*`. */

const BASE = "/api/mattr/claude-cloud";

export function fetchClaudeCloudStatus(
  config: MatterApiConfig,
  options: { readonly refresh?: boolean; readonly signal?: AbortSignal } = {},
): Promise<ClaudeCloudStatus> {
  return matterApiRequest<ClaudeCloudStatus>(
    config,
    `${BASE}/status${options.refresh ? "?refresh=1" : ""}`,
    options.signal ? { signal: options.signal } : {},
  );
}

export async function updateClaudeCloudSettings(
  config: MatterApiConfig,
  patch: ClaudeCloudSettingsPatch,
): Promise<ClaudeCloudAddonSettings> {
  const response = await matterApiRequest<{ readonly settings: ClaudeCloudAddonSettings }>(
    config,
    `${BASE}/settings`,
    { method: "POST", body: patch },
  );
  return response.settings;
}

/** Sessions that have no thread yet: ones started on claude.ai, on a phone or by an older Matter. */
export function fetchClaudeCloudRemoteSessions(
  config: MatterApiConfig,
  options: { readonly signal?: AbortSignal } = {},
): Promise<ClaudeCloudRemoteSessionsResponse> {
  return matterApiRequest<ClaudeCloudRemoteSessionsResponse>(
    config,
    `${BASE}/remote-sessions`,
    options.signal ? { signal: options.signal } : {},
  );
}

/** Makes a session a thread, or finds the one it already is. */
export function openClaudeCloudSession(
  config: MatterApiConfig,
  sessionId: string,
  request: ClaudeCloudOpenRequest,
): Promise<ClaudeCloudOpenResponse> {
  return matterApiRequest(config, `${BASE}/sessions/${encodeURIComponent(sessionId)}/open`, {
    method: "POST",
    body: request,
  });
}

/** Archive a session, or bring it back with `archived: false`. */
export async function setClaudeCloudArchived(
  config: MatterApiConfig,
  request: ClaudeCloudArchiveRequest,
): Promise<void> {
  await matterApiRequest(config, `${BASE}/archive`, { method: "POST", body: request });
}

/** A request's value or its error text, so components need no try/finally (React Compiler). */
export async function settle<A>(
  request: Promise<A>,
): Promise<
  { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string }
> {
  try {
    return { ok: true, value: await request };
  } catch (cause) {
    return { ok: false, error: matterErrorText(cause) };
  }
}
