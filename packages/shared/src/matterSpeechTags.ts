// Delivery cues for the voice: "[softly]", "[in a British accent]", "[softly, almost whispering]".
// Only these shapes, standing alone between words: anything else in brackets is what was written.
const CUES =
  "softly|gently|warmly|quietly|slowly|quickly|calmly|brightly|cheerfully|excitedly|happily|sadly|seriously|firmly|kindly|tenderly|thoughtfully|sincerely|sympathetically|reassuringly|playfully|mischievously|sarcastically|dramatically|nervously|hesitantly|curiously|wistfully|soothingly|loudly|lightly|breathily|deadpan|" +
  "warm|soft|gentle|calm|quiet|excited|happy|sad|serious|curious|sarcastic|playful|sympathetic|reassuring|thoughtful|nervous|surprised|amused|whispered|" +
  "laughs?|laughing|laughter|chuckles?|chuckling|giggles?|giggling|snickers?|sighs?|sighing|whispers?|whispering|shouts?|shouting|sings?|singing|hums?|humming|gasps?|gasping|gulps?|sniffs?|sniffles?|cries|crying|sobs?|groans?|yawns?|inhales?|exhales?|breathes|clears throat|smiles|smiling|pauses";
const HOW =
  "very|almost|slightly|more|a little|a bit|really|half|lightly|softly|gently|quietly|warmly|nervously|loudly|slowly|deeply|heavily|sadly|happily";
const CUE = `(?:(?:${HOW}) )?(?:${CUES})(?: (?:${HOW}))?|(?:short|brief|long) pause|(?:in|with) an? [a-z][a-z -]{0,30} (?:accent|voice|tone|whisper)`;
const SPEECH_TAG = new RegExp(
  `(?<![^\\s("'“‘\\u2013\\u2014-])\\[(?:${CUE})(?:(?:, (?:and )?| and )(?:${CUE}))*\\](?![\\w(\\[:])`,
  "gi",
);

/** A spoken reply as a person reads it: without the cues that only shape how it sounds. */
export function withoutSpeechTags(text: string): string {
  if (!text.includes("[")) return text;
  const read = text.replace(SPEECH_TAG, " ");
  if (read === text) return text;
  return read
    .replace(/[^\S\n]{2,}/g, " ")
    .replace(/[^\S\n]+(?=[,.!?;:])/g, "")
    .trim();
}
