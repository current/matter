/** Spoken words that run Voice Mode itself in a chat, so they never reach the chat's agent. */
export type VoiceLocalCommand = "end" | "mute";

const END =
  /^(?:(?:end|close|exit|quit|leave|turn off|stop) (?:the )?(?:voice(?: mode| chat)?|call|conversation)|end|hang up|goodbye|bye)$/;
const MUTE =
  /^(?:mute|stop listening)(?: (?:me|yourself|(?:the |my )?(?:mic|microphone)|voice mode))?$/;

/** Only the whole utterance counts: "mute the noisy test" is for the agent. */
export function voiceLocalCommand(utterance: string): VoiceLocalCommand | null {
  const text = utterance
    .toLowerCase()
    .replace(/[^\p{L}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:(?:hey|ok|okay) )?matter /, "")
    .replace(/^(?:please|can you|could you) /, "")
    .replace(/ (?:please|now)$/, "");
  return END.test(text) ? "end" : MUTE.test(text) ? "mute" : null;
}
