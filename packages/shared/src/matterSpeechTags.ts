/** A delivery cue for the voice ("[softly]", "[in a British accent]"), never a Markdown link. */
const SPEECH_TAG = /\[[a-z][a-z0-9 ,'’-]{0,47}\](?!\()/gi;

/** A spoken reply as a person reads it: without the cues that only shape how it sounds. */
export function withoutSpeechTags(text: string): string {
  if (!text.includes("[")) return text;
  return text
    .replace(SPEECH_TAG, " ")
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/[^\S\n]+(?=[,.!?;:])/g, "")
    .trim();
}
