// Flux ends a turn on a falling pitch even mid-thought ("open, um, …"). A transcript that stops on
// a filler, a function word or a comma is almost never finished, so the runtime keeps listening.
const TRAILING_HOLD_WORDS = new Set([
  "um",
  "uh",
  "er",
  "erm",
  "hmm",
  "like",
  "and",
  "or",
  "but",
  "so",
  "because",
  "the",
  "a",
  "an",
  "to",
  "of",
  "with",
  "for",
  "in",
  "on",
  "at",
  "if",
  "that",
  "which",
  "my",
  "your",
  "is",
  "are",
  "then",
  "maybe",
  "actually",
  "wondering",
]);

// Lead-ins that announce more to come, even when Flux punctuates them as a full stop.
const LEAD_IN =
  /\b(let me think|i was wondering|i'm wondering|tell me|i mean|you know|hang on)[.!?]?$/i;
// A lone transitive verb ("Launch.") is a command whose object hasn't been said yet.
const BARE_VERB =
  /^(launch|open|start|run|make|create|show|find|check|play|switch|set|turn)[.!?]?$/i;

/** True when a turn-final transcript reads as cut off mid-thought. */
export function voiceTranscriptLooksUnfinished(transcript: string): boolean {
  const trimmed = transcript.trim();
  if (trimmed.length === 0) return false;
  if (/[,;:–—-]$/.test(trimmed) || LEAD_IN.test(trimmed) || BARE_VERB.test(trimmed)) return true;
  if (/[.!?]$/.test(trimmed) && !/\b(um|uh|er|erm|hmm)[.!?]$/i.test(trimmed)) return false;
  const lastWord = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, "")
    .split(/\s+/)
    .at(-1);
  return lastWord !== undefined && TRAILING_HOLD_WORDS.has(lastWord);
}
