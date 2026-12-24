/** Spoken words that run Voice Mode itself in a chat, so they never reach the chat's agent. */
export type VoiceLocalCommand = "end" | "mute";

const END =
  /^(?:(?:end|close|exit|quit|leave|turn off|stop) (?:the )?(?:voice(?: mode| chat)?|call|conversation)|end|hang up|goodbye|bye)$/;
const MUTE =
  /^(?:mute|stop listening)(?: (?:me|yourself|(?:the |my )?(?:mic|microphone)|voice mode))?$/;

const STOP =
  /^(?:(?:yeah|ok|okay|no) )?(?:(?:stop|cancel|never ?mind|enough|quiet|be quiet|shut up|hush|shush|wait|hold on|hold up|hang on)(?: a (?:second|sec|minute|moment))?|(?:stop|quit) (?:talking|speaking))$/;

const bare = (utterance: string) =>
  utterance
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay) )?matter /, "")
    .replace(/^(?:please|can you|could you) /, "")
    .replace(/ (?:please|now)$/, "");

/** Words that only cut the reply off, alike wherever Voice Mode listens; they are no message. */
export const isVoiceStop = (utterance: string) => STOP.test(bare(utterance));

/** Only the whole utterance counts: "mute the noisy test" is for the agent. */
export function voiceLocalCommand(utterance: string): VoiceLocalCommand | null {
  const text = bare(utterance);
  return END.test(text) ? "end" : MUTE.test(text) ? "mute" : null;
}
