import { replaceThreadLinks } from "@t3tools/shared/threadLinks";
import type { useGT } from "gt-react";

/** A memory line as words: no list marker, emphasis or comments, links as their labels. */
export function memoryLineText(line: string): string {
  const text = replaceThreadLinks(line.trim(), (_, label) => label ?? "")
    .replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .trim();
  return text || line.trim();
}

/**
 * A memory file as people name it: "Long-term memory", a topic or playbook by its name ("Release
 * train"), a journal by its day. Chat passages are "Chat message".
 */
export function memoryFileTitle(
  path: string,
  gt: ReturnType<typeof useGT>,
  /** Under a Journal heading, the day alone. */
  journal = false,
): string {
  if (path.startsWith("message/")) return gt`Chat message`;
  if (path === "MEMORY.md") return gt({ context: "a bot's main memory file" })`Long-term memory`;
  if (path === "IDENTITY.md") return gt({ context: "a bot's role file" })`Identity`;
  if (path === "USER.md") return gt({ context: "a bot's user notes file" })`About you`;
  if (path === "ARCHIVE.md") return gt({ context: "a bot's archived memory file" })`Archive`;
  const day = /^journal\/(\d{4})-(\d{2})-(\d{2})\.md$/.exec(path);
  if (day) {
    const date = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
    return journal ? date : gt({ context: "a bot's journal for one day" })`Journal · ${{ date }}`;
  }
  const name = (path.split("/").at(-1) ?? path).replace(/\.md$/, "").replace(/[-_]+/g, " ").trim();
  return name ? name[0]!.toUpperCase() + name.slice(1) : path;
}
