import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** Bounds how old a shared answer can get when something outside this server changes the repository. */
const ANSWER_TTL_MS = 30_000;
const COMMIT_ANSWER_TTL_MS = 24 * 60 * 60_000;
const COMMIT_ANSWER_LIMIT = 5_000;
const COMMIT_ANSWER_MAX_CHARS = 64 * 1024;

export interface GitAnswer {
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export interface GitQuestion {
  readonly cwd: string;
  readonly args: ReadonlyArray<string>;
  readonly env?: NodeJS.ProcessEnv | undefined;
  readonly stdin?: unknown;
  readonly progress?: unknown;
  readonly allowNonZeroExit?: boolean | undefined;
}

/** Builds answers from a listing. Absent where the runner only repeats what Git said. */
export interface DeriveGitAnswer<R, E> {
  readonly list: (args: ReadonlyArray<string>) => Effect.Effect<R, E>;
  readonly answer: (exitCode: 0 | 1, stdout: string) => R;
}

export interface SharedGitReads {
  /** Answers `question` from what this repository already said, or runs it. */
  readonly ask: <R extends GitAnswer, E>(
    lane: string,
    question: GitQuestion,
    run: Effect.Effect<R, E>,
    derive?: DeriveGitAnswer<R, E>,
  ) => Effect.Effect<R, E>;
  /** Drops what the repository at `cwd` said, before and after the sweep itself changes it. */
  readonly forget: (cwd: string) => Effect.Effect<void>;
}

/**
 * Set while the cleanup sweep looks for reasons to keep worktrees. Shared answers can be seconds
 * old, so they may only decide to keep one: deleting anything needs this unset.
 */
export const SharedGitReads = Context.Reference<SharedGitReads | null>("t3/matter/SharedGitReads", {
  defaultValue: () => null,
});

// Subcommands that change no remote, configuration, branch or remote-tracking ref.
const HARMLESS = new Set([
  "add",
  "blame",
  "cat-file",
  "check-ignore",
  "commit-tree",
  "diff",
  "diff-files",
  "diff-index",
  "diff-tree",
  "for-each-ref",
  "grep",
  "hash-object",
  "log",
  "ls-files",
  "ls-remote",
  "ls-tree",
  "merge-base",
  "read-tree",
  "rev-list",
  "rev-parse",
  "show",
  "show-ref",
  "status",
  "update-index",
  "var",
  "version",
  "write-tree",
]);

const changesRepository = (args: ReadonlyArray<string>) => {
  let index = 0;
  while (index < args.length && args[index]!.startsWith("-"))
    index += ["-c", "-C", "--git-dir", "--work-tree"].includes(args[index]!) ? 2 : 1;
  const command = args[index];
  if (command === undefined || HARMLESS.has(command)) return false;
  const [verb] = args.slice(index + 1);
  if (command === "remote") return verb !== undefined && verb !== "-v" && verb !== "get-url";
  // Removing or pruning a worktree leaves branches and configuration as they are.
  if (command === "worktree") return verb !== "list" && verb !== "remove" && verb !== "prune";
  if (command === "symbolic-ref") return verb !== "--quiet" || args.length > index + 3;
  if (command === "config") {
    const options = args.slice(index + 1).filter((arg) => arg.startsWith("-"));
    return !options.some((option) => /^--(?:get|list|default)/.test(option));
  }
  return true;
};

// Shared answers die with any Git write this server makes outside the sweep, in any repository.
let writes = 0;
const noteWrite = (cwd: string) =>
  Effect.flatMap(SharedGitReads, (shared) =>
    shared === null ? Effect.sync(() => void writes++) : shared.forget(cwd),
  );

/** The single hook Git runners call: with no sweep in this fiber it only notices writes. */
export const throughSharedGitReads = <R extends GitAnswer, E>(
  lane: string,
  question: GitQuestion,
  run: Effect.Effect<R, E>,
  derive?: DeriveGitAnswer<R, E>,
): Effect.Effect<R, E> =>
  changesRepository(question.args)
    ? noteWrite(question.cwd).pipe(Effect.andThen(run), Effect.ensuring(noteWrite(question.cwd)))
    : Effect.flatMap(SharedGitReads, (shared) =>
        shared === null ? run : shared.ask(lane, question, run, derive),
      );

type Subject = "config" | "refs" | "refs-with-upstream" | "commits" | "worktree";

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const SHARED_REF = /^refs\/(?:heads|remotes)(?:\/[^*?[\\\s~^:]+)?$/;
const REF_FORMAT = /^--format=(?:%(?:00|\((?:refname|objectname|upstream(?::[a-z]+)?)\)))+$/;
const WORKTREE_STATE = new Set([
  "index",
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "MERGE_AUTOSTASH",
  "BISECT_LOG",
]);

/** What a command reads, or null for anything whose answer is not known to be shareable. */
const subjectOf = (args: ReadonlyArray<string>): Subject | null => {
  const [command, ...rest] = args;
  switch (command) {
    case "remote":
      return rest.length === 0 ||
        (rest.length === 1 && rest[0] === "-v") ||
        (rest[0] === "get-url" && rest[1] === "--" && rest.length === 3)
        ? "config"
        : null;
    case "config":
      return (rest.length === 2 && (rest[0] === "--get" || rest[0] === "--get-regexp")) ||
        (rest.length === 3 && rest[0] === "-z" && rest[1] === "--get-all")
        ? "config"
        : null;
    case "for-each-ref": {
      const refs = rest.filter((arg) => arg !== "--count=1");
      const [format, ...patterns] = refs;
      return format !== undefined &&
        REF_FORMAT.test(format) &&
        patterns.length > 0 &&
        patterns.every((pattern) => SHARED_REF.test(pattern))
        ? format.includes("(upstream")
          ? "refs-with-upstream"
          : "refs"
        : null;
    }
    case "rev-parse": {
      if (
        rest.length > 0 &&
        rest.length % 2 === 0 &&
        rest.every((arg, index) =>
          index % 2 === 0 ? arg === "--git-path" : WORKTREE_STATE.has(arg),
        )
      )
        return "worktree";
      if (rest[0] !== "--verify") return null;
      const revision = rest.at(-1)!;
      if (rest.length === 2 && revision === "HEAD^{commit}") return "worktree";
      return rest
        .slice(1, -1)
        .every((option) => option === "--quiet" || option === "--symbolic-full-name") &&
        SHARED_REF.test(revision.replace(/\^\{commit\}$/, ""))
        ? "refs"
        : null;
    }
    case "symbolic-ref":
      return rest.length === 2 && rest[0] === "--quiet" && rest[1] === "HEAD" ? "worktree" : null;
    case "merge-base":
      return rest.length === 3 &&
        rest[0] === "--is-ancestor" &&
        SHA.test(rest[1]!) &&
        SHA.test(rest[2]!)
        ? "commits"
        : null;
    case "rev-list": {
      const range = rest[2]?.split("...") ?? [];
      return rest.length === 3 &&
        rest[0] === "--cherry-pick" &&
        rest[1] === "--right-only" &&
        range.length === 2 &&
        range.every((commit) => SHA.test(commit))
        ? "commits"
        : null;
    }
    default:
      return null;
  }
};

const complete = (answer: GitAnswer) =>
  (answer.exitCode === 0 || answer.exitCode === 1) &&
  answer.stderr === "" &&
  !answer.stdoutTruncated &&
  !answer.stderrTruncated;

interface Remembered {
  readonly at: number;
  readonly writes: number;
  readonly answer: GitAnswer;
}
interface Repository {
  readonly answers: Map<string, Remembered>;
  forgotten: number;
}

/** Answers about commits named by their full hash, which no later commit, fetch or push changes. */
export type CommitAnswers = Map<string, { readonly at: number; readonly answer: GitAnswer }>;
export const makeCommitAnswers = (): CommitAnswers => new Map();

const OIDS_FORMAT = "--format=%(refname)%00%(objectname)";

/** One sweep's memory. Make a new one for each sweep. */
export const makeSharedGitReads = Effect.fn("SharedGitReads.make")(function* (
  commitAnswers: CommitAnswers,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const repositories = new Map<string, Repository>();
  const repositoryOf = (id: string) => {
    let repository = repositories.get(id);
    if (repository === undefined)
      repositories.set(id, (repository = { answers: new Map(), forgotten: 0 }));
    return repository;
  };
  // Repositories whose ref listing is too long to read whole ask for each branch alone.
  const unlistable = new Set<string>();
  const lines = new WeakMap<GitAnswer, ReadonlyArray<string>>();
  const linesOf = (answer: GitAnswer) => {
    let split = lines.get(answer);
    if (split === undefined) lines.set(answer, (split = answer.stdout.split("\n").slice(0, -1)));
    return split;
  };

  const readLine = (file: string) =>
    fs.readFileString(file).pipe(
      Effect.map((content) => content.replace(/\r?\n$/, "")),
      Effect.orElseSucceed(() => null),
    );
  // Read from the folder itself every time, so a moved, replaced or removed worktree is never
  // mistaken for the one that stood there.
  const layoutOf = Effect.fnUntraced(function* (cwd: string) {
    const dotGit = path.join(cwd, ".git");
    const pointer = yield* readLine(dotGit);
    const target =
      pointer === null
        ? dotGit
        : pointer.startsWith("gitdir: ")
          ? path.resolve(cwd, pointer.slice("gitdir: ".length))
          : null;
    if (target === null) return null;
    const gitDir = yield* fs.realPath(target).pipe(Effect.orElseSucceed(() => null));
    if (gitDir === null) return null;
    const common = yield* readLine(path.join(gitDir, "commondir"));
    const commonDir =
      common === null
        ? gitDir
        : yield* fs.realPath(path.resolve(gitDir, common)).pipe(Effect.orElseSucceed(() => null));
    return commonDir === null ? null : { gitDir, commonDir };
  });

  const remember = Effect.fnUntraced(function* <R extends GitAnswer, E>(
    id: string,
    key: string,
    run: Effect.Effect<R, E>,
  ) {
    const repository = repositoryOf(id);
    const at = yield* Clock.currentTimeMillis;
    const known = repository.answers.get(key);
    if (known !== undefined && known.writes === writes && at - known.at < ANSWER_TTL_MS)
      return known.answer as R;
    const before = { writes, forgotten: repository.forgotten };
    const answer = yield* run;
    if (complete(answer) && repository.forgotten === before.forgotten)
      repository.answers.set(key, { at, writes: before.writes, answer });
    return answer;
  });
  const forget = Effect.fnUntraced(function* (cwd: string) {
    const layout = yield* layoutOf(cwd);
    for (const [id, repository] of repositories) {
      // Without a layout it could be any of them.
      if (layout !== null && id !== layout.commonDir && !id.startsWith("cwd:")) continue;
      repository.forgotten++;
      repository.answers.clear();
    }
  });

  const askCommits = Effect.fnUntraced(function* <R extends GitAnswer, E>(
    key: string,
    commonDir: string,
    run: Effect.Effect<R, E>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const known = commitAnswers.get(key);
    if (known !== undefined && now - known.at < COMMIT_ANSWER_TTL_MS) return known.answer as R;
    const answer = yield* run;
    // Deepening a shallow clone or adding grafts gives a commit other parents.
    for (const file of ["shallow", "info/grafts"])
      if (yield* fs.exists(path.join(commonDir, file)).pipe(Effect.orElseSucceed(() => true)))
        return answer;
    if (complete(answer) && answer.stdout.length <= COMMIT_ANSWER_MAX_CHARS) {
      commitAnswers.delete(key);
      commitAnswers.set(key, { at: now, answer });
      if (commitAnswers.size > COMMIT_ANSWER_LIMIT)
        commitAnswers.delete(commitAnswers.keys().next().value!);
    }
    return answer;
  });

  const ask: SharedGitReads["ask"] = Effect.fnUntraced(function* (lane, question, run, derive) {
    const { args, cwd } = question;
    // A runner fails or returns a non-zero exit by this, so the two never share an answer.
    const lenient = question.allowNonZeroExit === true ? "lenient" : "strict";
    const subject =
      question.stdin === undefined &&
      question.progress === undefined &&
      Object.keys(question.env ?? {}).every((name) => name === "LC_ALL" || name === "LANGUAGE")
        ? subjectOf(args)
        : null;
    if (subject === null) return yield* run;
    const layout = yield* layoutOf(cwd);
    // A folder below its checkout's root shares only with itself.
    if (layout === null)
      return subject === "worktree"
        ? yield* run
        : yield* remember(`cwd:${cwd}`, [lane, lenient, ...args].join("\0"), run);
    const { gitDir, commonDir } = layout;
    const listing = (scope: string, listArgs: ReadonlyArray<string>) =>
      derive === undefined
        ? Effect.succeed(null)
        : remember(commonDir, [lane, scope, ...listArgs].join("\0"), derive.list(listArgs)).pipe(
            Effect.map((answer) => (answer.exitCode === 0 && complete(answer) ? answer : null)),
            Effect.orElseSucceed(() => null),
          );
    const answered = (exitCode: 0 | 1, stdout: string) =>
      derive === undefined || (exitCode === 1 && question.allowNonZeroExit !== true)
        ? run
        : Effect.succeed(derive.answer(exitCode, stdout));

    // Per-worktree configuration and conditional includes can give each worktree its own answer.
    const configOf = Effect.gen(function* () {
      const list = ["config", "--list", "-z"];
      const shared = yield* listing(commonDir, list);
      if (shared === null) return { scope: gitDir, entries: null };
      const parse = (answer: GitAnswer) => answer.stdout.split("\0").slice(0, -1);
      const entries = parse(shared);
      if (
        !entries.some(
          (entry) =>
            entry.startsWith("includeif.") || entry.startsWith("extensions.worktreeconfig"),
        )
      )
        return { scope: commonDir, entries };
      const own = yield* listing(`${gitDir}\0own`, list);
      return { scope: `${gitDir}\0own`, entries: own === null ? null : parse(own) };
    });
    const refLines = Effect.fnUntraced(function* (scope: string, format: string) {
      if (unlistable.has(commonDir)) return null;
      const refs = yield* listing(scope, [
        "for-each-ref",
        format.replace("--format=", "--format=%(refname) "),
        "refs/heads",
        "refs/remotes",
      ]);
      if (refs === null) {
        if (derive !== undefined) unlistable.add(commonDir);
        return null;
      }
      return linesOf(refs);
    });
    const oidOf = Effect.fnUntraced(function* (ref: string) {
      const line = (yield* refLines(commonDir, OIDS_FORMAT))?.find((entry) =>
        entry.startsWith(`${ref} `),
      );
      const oid = line?.split("\0")[1];
      return oid !== undefined && SHA.test(oid) ? oid : null;
    });

    if (subject === "commits") {
      const key = [lane, lenient, commonDir, ...args].join("\0");
      const [command, , commit, base] = args;
      if (command === "merge-base" && derive !== undefined && !commitAnswers.has(key)) {
        // Every branch at once: whether `base` contains the commit a listed branch is on.
        const tips = yield* refLines(commonDir, OIDS_FORMAT);
        const tip = `\0${commit}`;
        if (tips?.some((line) => line.startsWith("refs/heads/") && line.endsWith(tip))) {
          const merged = yield* listing(commonDir, [
            "for-each-ref",
            OIDS_FORMAT,
            `--merged=${base}`,
            "refs/heads",
          ]);
          if (merged !== null)
            return yield* answered(linesOf(merged).some((line) => line.endsWith(tip)) ? 0 : 1, "");
        }
      }
      return yield* askCommits(key, commonDir, run);
    }

    if (subject === "worktree") {
      if (derive === undefined) return yield* run;
      if (args[1] === "--git-path")
        return yield* answered(
          0,
          args
            .filter((_arg, index) => index > 0 && index % 2 === 0)
            .map((name) => `${path.join(gitDir, name)}\n`)
            .join(""),
        );
      const head = /^ref: (refs\/heads\/\S+)$/.exec(
        (yield* readLine(path.join(gitDir, "HEAD"))) ?? "",
      )?.[1];
      // Detached, or a ref storage that keeps HEAD elsewhere.
      if (head === undefined || head === "refs/heads/.invalid") return yield* run;
      if (args[0] === "symbolic-ref") return yield* answered(0, `${head}\n`);
      const oid = yield* oidOf(head);
      return oid === null ? yield* run : yield* answered(0, `${oid}\n`);
    }

    if (subject === "refs") {
      const ref = args.at(-1)!;
      if (args[0] === "rev-parse" && !args.includes("--symbolic-full-name")) {
        // Git keeps only commits under refs/heads; other refs can name any object.
        const branch = ref.startsWith("refs/heads/") ? ref.replace(/\^\{commit\}$/, "") : ref;
        const oid = branch.endsWith("^{commit}") ? null : yield* oidOf(branch);
        if (oid !== null) return yield* answered(0, `${oid}\n`);
      }
    }
    const scope = subject === "refs" ? { scope: commonDir, entries: null } : yield* configOf;
    if (args[0] === "for-each-ref") {
      const [format, ...patterns] = args.slice(1).filter((arg) => arg !== "--count=1");
      if (patterns.every((pattern) => pattern.split("/").length > 2)) {
        const lines = yield* refLines(scope.scope, format!);
        if (lines !== null) {
          const found = lines.filter((line) => {
            const ref = line.slice(0, line.indexOf(" "));
            return patterns.some((pattern) => ref === pattern || ref.startsWith(`${pattern}/`));
          });
          return yield* answered(
            0,
            (args.includes("--count=1") ? found.slice(0, 1) : found)
              .map((line) => `${line.slice(line.indexOf(" ") + 1)}\n`)
              .join(""),
          );
        }
      }
    }
    const branchKey = args[0] === "config" && args[1] === "--get" ? args[2]! : null;
    const branchSetting = branchKey && /^branch\.(.+)\.(remote|merge)$/.exec(branchKey);
    if (branchSetting && scope.entries !== null) {
      const value = scope.entries.findLast(
        (entry) => entry === branchKey || entry.startsWith(`${branchKey}\n`),
      );
      if (value === undefined) return yield* answered(1, "");
      if (value !== branchKey) return yield* answered(0, `${value.slice(branchKey!.length + 1)}\n`);
    }
    return yield* remember(commonDir, [lane, lenient, scope.scope, ...args].join("\0"), run);
  });
  return { ask, forget } satisfies SharedGitReads;
});
