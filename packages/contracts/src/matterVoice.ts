import * as Schema from "effect/Schema";

/**
 * Matter Voice Mode's voice picker: the ElevenLabs voices a machine offers, with ElevenLabs' own
 * free preview clip for each. Choosing one writes the machine's voice preference (`/config`), so
 * every device that talks to that machine hears the same voice.
 */

export const MATTER_VOICE_VOICES_PATH = "/api/mattr/voice-assistant/voices";
export const MATTER_VOICE_CONFIG_PATH = "/api/mattr/voice-assistant/config";
/** ElevenLabs' public Voice Library, searched through the machine's key. */
export const MATTER_VOICE_LIBRARY_PATH = "/api/mattr/voice-assistant/voice-library";

/** Matter's own picks, the account's voices, a Voice Library voice, or an ID entered by hand. */
export const MatterVoiceSource = Schema.Literals(["preset", "account", "library", "custom"]);
export type MatterVoiceSource = typeof MatterVoiceSource.Type;

export const MatterVoiceOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** ElevenLabs' short character line ("relaxed"), when it has one. */
  description: Schema.NullOr(Schema.String),
  /** An https URL of ElevenLabs' sample clip; null when it has none or no key is set. */
  previewUrl: Schema.NullOr(Schema.String),
  /**
   * Not one of Matter's presets, so choosing it sets the machine's custom voice, which wins over
   * the preset. Older servers set it only for an ID entered by hand.
   */
  custom: Schema.Boolean,
  /** Where the voice comes from; older servers leave it out. */
  source: Schema.optionalKey(MatterVoiceSource),
  /** Accent, gender, age and use case as ElevenLabs labels them, lowercase ("middle aged"). */
  traits: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type MatterVoiceOption = typeof MatterVoiceOption.Type;

export const MatterVoiceList = Schema.Struct({
  voices: Schema.Array(MatterVoiceOption),
  /** The voice Voice Mode speaks in now. */
  selectedVoiceId: Schema.String,
  /** The machine has an ElevenLabs key, which Voice Mode needs to speak. */
  available: Schema.Boolean,
  /** The machine can search the Voice Library (`MATTER_VOICE_LIBRARY_PATH`); older servers can't. */
  library: Schema.optionalKey(Schema.Boolean),
});
export type MatterVoiceList = typeof MatterVoiceList.Type;

export const MatterVoiceLibrarySort = Schema.Literals(["trending", "popular", "newest"]);
export type MatterVoiceLibrarySort = typeof MatterVoiceLibrarySort.Type;

export const MatterVoiceLibraryGender = Schema.Literals(["female", "male", "neutral"]);
export type MatterVoiceLibraryGender = typeof MatterVoiceLibraryGender.Type;

/** The query `MATTER_VOICE_LIBRARY_PATH` takes, as URL search params of the same names. */
export interface MatterVoiceLibraryQuery {
  readonly search?: string;
  readonly gender?: MatterVoiceLibraryGender;
  /** ElevenLabs' accent label, lowercase ("british"). */
  readonly accent?: string;
  /** An ISO 639-1 language code ("en"). */
  readonly language?: string;
  readonly sort?: MatterVoiceLibrarySort;
  /** 0-based. */
  readonly page?: number;
}

export const MatterVoiceLibraryVoice = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  traits: Schema.Array(Schema.String),
  /** ISO 639-1 code of the voice's language. */
  language: Schema.NullOr(Schema.String),
  previewUrl: Schema.NullOr(Schema.String),
  /** How many times the normal credits the voice costs, when more than once. */
  creditMultiplier: Schema.NullOr(Schema.Number),
});
export type MatterVoiceLibraryVoice = typeof MatterVoiceLibraryVoice.Type;

export const MatterVoiceLibraryPage = Schema.Struct({
  voices: Schema.Array(MatterVoiceLibraryVoice),
  hasMore: Schema.Boolean,
  /** The machine has an ElevenLabs key to search with. */
  available: Schema.Boolean,
});
export type MatterVoiceLibraryPage = typeof MatterVoiceLibraryPage.Type;

/** Words said in a chat, for that chat's agent. */
export const MATTER_VOICE_CHAT_PATH = "/api/mattr/voice-assistant/chat-message";
/**
 * A spoken message's id ends in the turn it was said in, so the client that heard the words knows
 * the chat's own message for them without comparing text.
 */
export const matterVoiceActionId = (id: string, turnId: number) => `${id}:turn-${turnId}`;

/** The turn a spoken message was said in; undefined on one from an older machine. */
export function matterVoiceMessageTurn(messageId: string): number | undefined {
  const turn = /:turn-(\d+)$/.exec(messageId)?.[1];
  return turn === undefined ? undefined : Number(turn);
}

export const MatterVoiceChatRequest = Schema.Struct({
  threadId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(32_000)),
  sessionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  turnId: Schema.Int,
  /** One per send, so a repeat sends nothing twice. */
  actionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  /** The words asked for a new thread, its line was said, and nobody said stop. */
  launch: Schema.optionalKey(Schema.Boolean),
});
export type MatterVoiceChatRequest = typeof MatterVoiceChatRequest.Type;
export type MatterVoiceChatResult =
  /** In the chat, word for word; its reply is what gets spoken. */
  | { readonly outcome: "sent"; readonly messageId: string }
  /** Nothing more to wait for: `spoken` says what came of the words. */
  | { readonly outcome: "said"; readonly spoken: string }
  /** The words reached nobody, and `spoken` says why. */
  | { readonly outcome: "unsent"; readonly spoken: string }
  /** A new thread starts once `spoken` was said without a "stop": send again with `launch`. */
  | { readonly outcome: "launch"; readonly spoken: string };
