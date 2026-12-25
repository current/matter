// In a chat, what is said goes to that chat's agent word for word. Only words that name another
// place leave it, and what they carry is always a stretch of what was said.

const LEAD_IN =
  /^(?:(?:hey|ok|okay)[, ]+)?(?:matter[, ]+)?(?:(?:please|can you|could you|would you|will you)[, ]+)*/i;

const LAUNCH =
  /^(?:(?:start|open|create|launch|spin up|kick off|make) (?:a |another |one )?(?:new )?(?:(?:claude|codex|coding|background) )?thread|(?:start|launch|spin up|kick off) (?:a |an |another |one )?(?:new )?(?:(?:claude|codex|coding|background) )?agent|(?:have|ask|get) (?:an|another|a new|a coding|a background) agent)(?: in (?:the |my )?(.+?)(?: project)?)?(?:$|[,:.]? (?:to|for|and|on|about)(?: |$)|[,:.] )(.*)$/is;

export interface VoiceLaunchWords {
  /** Everything after the words that ask for a thread; "" when nothing was. */
  readonly task: string;
  readonly project: string | null;
}

/** "Start a Claude thread to fix the build": a new thread, asked for in as many words. */
export function voiceLaunchWords(utterance: string): VoiceLaunchWords | null {
  const match = LAUNCH.exec(
    utterance
      .trim()
      .replace(LEAD_IN, "")
      .replace(/[.!?]+$/, ""),
  );
  return match ? { task: (match[2] ?? "").trim(), project: match[1]?.trim() ?? null } : null;
}

export interface VoiceNamedDestination {
  readonly name: string;
  /** "thread" when the words say thread or chat; a bare name can only be a bot's. */
  readonly kind: "thread" | "bot";
  readonly text: string;
}

const NAMED_THREAD =
  /^(?:(?:tell|ask|message) (?:the )?(.+?) (?:thread|chat|bot)|send (?:a message |this )?to (?:the )?(.+?) (?:thread|chat|bot))(?:[,:]? (?:that|to|saying)|[,:])? (.+)$/is;
const NAMED_BOT = /^(?:tell|ask|message) (\S+(?: \S+)?) (?:that|to) (.+)$/is;

/** "Tell the Design thread that …", "Ask Rex to …": who it names and what it says to them. */
export function voiceNamedDestination(utterance: string): VoiceNamedDestination | null {
  const text = utterance.trim().replace(LEAD_IN, "");
  const thread = NAMED_THREAD.exec(text);
  if (thread) return { name: (thread[1] ?? thread[2])!, kind: "thread", text: thread[3]!.trim() };
  const bot = NAMED_BOT.exec(text);
  return bot ? { name: bot[1]!, kind: "bot", text: bot[2]!.trim() } : null;
}

const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/['’]/g, "")
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether a spoken name is this title: all of it, or an opening or run of whole words in it. */
export function voiceNameMatches(name: string, title: string): "exact" | "part" | null {
  const spoken = words(name).join(" ");
  const full = words(title).join(" ");
  if (!spoken || !full) return null;
  if (spoken === full) return "exact";
  return spoken.length >= 4 && ` ${full} `.includes(` ${spoken} `) ? "part" : null;
}

/** The one entry a spoken name means; null when none does, or when several might. */
export function pickVoiceName<Entry>(
  name: string,
  entries: ReadonlyArray<Entry>,
  titleOf: (entry: Entry) => string,
): Entry | null {
  const exact = entries.filter((entry) => voiceNameMatches(name, titleOf(entry)) === "exact");
  if (exact.length > 0) return exact.length === 1 ? exact[0]! : null;
  const part = entries.filter((entry) => voiceNameMatches(name, titleOf(entry)) === "part");
  return part.length === 1 ? part[0]! : null;
}
