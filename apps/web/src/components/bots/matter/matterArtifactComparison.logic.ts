import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { diffLines } from "diff";
import { readTableDocument } from "./matterArtifactTable.logic";

type Revision = Pick<MatterBotArtifactDetail, "kind" | "title" | "content">;

interface CellChange {
  row: string;
  column: string;
  before: string;
  after: string;
}

function simpleTable(content: string) {
  // Keep synchronous Markdown parsing off the large-input source diff path.
  if (content.length > 16 * 1024 || !content.includes("|")) return null;
  const doc = readTableDocument(content);
  return !doc.unsupported && doc.tables.length === 1 ? doc.tables[0] : null;
}

// Grid values can still contain inline Markdown. Avoid showing syntax or hiding spacing edits.
function plainText(text: string) {
  return text.trim() === text && !/[`*_~[\]<>\\$]|&[#\w]+;/.test(text);
}

function uniqueLabels(labels: string[]) {
  const keys = labels.map((label) => label.replace(/\s+/g, " ").toLowerCase());
  return labels.every((label) => label && plainText(label)) && new Set(keys).size === keys.length;
}

function compareCells(before: string, after: string) {
  const left = simpleTable(before);
  const right = left && simpleTable(after);
  if (
    !left ||
    !right ||
    before.slice(0, left.start) !== after.slice(0, right.start) ||
    before.slice(left.end) !== after.slice(right.end) ||
    left.eol !== right.eol ||
    left.divider.source !== right.divider.source ||
    left.rows[0]!.source !== right.rows[0]!.source ||
    left.rows.length !== right.rows.length
  )
    return null;

  const headers = left.rows[0]!.cells;
  if (!uniqueLabels(headers) || !uniqueLabels(left.rows.slice(1).map((row) => row.cells[0]!)))
    return null;

  const changes: CellChange[] = [];
  for (let i = 1; i < left.rows.length; i++) {
    const oldRow = left.rows[i]!;
    const newRow = right.rows[i]!;
    if (oldRow.source === newRow.source) continue;
    const row = oldRow.cells[0]!;
    if (oldRow.raw[0] !== newRow.raw[0]) return null;
    const previousCount = changes.length;
    for (let j = 1; j < headers.length; j++) {
      if (oldRow.raw[j] === newRow.raw[j]) continue;
      const column = headers[j]!;
      const from = oldRow.cells[j]!;
      const to = newRow.cells[j]!;
      if (from === to || !plainText(from) || !plainText(to)) return null;
      changes.push({ row, column, before: from, after: to });
      if (changes.length > 64) return null;
    }
    if (changes.length === previousCount) return null;
  }
  return changes.length ? changes : null;
}

function sourceChanges(before: string, after: string) {
  const parts = diffLines(before, after, { maxEditLength: 640, timeout: 50 });
  let line = 1;
  return parts?.flatMap((part) => {
    const first = line;
    line += part.count;
    // A long unchanged run stays one text node. Only edited lines need individual markers.
    if (!part.added && !part.removed) return [{ line: first, marker: "", text: part.value }];
    return part.value
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .map((text, index) => ({
        line: first + index,
        marker: part.added ? "+" : "−",
        text,
      }));
  });
}

export function compareArtifactRevisions(before: Revision, after: Revision) {
  const title = before.title === after.title ? null : { before: before.title, after: after.title };
  const source =
    before.content === after.content ? [] : sourceChanges(before.content, after.content);
  const cells =
    source?.length && before.kind === "doc" && after.kind === "doc"
      ? compareCells(before.content, after.content)
      : null;
  return { title, source, cells };
}
