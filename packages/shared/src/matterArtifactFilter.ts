import { escapeUTF8 } from "entities/escape";

// A predicate describes one comparison, or two searches of the same query. Resolve
// fields against map locals here so the frame never receives property paths.
export function artifactFilter(predicate: string, states: Map<string, string>) {
  const arrow = /^(?:\(\s*(\w+)\s*\)|(\w+))\s*=>\s*([\s\S]+)$/.exec(predicate.trim());
  if (!arrow) return null;
  const item = arrow[1] ?? arrow[2]!;
  const body = arrow[3]!.trim();
  const equal = /^(?:(\w+)\s*===\s*("[^"]*"|'[^']*')\s*\|\|\s*)?(\w+)(\.\w+)?\s*===\s*(\w+)$/.exec(
    body,
  );
  if (equal) {
    if (equal[3] !== item || (equal[1] && equal[1] !== equal[5])) return null;
    return bind(equal[5]!, "equal", [equal[4] ?? ""], equal[2]?.slice(1, -1));
  }
  const terms = body.split(/\s*\|\|\s*/);
  if (terms.length > 2) return null;
  const fields: string[] = [];
  let query;
  let mode;
  for (const term of terms) {
    const match =
      /^(\w+)(\.\w+)?(\.toLowerCase\(\))?\.includes\(\s*(\w+)(\.toLowerCase\(\))?\s*\)$/.exec(term);
    if (!match || match[1] !== item || match[3] !== match[5]) return null;
    const kind = match[3] ? "fold" : "includes";
    if (query && (match[4] !== query || mode !== kind)) return null;
    query = match[4]!;
    mode = kind;
    fields.push(match[2] ?? "");
  }
  return query && mode ? bind(query, mode, fields) : null;

  function bind(query: string, mode: string, fields: string[], all?: string) {
    const initial = states.get(query);
    if (initial === undefined || query === item) return null;
    const attrs =
      `data-matter-filter="${query}" data-mode="${mode}" data-start="${escapeUTF8(initial)}"` +
      (all === undefined ? "" : ` data-all="${escapeUTF8(all)}"`);
    return (row: string, locals: Map<string, string | number>) => {
      let result = attrs;
      for (const [i, field] of fields.entries()) {
        const value = locals.get(row + field);
        if (typeof value !== "string" || value.length > 1024) return null;
        const text = mode === "fold" ? value.toLowerCase() : value;
        result += ` data-field${i}="${escapeUTF8(text)}"`;
      }
      return result;
    };
  }
}
