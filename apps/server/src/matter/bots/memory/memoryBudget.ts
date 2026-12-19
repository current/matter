export const botMemoryTools: readonly string[] = [
  "matter_bot_remember",
  "matter_bot_memory_search",
  "matter_bot_memory_read",
  "matter_bot_scratchpad_list",
  "matter_bot_scratchpad_add",
  "matter_bot_scratchpad_update",
];
export const memoryLimit = (path: string) =>
  path === "ARCHIVE.md" ? 32_000 : path === "USER.md" ? 4_000 : 16_000;
export const byteLength = (value: string) => Buffer.byteLength(value);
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
