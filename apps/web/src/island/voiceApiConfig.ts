import type { PreparedConnection } from "@t3tools/client-runtime/connection";

import { matterApiConfigFor, matterApiFetch, type MatterApiConfig } from "../addons/matterApi";
import type {
  VoiceAvailableTtsInfo,
  VoiceCredentialsStatus,
  VoiceSpeakRequest,
  VoiceTranscribeResponse,
} from "../../../../matter/voice-assistant/types";

/** Where the primary environment's `/api/mattr/voice-assistant/*` routes live, and how to authenticate. */
export function buildVoiceApiConfig(
  prepared: PreparedConnection | null,
  fallbackOrigin: string,
): MatterApiConfig {
  if (prepared) return matterApiConfigFor(prepared, fallbackOrigin);
  return { baseUrl: fallbackOrigin.replace(/\/+$/, ""), headers: {} };
}

/**
 * Preserves a `MatterApiConfig` reference intact so its DPoP proof-bound WeakMap entry stays
 * attached, while normalizing partial `{ baseUrl }` configs used by unit tests.
 */
export function asMatterApiConfig(config: {
  readonly baseUrl: string;
  readonly headers?: Readonly<Record<string, string>>;
}): MatterApiConfig {
  return config.headers !== undefined
    ? (config as MatterApiConfig)
    : { baseUrl: config.baseUrl, headers: {} };
}

export async function fetchVoiceTtsInfo(
  api: MatterApiConfig,
): Promise<Partial<VoiceAvailableTtsInfo> | null> {
  const response = await matterApiFetch(api, "/api/mattr/voice-assistant/tts-info", {
    method: "GET",
  });
  if (!response.ok) return null;
  return (await response.json()) as Partial<VoiceAvailableTtsInfo>;
}

export async function postVoiceCredentials(
  api: MatterApiConfig,
  body: { readonly deepgramApiKey: string } | { readonly elevenlabsApiKey: string },
): Promise<
  | { readonly ok: true; readonly status: VoiceCredentialsStatus }
  | { readonly ok: false; readonly reason: "http" | "network" }
> {
  try {
    const response = await matterApiFetch(api, "/api/mattr/voice-assistant/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      return { ok: false, reason: "http" };
    }
    const status = (await response.json()) as VoiceCredentialsStatus;
    return { ok: true, status };
  } catch {
    return { ok: false, reason: "network" };
  }
}

export async function fetchVoicePreviewAudio(
  api: MatterApiConfig,
  payload: VoiceSpeakRequest,
): Promise<Blob | null> {
  const response = await matterApiFetch(api, "/api/mattr/voice-assistant/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) return null;
  return response.blob();
}

export async function transcribeVoiceWav(
  api: MatterApiConfig,
  wavBlob: Blob,
  speechLanguage?: string,
): Promise<string | null> {
  const langQuery =
    speechLanguage && speechLanguage !== "auto"
      ? `?language=${encodeURIComponent(speechLanguage)}`
      : "";
  const response = await matterApiFetch(api, `/api/mattr/voice-assistant/transcribe${langQuery}`, {
    method: "POST",
    headers: { "Content-Type": "audio/wav" },
    body: wavBlob,
  });
  if (!response.ok) return null;
  const json = (await response.json()) as VoiceTranscribeResponse;
  return (json.text ?? "").trim();
}
