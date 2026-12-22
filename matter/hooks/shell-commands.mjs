// Splits a Bash tool call into the commands it runs, so a guard sees `git stash` but not the
// words "git stash" inside a commit message, a search pattern or a file being written.

const SEPARATORS = new Set(["\n", ";", "&", "|", "(", ")"]);
const KEYWORDS = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{", "}"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
// Commands that run the command after them, past their own flags and durations.
const WRAPPERS = new Set(["sudo", "env", "timeout", "nice", "nohup", "time", "command", "exec"]);

/**
 * Each command: its words (a `$(...)` stays in them as text), its heredoc and whether a pipe feeds
 * it. `{ scope: 1 }` and `{ scope: -1 }` mark where a subshell, which keeps its own `cd`, starts
 * and ends.
 */
export function shellCommands(source) {
  const commands = [];
  scan(source, 0, null, commands);
  return commands;
}

function scan(source, start, close, commands) {
  let index = start;
  let words = [];
  let word = null;
  let piped = false;
  const heredocs = [];

  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = (nextPiped = false) => {
    endWord();
    if (words.length > 0) commands.push({ words, heredoc: "", piped });
    for (const doc of heredocs) doc.command ??= words.length > 0 ? commands.at(-1) : null;
    words = [];
    piped = nextPiped;
  };
  const substitution = (from, end) => {
    commands.push({ scope: 1 });
    const stop = scan(source, from, end, commands);
    commands.push({ scope: -1 });
    word = (word ?? "") + `$(${source.slice(from, stop - 1)})`;
    return stop;
  };

  let nested = 0;

  while (index < source.length) {
    const char = source[index];
    if (char === close && nested === 0) {
      endCommand();
      return index + 1;
    }
    if (char === "\\") {
      if (source[index + 1] !== "\n") word = (word ?? "") + (source[index + 1] ?? "");
      index += 2;
    } else if (char === "'") {
      const end = source.indexOf("'", index + 1);
      const stop = end === -1 ? source.length : end;
      word = (word ?? "") + source.slice(index + 1, stop);
      index = stop + 1;
    } else if (char === '"') {
      word ??= "";
      index += 1;
      while (index < source.length && source[index] !== '"') {
        if (source[index] === "\\") {
          word += source[index + 1] ?? "";
          index += 2;
        } else if (source.startsWith("$(", index)) {
          index = substitution(index + 2, ")");
        } else if (source[index] === "`") {
          index = substitution(index + 1, "`");
        } else {
          word += source[index];
          index += 1;
        }
      }
      index += 1;
    } else if (source.startsWith("$(", index)) {
      index = substitution(index + 2, ")");
    } else if (char === "`") {
      index = substitution(index + 1, "`");
    } else if (char === "#" && word === null) {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end;
    } else if (source.startsWith("<<<", index)) {
      endWord();
      index += 3;
    } else if (source.startsWith("<<", index)) {
      const match = /^<<(-?)\s*(['"]?)([\w.-]+)\2/.exec(source.slice(index));
      endWord();
      if (match) heredocs.push({ dedent: match[1] === "-", tag: match[3], command: null });
      index += match ? match[0].length : 2;
    } else if (char === ">" || char === "<" || source.startsWith("&>", index)) {
      // A redirect: drop its file descriptor and keep the target out of the arguments.
      if (word !== null && !/^\d+$/.test(word)) endWord();
      word = null;
      const match = /^&?[<>]+[&|]?\s*(?:[\w./~$:{}-]+|"[^"\n]*"|'[^'\n]*')?/.exec(
        source.slice(index),
      );
      index += match ? match[0].length : 1;
    } else if (SEPARATORS.has(char)) {
      const pipe = char === "|" && source[index + 1] !== "|";
      endCommand(pipe);
      if (char === "(") {
        nested += 1;
        commands.push({ scope: 1 });
      } else if (char === ")" && nested > 0) {
        nested -= 1;
        commands.push({ scope: -1 });
      }
      index += 1;
      if (char === "\n") {
        for (const doc of heredocs.splice(0)) {
          const lines = [];
          while (index < source.length) {
            const end = source.indexOf("\n", index);
            const line = source.slice(index, end === -1 ? source.length : end);
            index = end === -1 ? source.length : end + 1;
            if ((doc.dedent ? line.replace(/^\t+/, "") : line) === doc.tag) break;
            lines.push(line);
          }
          if (doc.command) doc.command.heredoc += lines.join("\n");
        }
      }
    } else if (char === " " || char === "\t" || char === "\r") {
      endWord();
      index += 1;
    } else {
      word = (word ?? "") + char;
      index += 1;
    }
  }
  endCommand();
  return index + 1;
}

/** Drops keywords, assignments and wrappers, and opens `bash -c "..."`. */
export function resolveCommands(source, depth = 0) {
  const resolved = [];
  for (const command of shellCommands(source)) {
    if (command.scope) {
      resolved.push(command);
      continue;
    }
    let words = command.words;
    const assignments = [];
    for (;;) {
      if (KEYWORDS.has(words[0])) {
        words = words.slice(1);
        continue;
      }
      const assignment = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(words[0] ?? "");
      if (assignment) {
        assignments.push([assignment[1], assignment[2]]);
        words = words.slice(1);
        continue;
      }
      if (!WRAPPERS.has(words[0]) || words.length < 2) break;
      let next = 1;
      while (/^-|^\d+[smhd]?$/.test(words[next] ?? "")) next += 1;
      words = words.slice(next);
    }
    // A bare assignment lasts; `for x in ...` gives x the words it loops over.
    const sets =
      words[0] === "for" && words[2] === "in"
        ? [[words[1], words.slice(3).join(" ")]]
        : words.length === 0
          ? assignments
          : words[0] === "export"
            ? words.slice(1).flatMap((entry) => {
                const pair = /^(\w+)=([\s\S]*)$/.exec(entry);
                return pair ? [[pair[1], pair[2]]] : [];
              })
            : [];
    const shell = SHELLS.has(words[0]?.split("/").at(-1));
    const inline = shell ? words.findIndex((entry) => /^-\w*c$/.test(entry)) : -1;
    if (inline !== -1 && words[inline + 1] && depth < 3) {
      resolved.push(...resolveCommands(words[inline + 1], depth + 1));
    } else if (shell && command.heredoc && depth < 3) {
      resolved.push(...resolveCommands(command.heredoc, depth + 1));
    } else {
      resolved.push({ ...command, words, sets });
    }
  }
  return resolved;
}
