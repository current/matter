import * as Schema from "effect/Schema";

/**
 * Matter Voice Mode's voice picker: the ElevenLabs voices a machine offers, with ElevenLabs' own
 * free preview clip for each. Choosing one writes the machine's voice preference (`/config`), so
 * every device that talks to that machine hears the same voice.
 */

export const MATTER_VOICE_VOICES_PATH = "/api/mattr/voice-assistant/voices";
export const MATTER_VOICE_CONFIG_PATH = "/api/mattr/voice-assistant/config";

export const MatterVoiceOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** ElevenLabs' one-word character label ("relaxed"), when it has one. */
  description: Schema.NullOr(Schema.String),
  /** An https URL of ElevenLabs' sample clip; null when it has none or no key is set. */
  previewUrl: Schema.NullOr(Schema.String),
  /** A voice ID entered by hand on the desktop, which wins over the preset voice. */
  custom: Schema.Boolean,
});
export type MatterVoiceOption = typeof MatterVoiceOption.Type;

export const MatterVoiceList = Schema.Struct({
  voices: Schema.Array(MatterVoiceOption),
  /** The voice Voice Mode speaks in now. */
  selectedVoiceId: Schema.String,
  /** The machine has an ElevenLabs key, which Voice Mode needs to speak. */
  available: Schema.Boolean,
});
export type MatterVoiceList = typeof MatterVoiceList.Type;
