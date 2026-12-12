import { parseMarkdownWithMath } from "./markdownMath.ts";

// Keep the number of mounted inputs bounded, even for dense, untrusted documents.
export const MAX_TABLE_CELLS = 5000;

interface Row {
  source: string;
  raw: string[];
  cells: string[];
}

export interface ArtifactTable {
  start: number;
  end: number;
  eol: string;
  rows: Row[];
  divider: Row;
}

interface TableDocument {
  content: string;
  tables: ArtifactTable[];
  unsupported: boolean;
}

function decodeCell(raw: string) {
  return raw
    .replace(/\\+\|?/g, (run) =>
      run.endsWith("|") ? "\\".repeat((run.length - 2) / 2) + "|" : run,
    )
    .replace(/&#(32|38);/g, (_, code) => (code === "32" ? " " : "&"));
}

function encodeCell(value: string) {
  return value
    .replace(/&(?=#(?:32|38);)/g, "&#38;")
    .replace(/^ +|(?<! ) +$/g, (spaces) => "&#32;".repeat(spaces.length))
    .replace(/\\+\|?|\|/g, (run) =>
      run.endsWith("|") ? "\\".repeat(run.length * 2 - 1) + "|" : run,
    );
}

// Retain authored syntax in untouched cells, including entities inside inline code.
function makeRow(raw: string[], source = "| " + raw.join(" | ") + " |"): Row {
  return { source, raw, cells: raw.map(decodeCell) };
}

function readRow(source: string): Row | null {
  const raw: string[] = [];
  let start = 0;
  const field = (end: number) => source.slice(start, end).replace(/^[ \t]+|(?<![ \t])[ \t]+$/g, "");
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\\") {
      i++;
    } else if (source[i] === "|") {
      const value = field(i);
      if (start || value) raw.push(value);
      start = i + 1;
    }
  }
  if (!start) return null;
  const last = field(source.length);
  if (last) raw.push(last);
  return makeRow(raw, source);
}

function readTable(source: string, start: number, width: number): ArtifactTable | null {
  const eol = source.match(/\r\n?|\n/)?.[0];
  if (!eol || !width) return null;
  const lines = source.split(eol);
  const rows: Row[] = [];
  let divider: Row | undefined;
  let length = 0;
  for (const [index, line] of lines.entries()) {
    if (/[\r\n]/.test(line)) return null;
    const row = readRow(line);
    // GFM can include trailing prose as an implicit one-cell row. Never write over it.
    if (!row && index > 1 && !lines.slice(index).some((rest) => rest.includes("|"))) break;
    if (!row || row.cells.length !== width) return null;
    if (index === 1) divider = row;
    else rows.push(row);
    if (rows.length * width > MAX_TABLE_CELLS) return null;
    length += (index ? eol.length : 0) + line.length;
  }
  return divider ? { start, end: start + length, eol, rows, divider } : null;
}

export function readTableDocument(content: string): TableDocument {
  const tables: ArtifactTable[] = [];
  let unsupported = false;
  const bom = content.startsWith("\uFEFF") ? 1 : 0;
  try {
    const tree = parseMarkdownWithMath(content);
    for (const node of tree.children) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) continue;
      const source = content.slice(start + bom, end + bom);
      if (node.type === "table") {
        const table = readTable(source, start + bom, node.children[0]?.children.length ?? 0);
        if (table) tables.push(table);
        else unsupported = true;
      } else if (node.type !== "code" && /^(?=[^\r\n]*\|)(?=[^\r\n]*-)[ \t>|:-]+$/m.test(source)) {
        unsupported = true;
      }
    }
  } catch {
    return { content, tables: [], unsupported: true };
  }
  return { content, tables, unsupported };
}

export function appendTable(content: string) {
  const eol = content.match(/\r\n?|\n/)?.[0] ?? "\n";
  const gap =
    !content || content.endsWith(eol + eol) ? "" : content.endsWith(eol) ? eol : eol + eol;
  const row = makeRow(["", "", ""]).source;
  const start = content.length + gap.length;
  const next = readTableDocument(
    content + gap + [row, "| --- | --- | --- |", row, row, row].join(eol),
  );
  // An open fence or HTML block can swallow an appended table.
  return next.tables.at(-1)?.start === start ? next : null;
}

export function updateTable(
  doc: TableDocument,
  index: number,
  table: ArtifactTable,
): TableDocument {
  const { start, end, rows, divider, eol } = table;
  const lines = rows.map((row) => row.source);
  lines.splice(1, 0, divider.source);
  const source = lines.join(eol);
  const delta = start + source.length - end;
  return {
    ...doc,
    content: doc.content.slice(0, start) + source + doc.content.slice(end),
    tables: doc.tables.map((other, i) => {
      if (i === index) return { ...table, end: end + delta };
      if (i < index) return other;
      return { ...other, start: other.start + delta, end: other.end + delta };
    }),
  };
}

export function editCell(table: ArtifactTable, row: number, column: number, value: string) {
  const rows = [...table.rows];
  const raw = [...rows[row]!.raw];
  raw[column] = encodeCell(value);
  rows[row] = makeRow(raw);
  return { ...table, rows };
}

export function resizeTable(table: ArtifactTable, axis: "row" | "column", remove?: number) {
  const width = table.divider.cells.length;
  if (axis === "row") {
    if (remove === 0) return table;
    const rows = [...table.rows];
    if (remove === undefined) rows.push(makeRow(Array<string>(width).fill("")));
    else rows.splice(remove, 1);
    return { ...table, rows };
  }
  if (remove !== undefined && width === 1) return table;
  const resize = (row: Row, value: string) => {
    const raw = [...row.raw];
    if (remove === undefined) raw.push(value);
    else raw.splice(remove, 1);
    return makeRow(raw);
  };
  return {
    ...table,
    divider: resize(table.divider, "---"),
    rows: table.rows.map((row) => resize(row, "")),
  };
}

export function pasteTable(table: ArtifactTable, row: number, column: number, text: string) {
  if (text.length > 256 * 1024) return "large";
  const lines = text.replace(/(?:\r\n?|\n)$/, "").split(/\r\n?|\n/);
  const fields = lines.map((line) => line.split("\t"));
  const width = Math.max(table.divider.cells.length, column + fields[0]!.length);
  const height = Math.max(table.rows.length, row + fields.length);
  if (width * height > MAX_TABLE_CELLS) return "large";
  const rows = Array.from({ length: height }, (_, i) => {
    const cells = table.rows[i]?.raw ?? [];
    return [...cells, ...Array<string>(width - cells.length).fill("")];
  });
  for (const [i, values] of fields.entries()) {
    if (values.length !== fields[0]!.length) return "invalid";
    for (const [j, field] of values.entries()) {
      if (field.startsWith('"') && !/^"(?:[^"]|"")*"$/.test(field)) return "invalid";
      const value = field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field;
      const target = rows[row + i]!;
      if (target[column + j]) {
        if (table.rows[row + i]?.cells[column + j] !== value) return "occupied";
      } else target[column + j] = encodeCell(value);
    }
  }
  const markers = table.divider.raw;
  return {
    ...table,
    divider:
      width === markers.length
        ? table.divider
        : makeRow([...markers, ...Array<string>(width - markers.length).fill("---")]),
    rows: rows.map((raw, i) => {
      const original = table.rows[i];
      return original && original.raw.length === width && (i < row || i >= row + fields.length)
        ? original
        : makeRow(raw);
    }),
  };
}

export function tableCsv(table: ArtifactTable) {
  const quote = (value: string) => {
    const literal = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
    return '"' + literal.replaceAll('"', '""') + '"';
  };
  return table.rows.map((row) => row.cells.map(quote).join(",")).join("\r\n") + "\r\n";
}
