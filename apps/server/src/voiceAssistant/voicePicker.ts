import type { MatterVoiceList } from "@t3tools/contracts";

import {
  ELEVENLABS_PREMADE_VOICES,
  type VoiceServerTtsPreferences,
} from "../../../../matter/voice-assistant/types.ts";

/** What `GET /v1/voices/{id}` says about a voice that the picker shows. */
export interface ElevenLabsVoiceDetail {
  readonly name: string | null;
  readonly description: string | null;
  readonly previewUrl: string | null;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

export function readElevenLabsVoiceDetail(json: unknown): ElevenLabsVoiceDetail | null {
  if (typeof json !== "object" || json === null) return null;
  const voice = json as Record<string, unknown>;
  const labels =
    typeof voice.labels === "object" && voice.labels !== null
      ? (voice.labels as Record<string, unknown>)
      : {};
  const preview = text(voice.preview_url);
  return {
    name: text(voice.name),
    description: text(labels.descriptive) ?? text(labels.description),
    // Clients play it directly, so only a plain https URL passes.
    previewUrl: preview && /^https:\/\/[^\s]+$/.test(preview) ? preview : null,
  };
}

/** The voices the desktop offers, plus the custom voice when one is set, which then wins. */
export function voicePickerIds(preferences: VoiceServerTtsPreferences): ReadonlyArray<string> {
  const custom = preferences.customVoiceId?.trim() ?? "";
  const premade = ELEVENLABS_PREMADE_VOICES.map((voice) => voice.id as string);
  return custom && !premade.includes(custom) ? [custom, ...premade] : premade;
}

export function voicePickerList(input: {
  readonly preferences: VoiceServerTtsPreferences;
  readonly available: boolean;
  readonly details: ReadonlyMap<string, ElevenLabsVoiceDetail>;
}): MatterVoiceList {
  const custom = input.preferences.customVoiceId?.trim() ?? "";
  return {
    voices: voicePickerIds(input.preferences).map((id) => {
      const detail = input.details.get(id);
      const premade = ELEVENLABS_PREMADE_VOICES.find((voice) => voice.id === id);
      return {
        id,
        name: premade?.name ?? detail?.name ?? "",
        description: detail?.description ?? null,
        previewUrl: input.available ? (detail?.previewUrl ?? null) : null,
        custom: !premade,
      };
    }),
    selectedVoiceId: custom || input.preferences.elevenlabsVoice,
    available: input.available,
  };
}
