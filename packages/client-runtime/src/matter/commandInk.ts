interface InkToken {
  readonly content: string;
  readonly color?: string | null | undefined;
}

const SPACE = /\s/u;

/**
 * The shell lexer leaves `@`, `:` and `*` inside a word unscoped, so `@t3tools/web` draws its `@`
 * in the theme's foreground beside an argument's colour and reads as a gap. A piece in that
 * foreground takes the colour of the word it touches, before it or else after it.
 */
export function withJoinedWordInk<Token extends InkToken>(
  line: ReadonlyArray<Token>,
  themeForeground: string | undefined,
): Token[] {
  const foreground = themeForeground?.toLowerCase();
  const tokens = [...line];
  const unscoped = tokens.map(
    (token) => token.color?.toLowerCase() === foreground && !SPACE.test(token.content),
  );
  const join = (index: number, from: number) => {
    const source = tokens[from];
    if (!source || unscoped[from]) return;
    const touches =
      from < index
        ? !SPACE.test(source.content.at(-1) ?? " ")
        : !SPACE.test(source.content[0] ?? " ");
    if (!touches) return;
    tokens[index] = { ...tokens[index]!, color: source.color };
    unscoped[index] = false;
  };
  for (let index = 0; index < tokens.length; index += 1)
    if (unscoped[index]) join(index, index - 1);
  for (let index = tokens.length - 1; index >= 0; index -= 1)
    if (unscoped[index]) join(index, index + 1);
  return tokens;
}
