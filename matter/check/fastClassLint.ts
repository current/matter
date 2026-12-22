// Preloaded into check:changed's lint step. For every class Tailwind doesn't know, @shadcn/lint's
// no-unknown-classes runs a full edit distance against each of its ~20k class names: 13 ms a class,
// over half of a web lint. This skips the names whose letters alone put them over the budget, so
// the suggestions stay the same. A version whose code differs loads untouched.
import * as NodeModule from "node:module";

const CALL = "const distance = editDistance(value, name);";

// Letters that differ between two words are a lower bound on their edit distance: an insert or
// delete changes one count, a substitution one on each side, a transposition none.
const counts = new Int16Array(65536);
export function lettersApart(a: string, b: string) {
  for (let i = 0; i < a.length; i++) counts[a.charCodeAt(i)]!++;
  let shared = 0;
  for (let i = 0; i < b.length; i++) if (counts[b.charCodeAt(i)]!-- > 0) shared++;
  for (let i = 0; i < a.length; i++) counts[a.charCodeAt(i)] = 0;
  for (let i = 0; i < b.length; i++) counts[b.charCodeAt(i)] = 0;
  return Math.max(a.length, b.length) - shared;
}

export const withLetterFilter = (source: string) =>
  source.split(CALL).length === 2
    ? `import { lettersApart } from ${JSON.stringify(import.meta.url)};\n${source.replace(
        CALL,
        `if (lettersApart(value, name) > budget) continue;\n\t\t${CALL}`,
      )}`
    : source;

NodeModule.registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    // Built-in and CommonJS modules have no source here.
    if (!url.endsWith("/@shadcn/lint/dist/similar.js") || loaded.source == null) return loaded;
    return {
      ...loaded,
      source: withLetterFilter(Buffer.from(loaded.source as Uint8Array).toString()),
    };
  },
});
