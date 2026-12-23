const SOFT_HYPHEN = "\u00AD";
/** Shorter words wrap whole: they fit a line even at the largest text size. */
const SHORTEST = 9;
const VOWEL = /[aeiouyàâäãåæèéêëìíîïòóôöõøœùúûüÿ]/i;
/** Pairs that start a syllable together, so a break falls before them, never between. */
const PAIR = /^(?:[bcdfgkptvw]r|[bcfgkps]l|[cpstgw]h|st|qu)$/i;

function hyphenateWord(word: string): string {
  let out = "";
  let from = 0;
  let index = 1;
  while (index < word.length) {
    if (VOWEL.test(word[index]!) || !VOWEL.test(word[index - 1]!)) {
      index += 1;
      continue;
    }
    let end = index;
    while (end < word.length && !VOWEL.test(word[end]!)) end += 1;
    if (end === word.length) break;
    const run = end - index;
    const opens = run === 1 ? 1 : PAIR.test(word.slice(end - 2, end)) ? 2 : 1;
    const at = end - opens;
    if (at >= 2 && word.length - at >= 3) {
      out += word.slice(from, at) + SOFT_HYPHEN;
      from = at;
    }
    index = end;
  }
  return out + word.slice(from);
}

const hyphenated = new Map<string, string>();

/**
 * The text with places where a long word may break behind a hyphen, as UIKit hyphenates its own
 * labels at the accessibility text sizes. React Native has no hyphenation, so there a word wider than
 * its line is cut between any two letters.
 */
export function withSoftHyphens(text: string): string {
  const known = hyphenated.get(text);
  if (known !== undefined) return known;
  // Paths, addresses and code keep their characters: they are read letter by letter, or copied.
  const next = text.replace(
    /(^|[^\p{L}\p{N}/._@#-])([A-Za-z\u00C0-\u024F]+)(?![\p{L}\p{N}/._@-])/gu,
    (all, before: string, word: string) =>
      word.length < SHORTEST ? all : before + hyphenateWord(word),
  );
  if (hyphenated.size > 500) hyphenated.clear();
  hyphenated.set(text, next);
  return next;
}
