/** A role prompt's first line, as a row's second line reads it. */
export function roleLine(rolePrompt: string): string | null {
  const line = rolePrompt
    .split("\n")
    .map((part) => part.replace(/^#+\s*/, "").trim())
    .find((part) => part.length > 0);
  return line ?? null;
}
