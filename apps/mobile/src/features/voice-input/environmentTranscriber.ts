import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  VoiceTranscriptionError,
  VOICE_RECORDING_LIMIT_SECONDS,
  throwIfVoiceTranscriptionAborted,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { widenS16lePcm } from "@t3tools/shared/speech";

const pcmBytesPerSecond = 16_000 * 2;
const maxPcmBytes = pcmBytesPerSecond * VOICE_RECORDING_LIMIT_SECONDS;

export function createEnvironmentTranscriber(input: {
  readonly canSend: () => boolean;
  readonly prepare: (signal: AbortSignal) => Promise<string>;
  readonly decode: (uri: string) => Promise<Uint8Array>;
  /** Whether the server reads 16-bit samples; older ones read every request as Float32. */
  readonly acceptsPcm16: () => boolean;
  readonly upload: (
    pcm: Uint8Array,
    pcmEncoding: "s16le" | undefined,
    signal: AbortSignal,
  ) => Promise<string>;
}): VoiceTranscriber {
  function check(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    if (!input.canSend()) {
      throw new VoiceTranscriptionError({
        code: "cancelled",
        message: m(msg("Your transcription choice changed.")),
      });
    }
  }
  return {
    async prepare({ signal }) {
      check(signal);
      let locale = "auto";
      const ready = input.prepare(signal).then((resolved) => {
        check(signal);
        locale = resolved;
      });
      void ready.catch(() => {});
      return {
        get locale() {
          return locale;
        },
        async start(_uri, { signal }) {
          await ready;
          check(signal);
          return null;
        },
        async transcribe(uri, { signal }) {
          await ready;
          check(signal);
          const decoded = await input.decode(uri);
          check(signal);
          if (
            !decoded.length ||
            decoded.length % 2 ||
            decoded.length > maxPcmBytes + pcmBytesPerSecond
          ) {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              message: m(msg("This recording couldn’t be read. Try recording again.")),
            });
          }
          // A timed native stop can include a final encoder packet beyond the recording limit.
          const bytes = decoded.subarray(0, maxPcmBytes);
          const text = input.acceptsPcm16()
            ? await input.upload(bytes, "s16le", signal)
            : await input.upload(widenS16lePcm(bytes), undefined, signal);
          check(signal);
          return text;
        },
      };
    },
  };
}
