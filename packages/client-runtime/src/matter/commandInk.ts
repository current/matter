interface InkToken {
  readonly content: string;
  readonly color?: string | null | undefined;
}

const SPACE = /\s/u;
const SYMBOLS = /^[^\p{L}\p{N}\s]+$/u;
const WORD = /[\p{L}\p{N}]/u;

/**
 * The shell lexer leaves `@`, `:` and `*` inside a word unscoped, so `@t3tools/web` draws its `@`
 * in the theme's foreground beside an argument's colour and reads as a gap. Symbols in that
 * foreground take the colour of the word they touch, before them or else after them; operators
 * and brackets lend no colour, and unscoped words (PowerShell paths) keep theirs.
 */
export function withJoinedWordInk<Token extends InkToken>(
  line: ReadonlyArray<Token>,
  themeForeground: string | undefined,
): Token[] {
  const tokens = [...line];
  if (!themeForeground) return tokens;
  const foreground = themeForeground.toLowerCase();
  const unscoped = tokens.map(
    (token) => token.color?.toLowerCase() === foreground && SYMBOLS.test(token.content),
  );
  const joined = tokens.map(() => false);
  const join = (index: number, from: number) => {
    const source = tokens[from];
    if (!source || unscoped[from] || !(joined[from] || WORD.test(source.content))) return;
    const edge = from < index ? source.content.at(-1) : source.content[0];
    if (edge === undefined || SPACE.test(edge)) return;
    tokens[index] = { ...tokens[index]!, color: source.color };
    unscoped[index] = false;
    joined[index] = true;
  };
  for (let index = 0; index < tokens.length; index += 1)
    if (unscoped[index]) join(index, index - 1);
  for (let index = tokens.length - 1; index >= 0; index -= 1)
    if (unscoped[index]) join(index, index + 1);
  return tokens;
}
