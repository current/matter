const HEX_ESCAPE = /^[0-9a-f]{1,6}/i;
const NAME_CHARACTER = /[-\w\u0080-\uffff]/;
const PLAIN_NAME = /^-?[a-z_][-\w]*$|^--[-\w]*$/i;

/** The CSS name at `start` (escapes included) as written and as the browser reads it. */
function readName(value: string, start: number): { end: number; name: string } | null {
  let index = start;
  let name = "";
  while (index < value.length) {
    const character = value[index]!;
    if (NAME_CHARACTER.test(character)) {
      name += character;
      index += 1;
      continue;
    }
    if (character !== "\\") break;
    const next = value[index + 1];
    if (next === undefined || /[\n\r\f]/.test(next)) return null;
    const hex = HEX_ESCAPE.exec(value.slice(index + 1, index + 7))?.[0];
    if (!hex) {
      name += next;
      index += 2;
      continue;
    }
    const code = Number.parseInt(hex, 16);
    name += code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    index += 1 + hex.length;
    if (value.startsWith("\r\n", index)) index += 2;
    else if (/[ \t\n\r\f]/.test(value[index] ?? "")) index += 1;
  }
  return { end: index, name };
}

/**
 * A declaration value spelled the way the browser reads it, so checks on function and variable
 * names see the real ones: comments become spaces and escaped names are written out. Strings and
 * names that need their escapes (`var(--w-1\/2)`) stay as written. Null when a value can't be
 * respelled safely.
 */
export function plainDesignCssValue(value: string): string | null {
  if (!value.includes("\\") && !value.includes("/*")) return value;
  let result = "";
  let index = 0;
  while (index < value.length) {
    const character = value[index]!;
    if (character === '"' || character === "'") {
      let end = index + 1;
      while (end < value.length && value[end] !== character) {
        if (/[\n\r\f]/.test(value[end]!)) return null;
        end += value[end] === "\\" ? 2 : 1;
      }
      result += value.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (value.startsWith("/*", index)) {
      const end = value.indexOf("*/", index + 2);
      result += " ";
      index = end < 0 ? value.length : end + 2;
      continue;
    }
    if (character !== "\\" && !NAME_CHARACTER.test(character)) {
      result += character;
      index += 1;
      continue;
    }
    const read = readName(value, index);
    if (!read) return null;
    const written = value.slice(index, read.end);
    const calls = value[read.end] === "(";
    let name = written;
    if (written.includes("\\")) {
      if (PLAIN_NAME.test(read.name) || (/^\d/.test(written) && /^[-\w]+$/.test(read.name)))
        name = read.name;
      else if (calls || (read.name.startsWith("--") && !written.startsWith("--"))) return null;
    }
    result += name;
    index = read.end;
    // An unquoted url(…) is one token: comments and quotes mean nothing inside it.
    if (calls && name.toLowerCase() === "url") {
      const open = /^\(\s*/.exec(value.slice(index))![0];
      if (!/["']/.test(value[index + open.length] ?? "")) {
        const end = value.indexOf(")", index);
        const token = value.slice(index, end < 0 ? value.length : end + 1);
        result += token;
        index += token.length;
      }
    }
  }
  return result;
}
