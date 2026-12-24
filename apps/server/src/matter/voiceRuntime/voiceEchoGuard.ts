import { withoutSpeechTags } from "@t3tools/shared/matterSpeechTags";

import { VOICE_PLAYBACK_SAMPLE_RATE } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";

// Flux can deliver the tail of a reply well after the speaker has drained.
const ECHO_TAIL_MS = 1_800;
// If the server sent flush and the client never reports flushed, cap the guard shortly after cancel.
const CANCEL_FLUSH_GRACE_MS = 500;
const USER_REPLY =
  /^(?:yes|yeah|yep|yup|sure|okay|ok|no|nope|right|correct|exactly|please|stop|cancel|wait|abort|enough|never ?mind|hold on|do not|dont|go ahead|do it|be quiet|shut up|thank you|thanks)(?: please| thanks)?$/;

const INTERRUPTION_WORDS = new Set([
  "stop",
  "stopping",
  "cancel",
  "canceling",
  "cancelling",
  "wait",
  "waiting",
  "no",
  "not",
  "dont",
  "never",
  "instead",
  "actually",
  "now",
  "abort",
  "aborting",
  "quiet",
  "wrong",
  "failed",
  "fail",
  "yes",
  "yeah",
  "nope",
  "different",
  "other",
  "new",
]);

const CONTRACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bi['’]m\b|\bim\b/g, "i am"],
  [/\bit['’]s\b|\bits\b/g, "it is"],
  [/\bthat['’]s\b|\bthats\b/g, "that is"],
  [/\bthere['’]s\b|\btheres\b/g, "there is"],
  [/\bwhat['’]s\b|\bwhats\b/g, "what is"],
  [/\bwho['’]s\b/g, "who is"],
  [/\bhe['’]s\b/g, "he is"],
  [/\bshe['’]s\b/g, "she is"],
  [/\bhere['’]s\b/g, "here is"],
  [/\bwhere['’]s\b/g, "where is"],
  [/\byou['’]re\b|\byoure\b/g, "you are"],
  [/\bwe['’]re\b/g, "we are"],
  [/\bthey['’]re\b|\btheyre\b/g, "they are"],
  [/\bi['’]ve\b|\bive\b/g, "i have"],
  [/\byou['’]ve\b|\byouve\b/g, "you have"],
  [/\bwe['’]ve\b|\bweve\b/g, "we have"],
  [/\bthey['’]ve\b|\btheyve\b/g, "they have"],
  [/\bi['’]ll\b/g, "i will"],
  [/\byou['’]ll\b/g, "you will"],
  [/\bwe['’]ll\b/g, "we will"],
  [/\bthey['’]ll\b/g, "they will"],
  [/\bit['’]ll\b/g, "it will"],
  [/\bi['’]d\b/g, "i would"],
  [/\byou['’]d\b/g, "you would"],
  [/\bwe['’]d\b/g, "we would"],
  [/\bthey['’]d\b/g, "they would"],
  [/\bdon['’]t\b|\bdont\b/g, "do not"],
  [/\bdoesn['’]t\b|\bdoesnt\b/g, "does not"],
  [/\bdidn['’]t\b|\bdidnt\b/g, "did not"],
  [/\bcan['’]t\b|\bcant\b|\bcannot\b/g, "can not"],
  [/\bwon['’]t\b|\bwont\b/g, "will not"],
  [/\bwouldn['’]t\b|\bwouldnt\b/g, "would not"],
  [/\bcouldn['’]t\b|\bcouldnt\b/g, "could not"],
  [/\bshouldn['’]t\b|\bshouldnt\b/g, "should not"],
  [/\bisn['’]t\b|\bisnt\b/g, "is not"],
  [/\baren['’]t\b|\barent\b/g, "are not"],
  [/\bwasn['’]t\b|\bwasnt\b/g, "was not"],
  [/\bweren['’]t\b|\bwerent\b/g, "were not"],
  [/\bhasn['’]t\b|\bhasnt\b/g, "has not"],
  [/\bhaven['’]t\b|\bhavent\b/g, "have not"],
  [/\bhadn['’]t\b|\bhadnt\b/g, "had not"],
  [/\blet['’]s\b|\blets\b/g, "let us"],
];

const ONES: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};

const TENS: Record<string, number> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

function rawWords(text: string): string[] {
  return (
    text
      .toLowerCase()
      .replace(/['’]/g, "")
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function normalizeNumbers(tokens: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    const next = tokens[i + 1];
    if ((token === "a" || token === "one") && next === "hundred") {
      out.push("100");
      i++;
      continue;
    }
    if (token === "hundred") {
      out.push("100");
      continue;
    }
    const tens = TENS[token];
    if (tens !== undefined) {
      const ones = next !== undefined ? ONES[next] : undefined;
      if (ones !== undefined && ones >= 1 && ones <= 9) {
        out.push(String(tens + ones));
        i++;
      } else {
        out.push(String(tens));
      }
      continue;
    }
    const ones = ONES[token];
    if (ones !== undefined) {
      out.push(String(ones));
      continue;
    }
    out.push(token);
  }
  return out;
}

function canonicalWords(text: string): string[] {
  let normalized = text
    .toLowerCase()
    .replace(/(\d)\s*%/g, "$1 percent ")
    .replace(/&/g, " and ");
  for (const [pattern, replacement] of CONTRACTIONS) {
    normalized = normalized.replace(pattern, replacement);
  }
  const tokens = normalized.replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return normalizeNumbers(tokens);
}

const isNumeric = (token: string) => /^\d+$/.test(token);

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++diffs > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return diffs + (a.length - i) + (b.length - j) <= 1;
}

function isInflectionPair(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 4 || !long.startsWith(short)) return false;
  const suffix = long.slice(short.length);
  return suffix === "s" || suffix === "es" || suffix === "ed" || suffix === "ing";
}

function isCloseToken(heard: string, said: string, allowTypo: boolean): boolean {
  if (heard === said) return true;
  if (isNumeric(heard) || isNumeric(said)) return false;
  if (INTERRUPTION_WORDS.has(heard)) return false;
  if (isInflectionPair(heard, said)) return true;
  return allowTypo && heard.length >= 5 && said.length >= 5 && editDistanceAtMostOne(heard, said);
}

function isCompoundMatch(a: string, b: string, target: string, allowTypo: boolean): boolean {
  if (isNumeric(a) || isNumeric(b) || isNumeric(target)) return false;
  if (INTERRUPTION_WORDS.has(a) || INTERRUPTION_WORDS.has(b)) return false;
  const joined = `${a}${b}`;
  if (joined === target) return true;
  return (
    allowTypo && joined.length >= 5 && target.length >= 5 && editDistanceAtMostOne(joined, target)
  );
}

/**
 * Matches one contiguous passage with both ends anchored so corrections or new instructions break
 * the match. Allows bounded internal recognition errors in longer passages, never editing over
 * interruption words or digits.
 */
function matchesPassage(heard: string[], said: string[]): boolean {
  if (heard.length === 0 || said.length === 0) return false;
  const allowTypo = heard.length >= 4;
  const allowDeletion = heard.length >= 5;
  const allowArbitrarySub = heard.length >= 6;
  const maxEdits = heard.length >= 9 ? 2 : heard.length >= 4 ? 1 : 0;

  const canAlignFrom = (start: number): boolean => {
    const memo = new Map<number, number>();
    const stride = said.length + 1;
    const minEdits = (hi: number, si: number, used: number): number => {
      if (used > maxEdits) return Infinity;
      if (hi === heard.length) return used;
      if (si >= said.length) return Infinity;
      const key = hi * stride + si;
      const bestSeen = memo.get(key);
      if (bestSeen !== undefined && bestSeen <= used) return Infinity;
      memo.set(key, used);

      const h = heard[hi]!;
      const s = said[si]!;
      const isBoundary = hi === 0 || hi === heard.length - 1;
      let best = Infinity;

      if (h === s) {
        best = Math.min(best, minEdits(hi + 1, si + 1, used));
      } else if (isCloseToken(h, s, allowTypo)) {
        // Inflection/typo at a boundary on short utterances stays zero-cost only for exact inflections.
        const cost = isInflectionPair(h, s) ? 0 : 1;
        best = Math.min(best, minEdits(hi + 1, si + 1, used + cost));
      }

      if (hi + 1 < heard.length && isCompoundMatch(h, heard[hi + 1]!, s, allowTypo)) {
        const cost = `${h}${heard[hi + 1]!}` === s ? 0 : 1;
        best = Math.min(best, minEdits(hi + 2, si + 1, used + cost));
      }
      if (
        si + 1 < said.length &&
        !INTERRUPTION_WORDS.has(h) &&
        isCompoundMatch(s, said[si + 1]!, h, allowTypo)
      ) {
        const cost = `${s}${said[si + 1]!}` === h ? 0 : 1;
        best = Math.min(best, minEdits(hi + 1, si + 2, used + cost));
      }

      if (!isBoundary && used < maxEdits) {
        if (allowDeletion) {
          // Skip one word from said (dropped by ASR).
          best = Math.min(best, minEdits(hi, si + 1, used + 1));
        }
        if (allowArbitrarySub && !INTERRUPTION_WORDS.has(h) && !isNumeric(h)) {
          // Substitute one interior word (misheard by ASR).
          if (!isNumeric(s)) best = Math.min(best, minEdits(hi + 1, si + 1, used + 1));
          // Skip one extra interior word in heard (spurious insertion by ASR).
          best = Math.min(best, minEdits(hi + 1, si, used + 1));
        }
      }
      return best;
    };

    return minEdits(0, start, 0) <= maxEdits;
  };

  for (let start = 0; start < said.length; start++) {
    const h0 = heard[0]!;
    const s0 = said[start]!;
    const startsHere =
      h0 === s0 ||
      isCloseToken(h0, s0, allowTypo) ||
      (heard.length >= 2 && isCompoundMatch(h0, heard[1]!, s0, allowTypo)) ||
      (start + 1 < said.length && isCompoundMatch(s0, said[start + 1]!, h0, allowTypo));
    if (startsHere && canAlignFrom(start)) return true;
  }
  return false;
}

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(
        row[j]! + 1,
        next[j - 1]! + 1,
        row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    row = next;
  }
  return row[b.length]!;
}

/**
 * The word being played, as recognition may write its leak: itself, or a letter or two off
 * ("shoes" for "shows"). A different word is the person's, however alike the words around it, and
 * so is one that starts differently ("uninstall" over "install").
 */
function isLeakOf(heard: string, played: string, partial: boolean): boolean {
  if (heard === played || isInflectionPair(heard, played)) return true;
  if (isNumeric(heard) || isNumeric(played) || INTERRUPTION_WORDS.has(heard)) return false;
  if (partial && played.startsWith(heard)) return true;
  const shorter = Math.min(heard.length, played.length);
  if (shorter < 4 || heard[0] !== played[0]) return false;
  return editDistance(heard, played) <= (shorter >= 7 ? 2 : 1);
}

/**
 * Two or three words the speaker leaked and recognition got nearly right, as it does before echo
 * cancellation has settled: they stand in this order in the words playing right now, at most one
 * of three a letter or two off. `partial` lets the last word be only half heard.
 */
function nearlyPlaying(heard: string[], said: string[], partial: boolean): boolean {
  if (heard.length < 2 || heard.length > 3) return false;
  const last = heard.length - 1;
  for (let start = 0; start + last < said.length; start++) {
    let odd = 0;
    const fits = heard.every((word, index) => {
      const played = said[start + index]!;
      const half = partial && index === last;
      if (word !== played && !isInflectionPair(word, played) && !(half && played.startsWith(word)))
        odd++;
      return isLeakOf(word, played, half);
    });
    if (fits && odd <= heard.length - 2) return true;
  }
  return false;
}

/** How far back from the word playing now an echo can still be on its way through recognition. */
const ECHO_LAG_MS = 2_500;

/** One reply, eligible only once the client reports playback. All times are server receipt times. */
export class VoiceEchoGuard {
  private spoken = "";
  private audioMs = 0;
  private startedAt: number | null = null;
  private endedAt: number | null = null;
  private expectedEndAt: number | null = null;
  private cancelledAt: number | null = null;

  readonly turnId: number;

  constructor(turnId: number) {
    this.turnId = turnId;
  }

  audio(text: string, bytes: number, at?: number) {
    // The voice performs its cues; the speaker never says them.
    this.spoken = withoutSpeechTags(text);
    const chunkMs = (bytes * 1_000) / (2 * VOICE_PLAYBACK_SAMPLE_RATE);
    this.audioMs += chunkMs;
    if (this.startedAt !== null) {
      const currentEnd = this.expectedEndAt ?? this.startedAt;
      const base = at !== undefined ? Math.max(currentEnd, at) : currentEnd;
      this.expectedEndAt = base + chunkMs;
    }
  }

  start(at: number) {
    if (this.startedAt !== null) return;
    this.startedAt = at;
    this.expectedEndAt = at + this.audioMs;
  }

  end(at: number) {
    const clamped = this.startedAt !== null ? Math.max(this.startedAt, at) : at;
    this.endedAt = this.endedAt === null ? clamped : Math.max(this.endedAt, clamped);
  }

  /** Marks a server-side flush without locking out a later client `flushed` timestamp. */
  cancel(at: number) {
    this.cancelledAt ??= at;
  }

  private effectiveEndAt(): number | null {
    if (this.startedAt === null) return null;
    if (this.endedAt !== null) return this.endedAt;
    const estimated = this.expectedEndAt ?? this.startedAt + this.audioMs;
    if (this.cancelledAt === null) return estimated;
    return Math.min(estimated, Math.max(this.startedAt, this.cancelledAt) + CANCEL_FLUSH_GRACE_MS);
  }

  isExpired(at: number): boolean {
    const end = this.effectiveEndAt();
    return end !== null && at > end + ECHO_TAIL_MS;
  }

  /** A lone word that is the reply's own sound: the word playing now, and no answer or command. */
  leaked(text: string, at: number, partial: boolean): boolean {
    if (this.startedAt === null || at < this.startedAt || this.isExpired(at)) return false;
    const raw = rawWords(text);
    if (raw.length !== 1 || USER_REPLY.test(raw[0]!) || INTERRUPTION_WORDS.has(raw[0]!))
      return false;
    const playing = this.playingWords(canonicalWords(this.spoken), at);
    return canonicalWords(text).every(
      (word) => !isNumeric(word) && playing.some((played) => isLeakOf(word, played, partial)),
    );
  }

  /** The words playing about now, by how far the audio has got. */
  private playingWords(said: string[], at: number): string[] {
    const from = Math.min(at, this.effectiveEndAt() ?? at) - this.startedAt!;
    const word = (ms: number) => (ms / Math.max(this.audioMs, 1)) * said.length;
    return said.slice(
      Math.max(0, Math.floor(word(from - ECHO_LAG_MS)) - 1),
      Math.ceil(word(from)) + 3,
    );
  }

  classify(text: string, at: number, partial: boolean): "echo" | "pending" | null {
    if (this.startedAt === null || at < this.startedAt || !this.audioMs) return null;
    const end = this.effectiveEndAt();
    if (end === null || at > end + ECHO_TAIL_MS) return null;

    const rawHeard = rawWords(text);
    if (!rawHeard.length || USER_REPLY.test(rawHeard.join(" "))) return null;
    const rawSaid = rawWords(this.spoken);
    const heard = canonicalWords(text);
    const said = canonicalWords(this.spoken);
    if (!matchesPassage(heard, said)) {
      if (!nearlyPlaying(heard, this.playingWords(said, at), partial)) return null;
      return partial ? "pending" : "echo";
    }
    // A shared opening ("the build ...") may still become a real interruption.
    if (partial && rawHeard.length <= 2 && rawHeard.length < rawSaid.length) return "pending";
    if (rawHeard.length === 1 && rawSaid.length > 1) return null;
    return "echo";
  }
}
