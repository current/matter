// oxlint-disable effecttsgo/global-date -- conversion of explicit instants to UTC calendar dates
const STAMP = /\(saved (\d{4}-\d{2}-\d{2})(?:, ends (.+))?\)$/;

/**
 * The date in the last time zone to reach it. Members of a Space can be a day apart, so an
 * entry ends only once its last day is over for all of them.
 */
export function latestEndedDate(now: Date): string {
  return new Date(now.getTime() - 12 * 3600_000).toISOString().slice(0, 10);
}

/** One entry with the date it was saved and, for a temporary one, the date or event that ends it. */
export function stampMemoryEntry(content: string, today: string, until = ""): string {
  const end = until
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^until\s+/i, "")
    .replace(/[()]/g, "");
  // An entry that ends is one line, so it leaves memory whole.
  const text = withoutStamp((end ? content.replace(/\s+/g, " ") : content).trim());
  const ends = !end
    ? ""
    : isDate(end) || isInstant(end)
      ? `, ends ${end}`
      : `, ends when ${end.replace(/^when\s+/i, "")}`;
  return `${text} (saved ${today}${ends})`;
}

export function withoutStamp(entry: string): string {
  // Trimmed apart from the pattern, so a long run of spaces can't make it backtrack.
  const stamp = STAMP.exec(entry);
  return stamp ? entry.slice(0, stamp.index).trimEnd() : entry;
}

/** The fact and its end without the saved date, so saving the same entry another day is a repeat. */
export function withoutSavedDate(entry: string): string {
  const stamp = STAMP.exec(entry);
  return stamp ? `${withoutStamp(entry)}${stamp[2] ? ` (ends ${stamp[2]})` : ""}` : entry;
}

function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

function isInstant(value: string) {
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}
function endDate(line: string): string | null {
  const end =
    STAMP.exec(line.trimEnd())?.[2] ??
    /\buntil:\s*(\d{4}-\d{2}-\d{2}(?:T[^\s)\]]+)?)/i.exec(line)?.[1];
  return end && (isDate(end) || isInstant(end)) ? end : null;
}

/** Splits memory into entries still in force and those whose end date is before today. */
export function splitEndedEntries(
  content: string,
  today: string,
  now: Date,
): { current: string; ended: string[] } {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const ended: string[] = [];
  const current: string[] = [];
  for (const line of lines) {
    const end = endDate(line);
    if (end && (isDate(end) ? end < today : Date.parse(end) <= now.getTime())) ended.push(line);
    else current.push(line);
  }
  if (!ended.length) return { current: content, ended };
  return { current: current.join("\n"), ended };
}
