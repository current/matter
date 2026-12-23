/** One simple command of a line: its words without their quotes. */
export interface ShellCommand {
  /** `NAME=value` settings in front of the command. */
  readonly settings: ReadonlyArray<string>;
  readonly words: ReadonlyArray<ShellWord>;
  /** Its output is the next command's input. */
  readonly piped: boolean;
}

interface ShellWord {
  readonly text: string;
  /** Bash may turn it into other words (`*.ts`, `{a,b}`), so its text is not what runs. */
  readonly expands: boolean;
}

/** How Claude quotes a commit message. No line may start like the delimiter except the last. */
const HEREDOC_MESSAGE = /"\$\(cat <<'(\w+)'\n((?:(?!\1)[^\n]*\n)*)\1\n\s*\)"(?=[\s;&|]|$)/y;
const QUIET_REDIRECT =
  /(?:[12]?>>?[ \t]*\/dev\/null|&>[ \t]*\/dev\/null|<[ \t]*\/dev\/null|2>&1|1?>&2)(?=[\s;&|]|$)/y;
/** A plain variable inside double quotes: some text, in one word. */
const QUOTED_VARIABLE = /\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\}|\?)/y;
const RESERVED =
  /^(?:if|then|elif|else|fi|for|while|until|do|done|case|esac|select|function|time|coproc|in|!|\{|\}|\[\[)$/;

/**
 * Splits a line into the simple commands it runs, or answers null when that can't be told for
 * sure: substitutions, subshells, loops, background jobs, files written by a redirect, and
 * variables, except quoted ones that `echo` prints.
 */
export function parseShellChain(line: string): ReadonlyArray<ShellCommand> | null {
  const commands: Array<ShellCommand> = [];
  let settings: Array<string> = [];
  let words: Array<ShellWord> = [];
  let hasVariable = false;
  let word: { text: string; expands: boolean; quoted: boolean } | null = null;
  let at = 0;
  /** After `&&`, `||` or `|`, which need a command to follow. */
  let unfinished = false;
  const current = () => (word ??= { text: "", expands: false, quoted: false });
  const match = (pattern: RegExp) => {
    pattern.lastIndex = at;
    return pattern.exec(line);
  };
  /** False when the word makes the line something other than simple commands. */
  const endWord = (): boolean => {
    if (word === null) return true;
    const { text, expands, quoted } = word;
    word = null;
    if (words.length === 0) {
      if (!quoted && RESERVED.test(text)) return false;
      if (/^\w+(?:\[[^\]]*\])?\+?=/.test(text)) {
        settings.push(text);
        return true;
      }
      if (expands) return false;
    }
    words.push({ text, expands });
    return true;
  };
  const endCommand = (piped: boolean): boolean => {
    if (!endWord() || (words.length === 0 && settings.length === 0)) return false;
    if (hasVariable && (words[0]?.text !== "echo" || settings.length > 0)) return false;
    hasVariable = false;
    commands.push({ settings, words, piped });
    unfinished = false;
    settings = [];
    words = [];
    return true;
  };

  while (at < line.length) {
    const char = line[at]!;
    if (char === " " || char === "\t") {
      if (!endWord()) return null;
      at += 1;
    } else if (char === "\\") {
      const next = line[at + 1];
      if (next === undefined) return null;
      if (next !== "\n") {
        const open = current();
        open.text += next;
        open.quoted = true;
      }
      at += 2;
    } else if (char === "'") {
      const end = line.indexOf("'", at + 1);
      if (end === -1) return null;
      const open = current();
      open.text += line.slice(at + 1, end);
      open.quoted = true;
      at = end + 1;
    } else if (char === '"') {
      const message = match(HEREDOC_MESSAGE);
      if (message !== null) {
        const open = current();
        if (!takesCommitMessage(words, open.text)) return null;
        open.text += message[2]!;
        open.quoted = true;
        at += message[0].length;
        continue;
      }
      const open = current();
      open.quoted = true;
      at += 1;
      while (line[at] !== '"') {
        const inner = line[at];
        const variable = inner === "$" ? match(QUOTED_VARIABLE) : null;
        if (variable !== null) {
          hasVariable = true;
          open.text += variable[0];
          at += variable[0].length;
          continue;
        }
        if (inner === undefined || inner === "$" || inner === "`") return null;
        if (inner === "\\" && /["$`\\\n]/.test(line[at + 1] ?? "")) {
          if (line[at + 1] !== "\n") open.text += line[at + 1]!;
          at += 2;
        } else {
          open.text += inner;
          at += 1;
        }
      }
      at += 1;
    } else if (/[<>&]/.test(char) || (/[12]/.test(char) && word === null)) {
      const quiet = match(QUIET_REDIRECT);
      if (quiet !== null) {
        if (!endWord()) return null;
        at += quiet[0].length;
      } else if (line.startsWith("&&", at)) {
        if (!endCommand(false)) return null;
        at += 2;
        unfinished = true;
      } else if (/[12]/.test(char)) {
        current().text += char;
        at += 1;
      } else {
        return null;
      }
    } else if (char === "|") {
      const or = line[at + 1] === "|";
      if (line[at + 1] === "&" || !endCommand(!or)) return null;
      at += or ? 2 : 1;
      unfinished = true;
    } else if (char === ";") {
      if (!endCommand(false)) return null;
      at += 1;
    } else if (char === "\n") {
      if (!endWord()) return null;
      if ((words.length > 0 || settings.length > 0) && !endCommand(false)) return null;
      at += 1;
    } else if (char === "#" && word === null) {
      while (at < line.length && line[at] !== "\n") at += 1;
    } else if (/[$`()\r]/.test(char)) {
      return null;
    } else {
      const open = current();
      open.text += char;
      open.expands ||=
        /[*?[]/.test(char) || (char === "{" && /^\{\S*(?:,|\.\.)/.test(line.slice(at)));
      at += 1;
    }
  }
  if (!endWord()) return null;
  if ((words.length > 0 || settings.length > 0) && !endCommand(false)) return null;
  return unfinished ? null : commands;
}

/** Whether the next word is the value of a `git commit`'s `-m`. */
function takesCommitMessage(words: ReadonlyArray<ShellWord>, started: string): boolean {
  if (words[0]?.text !== "git" || words[1]?.text !== "commit") return false;
  return (
    started === "--message=" ||
    (started === "" && /^(?:-[aqsv]*m|--message)$/.test(words.at(-1)!.text))
  );
}
