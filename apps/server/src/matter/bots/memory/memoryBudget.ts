export const botMemoryTools: readonly string[] = [
  "matter_bot_remember",
  "matter_bot_memory_search",
  "matter_bot_memory_read",
  "matter_bot_scratchpad_list",
  "matter_bot_scratchpad_add",
  "matter_bot_scratchpad_update",
];

export const MEMORY_ARCHIVE_RESPONSE_MAX_BYTES = 8_000;

export const byteLength = (value: string) => Buffer.byteLength(value);
const codePointLength = (value: string) => Array.from(value).length;

/**
 * Honor explicit byte limits when passed. Otherwise count Unicode code points
 * so an entry's allowance does not depend on its UTF-8 encoding.
 */
export function botMemoryBudget(maxBytes?: number) {
  if (maxBytes !== undefined) {
    return { limit: maxBytes, inline: maxBytes, unit: "byte", measure: byteLength } as const;
  }
  return {
    limit: 16_000,
    inline: 4_000,
    unit: "character",
    measure: codePointLength,
  } as const;
}

/**
 * How much durable memory a prompt carries before the rest is left out: 32 KiB, or four times the
 * configured per-document allowance when that is more, so a full memory still leaves room for shared memory.
 */
export function agentMemoryMaxBytes(): number {
  return Math.max(32 * 1024, 4 * botMemoryBudget().inline);
}

export function truncateUtf8(text: string, limit: number, side: "start" | "end" = "end") {
  const bytes = Buffer.from(text);
  if (bytes.length <= limit) return text;
  let start = side === "start" ? bytes.length - limit : 0;
  let end = side === "end" ? limit : bytes.length;
  while (start < end && (bytes[start]! & 0xc0) === 0x80) start++;
  while (end > start && end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(start, end).toString();
}

export function escapePromptData(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Text a model copied out of escaped prompt data, back as it was stored. */
export function unescapePromptData(value: string): string {
  return value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
