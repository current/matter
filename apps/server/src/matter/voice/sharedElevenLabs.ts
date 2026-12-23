import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as VoiceTtsService from "../../voiceAssistant/VoiceTtsService.ts";
import type { StateFileError } from "../stateFile.ts";

/**
 * What Voice Mode keeps on this machine that dictation and read aloud share: its ElevenLabs key,
 * used while they have none of their own, and the voice people picked as Matter's. Null where Voice
 * Mode isn't part of the server, as in upstream's tests.
 */
export const SharedElevenLabs = Context.Reference<{
  readonly voiceModeKey: Effect.Effect<string | null>;
  /** Drops the key only Voice Mode used, so a newly saved one serves everything. */
  readonly clearVoiceModeKey: Effect.Effect<void, StateFileError>;
  readonly voiceId: Effect.Effect<string>;
} | null>("t3/matter/voice/SharedElevenLabs", { defaultValue: () => null });

export const layer = Layer.effect(
  SharedElevenLabs,
  Effect.gen(function* () {
    const tts = yield* VoiceTtsService.VoiceTtsService;
    return {
      voiceModeKey: tts.voiceModeElevenLabsKey,
      clearVoiceModeKey: tts.saveCredentials({ elevenlabsApiKey: "" }).pipe(Effect.asVoid),
      voiceId: tts.getTtsPreferences.pipe(
        Effect.map((preferences) => preferences.customVoiceId || preferences.elevenlabsVoice),
      ),
    };
  }),
);
