import type {
  MatterVoiceLibraryPage,
  MatterVoiceLibraryQuery,
  MatterVoiceLibraryVoice,
  MatterVoiceList,
  MatterVoiceOption,
} from "@t3tools/contracts/matterVoice";

import {
  ELEVENLABS_PREMADE_VOICES,
  type VoiceServerTtsPreferences,
} from "../../../../matter/voice-assistant/types.ts";

/** What ElevenLabs says about a voice that the picker shows. */
export interface ElevenLabsVoiceDetail {
  readonly name: string | null;
  readonly description: string | null;
  readonly previewUrl: string | null;
  readonly traits?: ReadonlyArray<string>;
}

const text = (value: unknown) =>
  typeof value === "string" && value.trim().length > 0 ? value.trim() : null;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

// Clients play it directly, so only a plain https URL passes.
const httpsUrl = (value: unknown) => {
  const url = text(value);
  return url && /^https:\/\/[^\s]+$/.test(url) ? url : null;
};

const ELEVENLABS_VOICE_ID = /^[A-Za-z0-9]{16,40}$/;

/** "middle_aged" → "middle aged"; ElevenLabs' labels are lowercase slugs. */
const trait = (value: unknown) => {
  const label = text(value);
  return label ? label.replace(/[_-]+/g, " ").toLowerCase() : null;
};

/** "standard" is ElevenLabs' accent for a language's usual one, which tells a listener nothing. */
const traitsOf = (fields: Record<string, unknown>) =>
  [fields.accent, fields.gender, fields.age, fields.use_case]
    .map(trait)
    .filter((value): value is string => value !== null && value !== "standard");

/** "Bella - Professional, Bright, Warm" → the name, and the rest as its line. */
function splitVoiceName(raw: string | null): { name: string | null; tagline: string | null } {
  if (!raw) return { name: null, tagline: null };
  const at = raw.indexOf(" - ");
  if (at <= 0) return { name: raw, tagline: null };
  return { name: raw.slice(0, at).trim(), tagline: text(raw.slice(at + 3)) };
}

export function readElevenLabsVoiceDetail(json: unknown): ElevenLabsVoiceDetail | null {
  if (typeof json !== "object" || json === null) return null;
  const voice = json as Record<string, unknown>;
  const labels = record(voice.labels);
  const { name, tagline } = splitVoiceName(text(voice.name));
  return {
    name,
    description: tagline ?? text(labels.descriptive) ?? text(labels.description),
    previewUrl: httpsUrl(voice.preview_url),
    traits: traitsOf(labels),
  };
}

/** `GET /v2/voices`: the account's voices in its order, with the token for the next page. */
export function readElevenLabsAccountPage(json: unknown): {
  readonly voices: ReadonlyArray<{ readonly id: string; readonly detail: ElevenLabsVoiceDetail }>;
  readonly nextPageToken: string | null;
} {
  const body = record(json);
  const voices = (Array.isArray(body.voices) ? body.voices : []).flatMap((raw) => {
    const id = text(record(raw).voice_id);
    const detail = readElevenLabsVoiceDetail(raw);
    return id && ELEVENLABS_VOICE_ID.test(id) && detail?.name ? [{ id, detail }] : [];
  });
  return {
    voices,
    nextPageToken: body.has_more === true ? text(body.next_page_token) : null,
  };
}

const LIBRARY_SORT = {
  trending: "trending",
  popular: "usage_character_count_1y",
  newest: "created_date",
} as const;

const VOICE_LIBRARY_PAGE_SIZE = 30;

/** The library query a client may send, with anything unexpected dropped. */
export function readVoiceLibraryQuery(params: URLSearchParams): MatterVoiceLibraryQuery {
  const search = params.get("search")?.trim().slice(0, 100);
  const gender = params.get("gender");
  const accent = params.get("accent")?.trim().toLowerCase();
  const language = params.get("language")?.trim().toLowerCase();
  const sort = params.get("sort");
  const page = Number(params.get("page"));
  return {
    ...(search ? { search } : {}),
    ...(gender === "female" || gender === "male" || gender === "neutral" ? { gender } : {}),
    ...(accent && /^[a-z][a-z -]{1,30}$/.test(accent) ? { accent } : {}),
    ...(language && /^[a-z]{2,3}$/.test(language) ? { language } : {}),
    ...(sort === "trending" || sort === "popular" || sort === "newest" ? { sort } : {}),
    ...(Number.isInteger(page) && page > 0 && page <= 100 ? { page } : {}),
  };
}

export function voiceLibraryUrl(query: MatterVoiceLibraryQuery): string {
  const params = new URLSearchParams({
    page_size: String(VOICE_LIBRARY_PAGE_SIZE),
    page: String(query.page ?? 0),
    sort: LIBRARY_SORT[query.sort ?? "trending"],
  });
  if (query.search) params.set("search", query.search);
  if (query.gender) params.set("gender", query.gender);
  if (query.accent) params.set("accent", query.accent);
  if (query.language) params.set("language", query.language);
  return `https://api.elevenlabs.io/v1/shared-voices?${params.toString()}`;
}

/** `GET /v1/shared-voices`, reduced to what the picker shows. */
export function readVoiceLibraryPage(json: unknown): MatterVoiceLibraryPage {
  const body = record(json);
  const voices = (Array.isArray(body.voices) ? body.voices : []).flatMap(
    (raw): ReadonlyArray<MatterVoiceLibraryVoice> => {
      const voice = record(raw);
      const id = text(voice.voice_id);
      const { name, tagline } = splitVoiceName(text(voice.name));
      if (!id || !ELEVENLABS_VOICE_ID.test(id) || !name) return [];
      const rate = typeof voice.rate === "number" && Number.isFinite(voice.rate) ? voice.rate : 1;
      const language = text(voice.language);
      return [
        {
          id,
          name,
          description: tagline ?? text(voice.descriptive),
          traits: traitsOf(voice),
          language: language && /^[a-z]{2,3}$/i.test(language) ? language.toLowerCase() : null,
          previewUrl: httpsUrl(voice.preview_url),
          creditMultiplier: rate > 1 ? Math.round(rate * 100) / 100 : null,
        },
      ];
    },
  );
  return { voices, hasMore: body.has_more === true, available: true };
}

const PRESET_IDS: ReadonlyArray<string> = ELEVENLABS_PREMADE_VOICES.map((voice) => voice.id);

/** Voices the account doesn't list that the picker still names: the custom one, and `include`. */
export function voicePickerExtraIds(
  preferences: VoiceServerTtsPreferences,
  accountIds: ReadonlyArray<string>,
  include: string | null = null,
): ReadonlyArray<string> {
  const custom = preferences.customVoiceId?.trim() ?? "";
  return [custom, include ?? ""].filter(
    (id, index, ids) =>
      ELEVENLABS_VOICE_ID.test(id) &&
      ids.indexOf(id) === index &&
      !PRESET_IDS.includes(id) &&
      !accountIds.includes(id),
  );
}

/**
 * Matter's presets, then the account's other voices, led by the custom voice when it is neither,
 * since it wins over the preset; `include` names one more voice (a bot's) the same way.
 */
export function voicePickerList(input: {
  readonly preferences: VoiceServerTtsPreferences;
  readonly available: boolean;
  readonly details: ReadonlyMap<string, ElevenLabsVoiceDetail>;
  readonly accountIds?: ReadonlyArray<string>;
  readonly include?: string | null;
}): MatterVoiceList {
  const custom = input.preferences.customVoiceId?.trim() ?? "";
  const accountIds = (input.accountIds ?? []).filter((id) => !PRESET_IDS.includes(id));
  const extras = voicePickerExtraIds(input.preferences, accountIds, input.include ?? null);
  const option = (id: string, source: MatterVoiceOption["source"] & string): MatterVoiceOption => {
    const detail = input.details.get(id);
    const preset = ELEVENLABS_PREMADE_VOICES.find((voice) => voice.id === id);
    const savedName = id === custom ? text(input.preferences.customVoiceName) : null;
    return {
      id,
      name: preset?.name ?? detail?.name ?? savedName ?? "",
      description: detail?.description ?? null,
      previewUrl: input.available ? (detail?.previewUrl ?? null) : null,
      custom: !preset,
      source,
      traits: detail?.traits ?? [],
    };
  };
  return {
    voices: [
      ...extras.map((id) => option(id, id === custom ? "custom" : "library")),
      ...PRESET_IDS.map((id) => option(id, "preset")),
      ...accountIds.map((id) => option(id, "account")),
    ],
    selectedVoiceId: custom || input.preferences.elevenlabsVoice,
    available: input.available,
    library: input.available,
  };
}
