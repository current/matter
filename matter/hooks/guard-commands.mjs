#!/usr/bin/env node
// PreToolUse guard for Bash: blocks the commands Matter's rules forbid because they cannot be
// undone (AGENTS.md "The three ways to hurt yourself", matter/CONTEXT.md). Every message names the
// command to use instead. It catches mistakes, it is not a security boundary: a script that does
// the same thing inside is not seen. Plain paths are covered by the deny rules in settings.json.

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { runGuard } from "./run-guard.mjs";
import { resolveCommands } from "./shell-commands.mjs";

const TEMPORARY = ["/tmp", "/private/tmp", NodeOS.tmpdir(), NodeFS.realpathSync(NodeOS.tmpdir())];

const deny = (reason) => ({ allow: false, reason: `Matter guard: ${reason}` });
const name = (words) => words[0]?.split("/").at(-1) ?? "";

/** @param {{ tool_input?: { command?: string }, cwd?: string }} payload */
export function evaluateCommand(payload, { home = NodeOS.homedir(), temporary = TEMPORARY } = {}) {
  const source = String(payload?.tool_input?.command ?? "");
  const env = new Map([
    ["HOME", home],
    ["TMPDIR", NodeOS.tmpdir()],
  ]);
  const expand = (word) =>
    word
      .replace(/^~(?=\/|$)/, home)
      .replace(/\$(?:(\w+)|\{(\w+)\})/g, (whole, a, b) => env.get(a ?? b) ?? whole);

  let cwd = payload?.cwd ?? process.cwd();
  const scopes = [];
  const commands = resolveCommands(source);
  for (const [index, command] of commands.entries()) {
    if (command.scope === 1) scopes.push(cwd);
    if (command.scope === -1) cwd = scopes.pop() ?? cwd;
    if (command.scope) continue;
    for (const [key, value] of command.sets) env.set(key, expand(value));
    const words = command.words.map(expand);
    const program = name(words);
    if (program === "cd" || program === "pushd") {
      cwd = resolveDir(cwd, words.find((word, at) => at > 0 && !word.startsWith("-")) ?? home);
      continue;
    }
    const reason =
      killReason(words, command, commands.slice(0, index)) ??
      databaseReason(words, command, cwd, home) ??
      (program === "git" ? gitReason(words, command, cwd, temporary) : null);
    if (reason) return deny(reason);
  }
  return { allow: true };
}

// A directory only known when the command runs is null, except a fresh temporary one.
function resolveDir(cwd, dir) {
  if (/^\$\(\s*mktemp\b/.test(dir)) return NodeOS.tmpdir();
  if (dir.includes("$")) return null;
  if (NodePath.isAbsolute(dir)) return dir;
  return cwd === null ? null : NodePath.resolve(cwd, dir);
}

const KILL_HELP =
  "another agent, dev server or this session can match the pattern. Kill only a PID you captured at spawn (`cmd & echo $!`) or your port's owner (`lsof -nP -iTCP:<port> -sTCP:LISTEN`, on Linux `ss -H -ltnp`) once its working folder is your worktree.";
// `-P 12`, `-g 12` and `-s 12` pick processes by parent, group and session id, not by name.
const BY_ID = /^-[Pgs]\d*$|^--(?:parent|pgroup|session)\b/;

const findsByPattern = (text) =>
  (/\bpgrep\b/.test(text) && !/\bpgrep\s+(?:-\S+\s+)*?-[Pgs]/.test(text)) ||
  /\bpidof\b/.test(text) ||
  (/\bps\b/.test(text) && /\b(?:grep|rg|awk)\b/.test(text));

function killReason(words, command, before) {
  const program = name(words);
  if (program === "killall") return `\`killall\` kills by name, and ${KILL_HELP}`;
  if (program === "pkill") {
    return words.some((word) => BY_ID.test(word))
      ? null
      : `\`pkill\` kills by pattern: ${KILL_HELP}`;
  }
  const viaXargs = program === "xargs" && words.some((word) => word === "kill" || word === "pkill");
  if (!viaXargs && program !== "kill") return null;
  if (words[1] === "-0" || words[1] === "-l") return null;
  const targets = words.slice(1);
  const earlier = before.flatMap((entry) => entry.words ?? []).join(" ");
  // `$x` left over here came from `read` or an earlier call, so look at what the line ran before.
  const unknown = viaXargs || targets.some((word) => /^\$\{?\w/.test(word));
  return targets.some((word) => word.includes("$(") && findsByPattern(word)) ||
    (unknown && findsByPattern(earlier))
    ? `this kills processes found by pattern: ${KILL_HELP}`
    : null;
}

const DATABASE_HELP =
  "it is the database of the running app, which holds this chat. Read it with `sqlite3 -readonly`, or copy it and change the copy (`vp run migrate-dev-db`).";
const INTERPRETERS = /^(?:node|bun|deno|python[\d.]*|ruby|perl)$/;

function databaseReason(words, command, cwd, home) {
  const program = name(words);
  const live = [".t3", ".antimatter", ".matter"].map((dir) => NodePath.join(home, dir, "userdata"));
  const absolute = (word) => (cwd === null ? word : NodePath.resolve(cwd, word));
  const inLive = (word) => live.some((dir) => absolute(word).startsWith(`${dir}/`));
  const isDatabase = (word) => inLive(word) && /sqlite/.test(word);
  const args = words.slice(1);

  if (program === "sqlite3") {
    const readOnly = args.some(
      (word) => /^--?readonly$/.test(word) || /mode=ro|immutable=1/.test(word),
    );
    const target = args.some((word) =>
      isDatabase(word.replace(/^file:(?:\/\/)?/, "").split("?")[0]),
    );
    return target && !readOnly
      ? `\`sqlite3\` opens this file for writing, and ${DATABASE_HELP}`
      : null;
  }
  const deletes =
    program === "rm" ||
    (program === "find" && args.some((word) => word === "-delete" || word === "rm"));
  if (deletes) {
    const recursive =
      program === "find" || args.some((word) => /^-\w*[rR]|^--recursive$/.test(word));
    const paths = args.filter((word) => !word.startsWith("-"));
    const hit = paths.some(
      (word) =>
        (recursive &&
          (inLive(word) || live.some((dir) => `${dir}/`.startsWith(`${absolute(word)}/`)))) ||
        (inLive(word) && /sqlite|\*/.test(word)),
    );
    return hit
      ? `this deletes the live app's data (userdata in ~/.t3, ~/.antimatter or ~/.matter).`
      : null;
  }
  if (INTERPRETERS.test(program)) {
    const inline = args.some((word) => /^-[cep]$|^--eval$/.test(word))
      ? args.join("\n")
      : command.heredoc;
    const path = new RegExp(
      `(?:~|\\$\\{?HOME\\}?|${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})/\\.(?:t3|antimatter|matter)/userdata/[^\\s"'\`]*\\.sqlite`,
    );
    if (path.test(inline) && !/mode=ro|immutable=1|read_?only/i.test(inline)) {
      return `this script opens the live file without \`mode=ro\` or \`readOnly\`, and ${DATABASE_HELP}`;
    }
  }
  return null;
}

function gitReason(words, command, start, temporary) {
  let dir = start;
  let at = 1;
  while (words[at]?.startsWith("-")) {
    if (words[at] === "-C") dir = resolveDir(dir, words[at + 1] ?? ".");
    at += words[at] === "-C" || words[at] === "-c" ? 2 : 1;
  }
  const subcommand = words[at];
  const args = words.slice(at + 1);

  if (subcommand === "commit") {
    return /^\s*co-authored-by:/im.test([...args, command.heredoc].join("\n"))
      ? "leave out the `Co-Authored-By` trailer, whoever asked for it: matter/land.mjs refuses to push it."
      : null;
  }
  const check = { stash, reset, checkout, switch: switchBranch, restore, clean, worktree }[
    subcommand
  ];
  if (!check) return null;
  // Repositories in the temp folder are throwaway fixtures.
  if (dir !== null && isTemporary(dir, temporary)) return null;
  return check(args, dir, temporary);
}

function isTemporary(dir, temporary) {
  let real = dir;
  try {
    real = NodeFS.realpathSync(dir);
  } catch {
    // Created by the same command: compare the path as written.
  }
  return temporary.some((root) => [dir, real].some((path) => `${path}/`.startsWith(`${root}/`)));
}

const git = (dir, args) => {
  const result = NodeChildProcess.spawnSync("git", args, {
    cwd: dir,
    encoding: "utf8",
    timeout: 10_000,
  });
  return result.status === 0 ? result.stdout : "";
};

const UNKNOWN_DIR =
  "write the folder as a literal path, so the guard can check it for uncommitted work.";
const listed = (files) =>
  files.slice(0, 5).join(", ") + (files.length > 5 ? `, +${files.length - 5} more` : "");
const discards = (files) =>
  `this throws away uncommitted work that git cannot bring back: ${listed(files)}. Use \`git stash push -m "<your tag>" -- <paths>\`, which resets the files too and keeps a copy, or commit first.`;

/** Changed tracked files the command would overwrite. A deleted file loses nothing when restored. */
function overwritten(dir, paths, { index }) {
  const entries = git(dir, [
    "status",
    "--porcelain",
    "-z",
    "--untracked-files=no",
    "--",
    ...paths,
  ]).split("\0");
  const files = [];
  for (let at = 0; at < entries.length; at += 1) {
    const [staged, unstaged] = entries[at];
    if (entries[at] === "") continue;
    const changed = (state) => state !== " " && state !== "D";
    if (changed(unstaged) || (index && changed(staged))) files.push(entries[at].slice(3));
    if (staged === "R" || staged === "C") at += 1;
  }
  return files;
}

function wouldOverwrite(dir, paths, options) {
  if (dir === null) return UNKNOWN_DIR;
  const files = overwritten(dir, paths, options);
  return files.length > 0 ? discards(files) : null;
}

function stash(args) {
  const [action = "push"] = args.filter((word) => !word.startsWith("-"));
  if (action === "pop" || action === "clear") {
    return `the stash is shared by every worktree, so \`git stash ${action}\` can take another agent's work. Find yours with \`git stash list --format='%H %gs'\`, then \`git stash apply <sha>\`.`;
  }
  if (action === "drop" && args.length < 2) {
    return "the stash is shared by every worktree: name the entry to drop (`git stash drop stash@{n}`) after finding yours by its tag.";
  }
  const saves =
    args.length === 0 || args[0].startsWith("-") || action === "push" || action === "save";
  const tagged =
    args.some((word) => /^-\w*m|^--message/.test(word)) || (action === "save" && args.length > 1);
  return saves && !tagged
    ? 'the stash is shared by every worktree: tag your entry (`git stash push -m "<your tag>" -- <paths>`), or make a WIP commit.'
    : null;
}

function reset(args, dir) {
  if (!args.includes("--hard")) return null;
  const reason = wouldOverwrite(dir, [], { index: true });
  return (
    reason && `${reason} To move the branch and keep local edits, use \`git reset --keep <ref>\`.`
  );
}

const isForce = (word) => /^-[a-zA-Z]*f/.test(word) || word === "--force";
const keepsWork = (args) =>
  args.some((word) => ["--ours", "--theirs", "-p", "--patch"].includes(word));

function checkout(args, dir) {
  if (keepsWork(args)) return null;
  const separator = args.indexOf("--");
  const before = (separator === -1 ? args : args.slice(0, separator)).filter(
    (word) => !word.startsWith("-"),
  );
  let paths = separator === -1 ? [] : args.slice(separator + 1);
  let fromCommit = before.length > 0;
  if (paths.length === 0) {
    if (args.some(isForce)) return wouldOverwrite(dir, [], { index: true });
    if (
      args.some((word) => /^-[bBtd]$|^--(?:orphan|track|detach)$/.test(word)) ||
      before.length === 0
    )
      return null;
    if (dir === null) return before.includes(".") ? UNKNOWN_DIR : null;
    fromCommit = git(dir, ["rev-parse", "--verify", "--quiet", `${before[0]}^{commit}`]) !== "";
    paths = fromCommit ? before.slice(1) : before;
    // Switching branches carries local edits along or refuses.
    if (paths.length === 0) return null;
  }
  return wouldOverwrite(dir, paths, { index: fromCommit });
}

function switchBranch(args, dir) {
  return args.some((word) => isForce(word) || word === "--discard-changes")
    ? wouldOverwrite(dir, [], { index: true })
    : null;
}

function restore(args, dir) {
  if (keepsWork(args)) return null;
  const staged = args.some((word) => word === "--staged" || /^-\w*S/.test(word));
  const worktree = args.some((word) => word === "--worktree" || /^-\w*W/.test(word));
  if (staged && !worktree) return null;
  const paths = args.filter(
    (word, at) => !word.startsWith("-") && !["-s", "--source"].includes(args[at - 1]),
  );
  const source = args.some((word) => /^-s|^--source/.test(word));
  return wouldOverwrite(dir, paths, { index: staged || source });
}

function clean(args, dir) {
  const flags = args.filter((word) => /^-\w/.test(word)).join("");
  if (!args.some(isForce) || flags.includes("n") || args.includes("--dry-run")) return null;
  if (dir === null) return UNKNOWN_DIR;
  const rest = args.filter((word) => !/^-\w+$/.test(word) && word !== "--force");
  const preview = (ignored) =>
    git(dir, ["clean", flags.includes("d") ? "-nd" : "-n", ...(ignored ? [ignored] : []), ...rest])
      .split("\n")
      .flatMap((line) =>
        line.startsWith("Would remove ") ? [line.slice("Would remove ".length)] : [],
      );
  // Build output can go; untracked work, .env and a worktree's dev data cannot be rebuilt.
  const files = [
    ...(flags.includes("X") ? [] : preview("")),
    ...(/x/i.test(flags)
      ? preview("-X").filter((file) => /(?:^|\/)\.(?:env|t3)\b/.test(file))
      : []),
  ];
  return files.length > 0
    ? `this deletes files git has no copy of: ${listed(files)}. Remove your own files by name, or keep a copy with \`git stash push -u -m "<your tag>" -- <paths>\`.`
    : null;
}

function worktree(args, dir, temporary) {
  if (args[0] !== "remove" || !args.some(isForce)) return null;
  const target = args.slice(1).find((word) => !word.startsWith("-"));
  const path = target ? resolveDir(dir, target) : null;
  if (path === null) return UNKNOWN_DIR;
  if (isTemporary(path, temporary) || !NodeFS.existsSync(path)) return null;
  const files = git(path, ["status", "--porcelain"])
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3));
  return files.length > 0
    ? `that worktree has uncommitted work, maybe another agent's: ${listed(files)}. Commit it on its branch first.`
    : null;
}

runGuard(import.meta.filename, evaluateCommand);
