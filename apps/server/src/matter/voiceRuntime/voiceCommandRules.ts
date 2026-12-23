import type { VoiceNativeAction } from "../../../../../matter/voice-assistant/runtimeProtocol.ts";

/** What the rules decided for one confirmed utterance; `null` from the router means "ask the model". */
export type VoiceRuleOutcome =
  | { readonly kind: "action"; readonly action: VoiceNativeAction; readonly spoken: string }
  /** A name matched only weakly: ask back instead of acting on a guess. */
  | { readonly kind: "ask"; readonly spoken: string; readonly suggestion: string };

export interface VoiceAppMatch {
  readonly name: string;
  readonly score: number;
}

// Above this an app name is acted on; between WEAK and STRONG the runtime asks back.
export const APP_MATCH_STRONG = 0.8;
export const APP_MATCH_WEAK = 0.45;

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/\.app$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** Best installed app for a spoken name, scored 0–1. */
export function matchVoiceAppName(
  spoken: string,
  apps: ReadonlyArray<string>,
): VoiceAppMatch | null {
  const query = normalize(spoken)
    .replace(/^(the|my) /, "")
    .replace(/ app$/, "");
  if (query.length === 0) return null;
  let best: VoiceAppMatch | null = null;
  for (const name of apps) {
    const candidate = normalize(name);
    if (candidate.length === 0) continue;
    let score: number;
    if (candidate === query) score = 1;
    else if (candidate.split(" ").includes(query) || candidate.startsWith(`${query} `)) score = 0.9;
    else {
      const distance = levenshtein(query, candidate);
      score = 1 - distance / Math.max(query.length, candidate.length);
    }
    if (
      best === null ||
      score > best.score ||
      (score === best.score && name.length < best.name.length)
    )
      best = { name, score };
  }
  return best;
}

const OPENING =
  /\b(?:open|launch|go to|visit|pull up|bring up|take me|show|browse|navigate|load|search|google|look up)\b/i;
const COMMON_SUBDOMAINS = new Set(["www", "docs", "mail", "help", "support", "app", "en", "m"]);

/** Whether the user asked to open something and named this address's site. */
export function heardVoiceUrl(utterance: string, url: URL): boolean {
  if (!OPENING.test(utterance)) return false;
  const words = normalize(utterance).split(" ");
  const heard = (name: string) =>
    words.some((_, start) =>
      [1, 2, 3, 4].some((size) => words.slice(start, start + size).join("") === name),
    );
  const labels = url.hostname.split(".");
  const names = labels.length > 1 ? labels.slice(0, -1) : labels;
  return names.every(
    (label, index) =>
      (index < names.length - 1 && COMMON_SUBDOMAINS.has(label)) || heard(label.replace(/-/g, "")),
  );
}

/** Whether the user's own words are about the clipboard. */
export const heardVoiceClipboard = (utterance: string) =>
  /\b(?:clip ?board|paste ?board|cop(?:y|ied)|pasted?)\b/i.test(utterance);

const MEDIA: ReadonlyArray<readonly [RegExp, "play_pause" | "next" | "previous", string]> = [
  [/^(pause|play|resume|stop)( the)?( music| song| track| playback| it)?$/, "play_pause", "Done."],
  [
    /^(next|skip)( this)?( song| track)?$|^skip( this)?( song| track)?$|^play the next (song|track)$/,
    "next",
    "Skipping.",
  ],
  [
    /^(previous|last|go back a)( song| track)$|^play the previous (song|track)$/,
    "previous",
    "Going back.",
  ],
];

const VOLUME_WORDS: Record<string, number> = {
  zero: 0,
  ten: 10,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  "a hundred": 100,
  "one hundred": 100,
};

function parseVolume(text: string): number | null {
  const digits = text.match(/(\d{1,3})\s*(%|percent)?/);
  if (digits) return Math.min(100, Number(digits[1]));
  for (const [word, value] of Object.entries(VOLUME_WORDS))
    if (new RegExp(`\\b${word}\\b`).test(text)) return value;
  return null;
}

/**
 * Deterministic commands that need no model: media keys, volume and opening or switching apps.
 * `currentVolume` lets "louder"/"quieter" step from the real level when the caller knows it.
 */
export function routeVoiceCommand(
  utterance: string,
  apps: ReadonlyArray<string>,
  currentVolume: number | null = null,
): VoiceRuleOutcome | null {
  const text = utterance
    .toLowerCase()
    .replace(/^(hey matter|matter|okay|ok|so|um|uh|please|can you|could you)[,\s]+/g, "")
    .replace(/[.!?]+$/, "")
    .replace(/\s+please$/, "")
    .trim();
  if (text.length === 0 || text.split(" ").length > 9) return null;

  for (const [pattern, key, spoken] of MEDIA) {
    if (pattern.test(text))
      return { kind: "action", action: { kind: "media", target: key }, spoken };
  }

  if (/^(mute|silence)( the)?( sound| audio| volume)?$/.test(text))
    return { kind: "action", action: { kind: "set_volume", level: 0 }, spoken: "Muted." };
  if (/\bvolume\b|\b(louder|quieter)\b/.test(text)) {
    const level = parseVolume(text);
    if (level !== null && /\b(to|at|volume)\b/.test(text))
      return { kind: "action", action: { kind: "set_volume", level }, spoken: `Volume ${level}.` };
    const base = currentVolume ?? 50;
    if (/\b(up|louder|raise|increase)\b/.test(text))
      return {
        kind: "action",
        action: { kind: "set_volume", level: Math.min(100, base + 15) },
        spoken: "Louder.",
      };
    if (/\b(down|quieter|lower|decrease)\b/.test(text))
      return {
        kind: "action",
        action: { kind: "set_volume", level: Math.max(0, base - 15) },
        spoken: "Quieter.",
      };
  }

  const open = text.match(/^(open|launch|start|switch to|go to|bring up|show me|focus)\s+(.+)$/);
  if (open) {
    const verb = open[1]!;
    const target = open[2]!.replace(/\s+(app|window)$/, "");
    if (/^(a |the )?(new )?(thread|chat|agent|task)\b/.test(target)) return null;
    if (/\.(com|org|dev|io|net)\b|^https?:/.test(target)) return null;
    const match = matchVoiceAppName(target, apps);
    if (match === null || match.score < APP_MATCH_WEAK) return null;
    // "Show me what broke" only sounds like an app; asking back is for words that open one.
    if (match.score < APP_MATCH_STRONG && !/^(?:open|launch|switch to|focus)$/.test(verb))
      return null;
    if (match.score < APP_MATCH_STRONG)
      return { kind: "ask", spoken: `Did you mean ${match.name}?`, suggestion: match.name };
    const focus = verb === "switch to" || verb === "focus";
    return {
      kind: "action",
      action: { kind: focus ? "focus_app" : "open_app", target: match.name },
      spoken: `${focus ? "Switching to" : "Opening"} ${match.name}.`,
    };
  }
  return null;
}
