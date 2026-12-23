/**
 * The control messages Matter posts into a cloud session's event stream, shaped as the Claude CLI
 * and claude.ai post them (`POST /v1/code/sessions/{id}/events`). Pure, so tests pin the wire.
 */

import { parseShellChain, type ShellCommand } from "./claudeCloudShell.ts";

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

/** v2 session paths take the `cse_` form of an id; the list reports `session_`. */
export function claudeCloudCodeSessionId(id: string): string {
  return id.startsWith("session_") ? `cse_${id.slice("session_".length)}` : id;
}

/** Every `can_use_tool` request the session still waits on, oldest first. */
export function openToolRequests(
  events: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly requestId: string; readonly request: JsonRecord }> {
  const open = new Map<string, JsonRecord>();
  for (const event of events) {
    if (!isRecord(event)) continue;
    const type = event.type;
    if (type === "control_request") {
      const request = event.request;
      const id = text(event.request_id);
      if (id !== undefined && isRecord(request) && request.subtype === "can_use_tool")
        open.set(id, request);
      continue;
    }
    if (type === "control_response" || type === "control_cancel_request") {
      const response = event.response;
      const id = (isRecord(response) ? response.request_id : undefined) ?? event.request_id;
      if (typeof id === "string") open.delete(id);
      continue;
    }
    if (type === "result") open.clear();
  }
  return [...open].map(([requestId, request]) => ({ requestId, request }));
}

/** Tools that only touch the session's own sandbox: Matter may allow them by itself. */
const SANDBOX_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Edit",
  "MultiEdit",
  "Write",
  "Glob",
  "Grep",
  "NotebookEdit",
  "TodoWrite",
  "Task",
]);

const WRITE_METHOD = String.raw`(?:POST|PUT|PATCH|DELETE)`;

const words = (text: string): ReadonlyArray<string> => text.split(" ");

/**
 * Tools that publish, deploy or message, with the verbs that do it, or null when nearly all of
 * them do. A block list: a tool that isn't here runs unasked, unlike git and `gh`.
 */
const OUTWARD_TOOLS: ReadonlyMap<string, ReadonlySet<string> | null> = new Map(
  (
    [
      [
        "npm pnpm yarn bun npx bunx cargo gem uv poetry hatch flit twine lerna nx turbo make just task " +
          "rake mvn gradle gradlew dotnet vsce ovsx jsr changeset @changesets/cli goreleaser eas",
        "publish upload push deploy release version submit",
      ],
      ["docker docker-compose podman buildah nerdctl", "push login --push registry"],
      ["skopeo crane oras", "push copy cp sync delete"],
      [
        "kubectl oc",
        "apply delete create replace patch edit set scale rollout exec cp run expose drain cordon label annotate",
      ],
      ["helm helmfile", "install upgrade uninstall delete rollback push apply sync destroy"],
      ["terraform tofu terragrunt pulumi cdk", "apply destroy import up deploy"],
      ["fly flyctl", "deploy launch destroy secrets scale machine machines apps"],
      ["netlify wrangler serverless sls sam eb surge", "deploy publish remove delete secret"],
      [
        "aws az gcloud gsutil doctl firebase heroku railway vercel glab gh-pages semantic-release " +
          "release-it np fastlane ssh scp sftp ftp telnet nc ncat netcat socat mail mailx sendmail " +
          "mutt http https xh xhs",
        null,
      ],
    ] as const
  ).flatMap(([tools, verbs]) =>
    words(tools).map((tool) => [tool, verbs === null ? null : new Set(words(verbs))] as const),
  ),
);

/** Whether an outward tool is named with one of its verbs anywhere after it. */
function usesOutwardTool(text: string): boolean {
  const said = text.split(/[\s;&|(){}<>"'`=,]+/);
  return said.some((word, index) => {
    if (word.includes("://")) return false;
    const plain = word.replace(/(?<=.)@.*$/, "");
    const tool = OUTWARD_TOOLS.has(plain) ? plain : plain.replace(/^.*\//, "");
    const verbs = OUTWARD_TOOLS.get(tool);
    if (verbs === undefined) return false;
    if (verbs === null) return true;
    // A script is often named for its verb: `publish-packages`, `deploy.prod`.
    return said
      .slice(index + 1)
      .some((verb) =>
        verb.split(":").some((part) => verbs.has(part.replace(/(?<=\w)[-.].*$/, ""))),
      );
  });
}

/** Requests that write, and copies to another machine. */
const OUTWARD_REQUESTS: ReadonlyArray<RegExp> = [
  new RegExp(
    String.raw`\b(?:curl|wget)\b[^\n;&|]*(?:\s(?:-[A-Za-z]*X|--request)[\s=]*${WRITE_METHOD}\b|\s--method=${WRITE_METHOD}\b|\s(?:-d|-F|-T|--data\S*|--form\S*|--json|--upload-file|--post-data|--post-file)(?:[\s=]|$))`,
    "i",
  ),
  // Short flags run together (`-sd`, `-fsSF`); case matters here, so `-sSf` (fail on error) reads.
  /\bcurl\b[^\n;&|]*\s-[A-Za-z]*[dFT](?:[\s=]|$)/,
  // Bash writes the flag itself: `curl {-d,a=1}`.
  /\b(?:curl|wget)\b[^\n;&|]*\s\{\S*,/,
  /\brsync\b[^\n;&|]*\s\S*:/,
];

/** What `gh` can do without changing anything on GitHub. */
const GH_READ =
  /^(?:(?:-R|--repo)[\s=]\s*\S+\s+)?(?:(?:pr|issue|run|release|repo|workflow|label|gist|cache|ruleset)\s+(?:view|list|status|diff|checks|watch)\b|pr\s+checkout\b|(?:run|release)\s+download\b|(?:repo|gist)\s+clone\b|auth\s+status\b(?!.*\s(?:-t|--show-token)\b)|search\s|status\b|(?:--)?version\b|(?:--)?help\b)/;

/** A request with fields is a POST unless a method says otherwise. */
function isGitHubRead(args: ReadonlyArray<string>): boolean {
  if (args.includes("--")) return false;
  if (args[0] !== "api") return GH_READ.test(args.map(oneWord).join(" "));
  const methods: Array<string> = [];
  let fields = false;
  for (const [index, arg] of args.entries()) {
    const method = /^(?:-i?X|--method(?==|$))=?(.*)$/s.exec(arg);
    if (method !== null) methods.push(method[1] || (args[index + 1] ?? ""));
    else if (/^-\w*X/.test(arg)) return false;
    else fields ||= /^(?:-\w*[fF]|--(?:raw-)?field\b|--input\b)/.test(arg);
  }
  return methods.length > 0 ? methods.every((method) => /^(?:GET|HEAD)$/i.test(method)) : !fields;
}

/** What git does without leaving the checkout. Anything else may be an alias or reach a remote. */
const GIT_LOCAL: ReadonlySet<string> = new Set(
  (
    "add apply blame branch cat-file check-ignore checkout cherry-pick clean commit describe diff " +
    "for-each-ref format-patch log ls-files ls-tree merge merge-base mv reflog reset restore " +
    "rev-list rev-parse revert rm shortlog show show-ref stash status switch tag version worktree"
  ).split(" "),
);

/**
 * The flags each command that may run a program or reach a remote is allowed. Git takes any
 * unambiguous start of a flag (`--u` is `--upload-pack`), so whatever isn't listed asks.
 */
const GIT_REMOTE_FLAG =
  /^(?:-[bfnpqtv]|--(?:all|bare|branch|depth|exit-code|ff|ff-only|force|heads|no-checkout|no-edit|no-ff|no-rebase|no-recurse-submodules|no-tags|progress|prune|quiet|rebase|recurse-submodules|refs|single-branch|symref|tags|unshallow|verbose)|--(?:branch|deepen|depth|filter|rebase|shallow-since)=.*)$/;
const GIT_REBASE_FLAG =
  /^(?:-[iq]|--(?:abort|autosquash|autostash|continue|interactive|no-autostash|onto|quiet|root|skip)|--onto=.*)$/;
const GIT_GREP_FLAG =
  /^(?:-[EFGHILPcehilnovw]+|-[ABCm]\d*|--(?:cached|count|files-with-matches|ignore-case|line-number|name-only|untracked)|--)$/;

/** `git config user.name`: a setting named alone is read, and one with a value after it is written. */
const isSettingRead = (args: ReadonlyArray<string>) => {
  const [name = "", ...more] = args.filter((arg) => !/^--(?:global|local|system)$/.test(arg));
  return more.length === 0 && /^\w[\w-]*(?:\.[\w-]+)+$/.test(name);
};

function isGitInSandbox(args: ShellCommand["words"]): boolean {
  if (args[0]?.text === "--version") return args.length === 1;
  if (args[0]?.text === "--no-pager") return isGitInSandbox(args.slice(1));
  if (args[0]?.text === "-C") return !args[1]?.expands && isGitInSandbox(args.slice(2));
  const [command = "", ...rest] = args.map((arg) => arg.text);
  if (GIT_LOCAL.has(command)) return !args[0]!.expands;
  if (args.some((arg) => arg.expands)) return false;
  switch (command) {
    case "fetch":
    case "pull":
    case "clone":
    case "ls-remote":
      return rest.every((arg) =>
        arg.startsWith("-") ? GIT_REMOTE_FLAG.test(arg) : !/^\w+::/.test(arg),
      );
    case "rebase":
      return rest.every((arg) => !arg.startsWith("-") || GIT_REBASE_FLAG.test(arg));
    case "grep":
      return rest.every((arg) => !arg.startsWith("-") || GIT_GREP_FLAG.test(arg));
    case "remote":
      return /^(?:|-v|--verbose|(?:show|get-url)(?: .*)?)$/.test(rest.map(oneWord).join(" "));
    case "config":
      if (isSettingRead(rest)) return true;
      return /^(?:--get(?:-all|-regexp)?|--list|-l|get|list)$/.test(rest[0] ?? "");
    case "submodule":
      return /^(?:status|init|update)$/.test(rest[0] ?? "status");
    default:
      return false;
  }
}

/**
 * Whether a command is exactly a push of the session's own branch to `origin`. A bare push goes
 * wherever git is set up to send it, so it doesn't count.
 */
function isOwnBranchPush({ words }: ShellCommand, ownBranch: string | null): boolean {
  if (ownBranch === null || ownBranch === "main" || ownBranch === "master") return false;
  if (words.some((word) => word.expands)) return false;
  const [git, push, ...rest] = words.map((word) => word.text);
  const [remote, refspec, ...more] = /^(?:-u|--set-upstream)$/.test(rest[0] ?? "")
    ? rest.slice(1)
    : rest;
  return (
    git === "git" &&
    push === "push" &&
    remote === "origin" &&
    more.length === 0 &&
    [ownBranch, `${ownBranch}:${ownBranch}`, `HEAD:refs/heads/${ownBranch}`].includes(refspec ?? "")
  );
}

/** Commands after which a `git push` on the same line may not be the one it looks like. */
const CHANGES_SHELL =
  /^(?:\.|source|alias|unalias|export|declare|typeset|local|readonly|unset|set|shopt|exec|trap|enable|hash|builtin|command|env|pushd|popd|let|read|mapfile|readarray|getopts)$/;
/** What git reads its settings from, and where Bash looks for it. */
const GIT_SETTINGS = /(?:^|[/=])\.git(?:config)?(?:\/|$)|\.config\/git\b|\bPATH\b/;
/** Where a cloud session keeps its checkouts. */
const CHECKOUT = /^\/home\/user\/[\w.-]*\w\/?$/;

const oneWord = (word: string) => word.replace(/[\s;&|]/g, "_");
const nameOf = ({ words }: ShellCommand) => (words[0]?.text ?? "").replace(/^.*\//, "");
const lineOf = ({ words }: ShellCommand) => words.map((word) => oneWord(word.text)).join(" ");
const isRead = (command: ShellCommand) =>
  command.settings.length === 0 &&
  (READ_ONLY_COMMAND.test(lineOf(command)) || isTextSearch(command));

/** `rg` only reads, unless a flag names a program for it to run. */
const isTextSearch = ({ words: [name, ...args] }: ShellCommand) =>
  name?.text === "rg" && !args.some(({ text }) => /^--(?:pre|hostname-bin)/.test(text));

/**
 * The session's own machine, with nothing in the address that could name another. A local proxy to
 * GitHub could listen under `/git/`, so that path doesn't count.
 */
const OWN_MACHINE =
  /^(?!.*\/git\b)(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/[\w.~/?&=:,+-]*)?$/i;
/** The `curl` flags that leave where a request goes to its address, and those that take a value. */
const CURL_FLAG =
  /^(?:-[fgikNsSv]+|--(?:compressed|fail|fail-with-body|include|insecure|no-buffer|show-error|silent|verbose))$/;
const CURL_VALUE_FLAG =
  /^(?:-[fgikNsSv]*[bcdFHmouwX]|--(?:connect-timeout|cookie|cookie-jar|data|data-binary|data-raw|data-urlencode|form|header|json|max-time|output|request|retry|retry-delay|user|write-out))$/;
/** What may send a request for this machine elsewhere. */
const REDIRECTS_REQUESTS = /curlrc|proxy|\/etc\/hosts/i;

/** Whether a command is a `curl` that reaches the session's own machine and no other. */
function isOwnMachineRequest({ settings, words }: ShellCommand): boolean {
  if (words[0]?.text !== "curl" || settings.length > 0) return false;
  if (words.some((word) => word.expands)) return false;
  let addresses = 0;
  for (let at = 1; at < words.length; at += 1) {
    const { text } = words[at]!;
    if (CURL_VALUE_FLAG.test(text)) at += 1;
    else if (OWN_MACHINE.test(text)) addresses += 1;
    else if (!CURL_FLAG.test(text) && !/^-[fgikNsSv]*X[A-Z]+$/.test(text)) return false;
  }
  return addresses > 0;
}

/** Signs, in text that can't be taken apart, of something that may leave the sandbox. */
const MAY_REACH_OUTSIDE: ReadonlyArray<RegExp> = [
  /(?<![\w.@-])(?:git|gh)(?![\w.-])/,
  /\bgit-(?:core|push|send|lfs|subtree|remote)/,
  /\bGIT_/,
  /(?:^|[;&|\n(]|\b(?:then|do|else)\s)\s*eval\s/,
];
/** The same for a line Bash still expands: what it runs isn't written in it. */
const RUNS_UNSEEN: ReadonlyArray<RegExp> = [
  /[$`]\S*\s+push\b/,
  /\b(?:ba|da|k|z)?sh\s+(?:-\w+\s+)*-\w*c\b/,
  /\|\s*(?:sudo\s+)?(?:\S*\/)?(?:ba|da|k|z)?sh\b(?!\s+[^-\s])/,
  /\b(?:curl|wget|https?|xh)\b.*\s(?:-\w*X|--request|--method)[\s=]*\S*[$`]/,
];

const RUNNERS = "env|command|exec|sudo|nohup|time|timeout|nice|xargs|builtin";
const COMMAND_NAME = new RegExp(
  String.raw`(?<=^|[;&|\n({\u0060]|\b(?:do|then|else|elif|if|while|until|${RUNNERS})\s)\s*` +
    String.raw`(?:(?:-\S+|\d+[smh]?|\w+=\S*)\s+)*([^\s;&|()<>\u0060]+)`,
  "g",
);

/** Whether Bash still has to work out the name of a command: `gi?`, `$TOOL`, `g"i"t`. */
function buildsCommandName(line: string): boolean {
  const bare = line
    .replace(/<<-?\s*(['"])(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, "<<")
    .replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "\u0001");
  return [...bare.matchAll(COMMAND_NAME)].some(
    ([, name]) =>
      /[$*?[\]{}\\\u0001]/.test(name!) &&
      !/^(?:\w+(?:\[.*\])?\+?=.*|[{}]|\[\[?|\]\]?)$/.test(name!),
  );
}

const mayReachOutside = (text: string) =>
  usesOutwardTool(text) ||
  [...MAY_REACH_OUTSIDE, ...OUTWARD_REQUESTS].some((pattern) => pattern.test(text));

function staysInSandbox(command: ShellCommand): boolean {
  const name = nameOf(command);
  const args = command.words.slice(1);
  const texts = args.map((word) => word.text);
  if (command.settings.some((setting) => mayReachOutside(setting))) return false;
  if (name === "git" || name === "gh") {
    if (command.settings.length > 0) return false;
    if (name === "git") return isGitInSandbox(args);
    return !args.some((arg) => arg.expands) && isGitHubRead(texts);
  }
  if (/^(?:ba|da|k|z|fi)?sh$/.test(name)) {
    const given = texts.filter((arg) => !arg.startsWith("-"));
    // Without a script it runs what it is handed.
    if (given.length === 0 || texts.some((arg) => /^-\w*s/.test(arg))) return false;
    if (texts.some((arg) => /^-\w*c/.test(arg))) {
      return given.every((script) => !isOutwardBashCommand(script, null));
    }
  }
  if (new RegExp(`^(?:${RUNNERS})$`).test(name) && args.some((word) => word.expands)) return false;
  return (
    !mayReachOutside(command.words.map((word) => word.text).join(" ")) &&
    !mayReachOutside(lineOf(command))
  );
}

/** Asks by default: whatever can't be told apart for sure counts as leaving the sandbox. */
function isOutwardBashCommand(line: string, ownBranch: string | null): boolean {
  const chain = parseShellChain(line);
  if (chain === null) {
    const bare = line.replace(/\\\n/g, "");
    const quoted = bare.replace(/"[^"]*"|'[^']*'/g, oneWord);
    const unquoted = bare.replace(/['"\\]/g, "");
    return (
      buildsCommandName(bare) ||
      [bare, quoted, unquoted].some(mayReachOutside) ||
      RUNS_UNSEEN.some((pattern) => pattern.test(unquoted))
    );
  }
  const requestsStay = !chain.some(
    (command) =>
      command.settings.length > 0 ||
      CHANGES_SHELL.test(nameOf(command)) ||
      command.words.some((word) => REDIRECTS_REQUESTS.test(word.text)),
  );
  let pushes = false;
  for (const [index, command] of chain.entries()) {
    if (isOwnBranchPush(command, ownBranch)) {
      pushes = true;
      continue;
    }
    if (requestsStay && isOwnMachineRequest(command)) continue;
    // What a read prints is only text, unless something else is handed it.
    let last = index;
    while (chain[last]!.piped && isRead(chain[last]!)) last += 1;
    if (!isRead(chain[last]!) && !staysInSandbox(command)) return true;
  }
  return (
    pushes &&
    chain.some(
      (command) =>
        command.settings.length > 0 ||
        CHANGES_SHELL.test(nameOf(command)) ||
        (nameOf(command) === "cd" && !CHECKOUT.test(command.words[1]?.text ?? "")) ||
        (nameOf(command) === "printf" && command.words[1]?.text.startsWith("-v") === true) ||
        (!isOwnBranchPush(command, ownBranch) &&
          command.words.some((word) => GIT_SETTINGS.test(word.text))),
    )
  );
}

/**
 * Whether Matter may allow this prompt by itself: in-sandbox work only. Questions, plans, MCP
 * tools, unknown tools and outward-facing or irreversible commands go to the launching chat's
 * agent, whose instructions tell it to ask the user before those. `ownBranch` is the branch the
 * session works on, the only one a push may update.
 */
export function isAutoAllowable(request: JsonRecord, ownBranch: string | null = null): boolean {
  const tool = text(request.tool_name);
  if (tool === undefined) return false;
  if (SANDBOX_TOOLS.has(tool)) return true;
  const input = isRecord(request.input) ? request.input : {};
  if (tool === "Bash") {
    const command = text(input.command);
    return command !== undefined && !isOutwardBashCommand(command, ownBranch);
  }
  if (tool === "WebFetch") {
    // WebFetch reads a page: a plain GET of an http(s) URL, with nothing else asked of it.
    const url = text(input.url);
    return (
      url !== undefined &&
      /^https?:\/\//i.test(url) &&
      Object.keys(input).every((key) => key === "url" || key === "prompt")
    );
  }
  return false;
}

const READ_OR_COMMIT =
  /^git (?:(?:add|commit|check-ignore|rev-list)\b|fetch(?: origin(?: [\w./-]+)?)?$|remote -v$|branch (?:--show-current|-a|-r|-v+)$)/;

/**
 * Whether a command does nothing but read, commit and push the session's own branch: what the
 * cloud's Stop hook asks for once a turn left work uncommitted.
 */
export function isOwnCommitCommand(line: string, ownBranch: string | null): boolean {
  const chain = parseShellChain(line);
  return (
    chain !== null &&
    chain.every(
      (command) =>
        isRead(command) ||
        isOwnBranchPush(command, ownBranch) ||
        (command.settings.length === 0 && READ_OR_COMMIT.test(lineOf(command))),
    )
  );
}

export function controlResponseEvent(input: {
  readonly requestId: string;
  readonly result: JsonRecord;
  readonly uuid: string;
}) {
  return {
    type: "control_response",
    response: { subtype: "success", request_id: input.requestId, response: input.result },
    uuid: input.uuid,
  };
}

/** What claude.ai's Stop sends: interrupt the turn and drop queued messages. */
export function interruptEvent(input: { readonly requestId: string; readonly uuid: string }) {
  return {
    type: "control_request",
    request_id: input.requestId,
    request: { subtype: "interrupt", cancel_queued: true },
    uuid: input.uuid,
  };
}

/** Answered beside the running turn, from the conversation so far and without tools. */
export function sideQuestionEvent(input: {
  readonly question: string;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: input.requestId,
    request: { subtype: "side_question", question: input.question },
    uuid: input.uuid,
  };
}

/** What the CLI's model picker posts to switch a cloud session's model. */
export function setModelEvent(input: {
  readonly model: string;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: `set-model-${input.requestId}`,
    request: { subtype: "set_model", model: input.model },
    uuid: input.uuid,
  };
}

/** Effort is a flag setting of the remote session. */
export function applyEffortEvent(input: {
  readonly effort: string;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: `apply-flag-settings-${input.requestId}`,
    request: { subtype: "apply_flag_settings", settings: { effortLevel: input.effort } },
    uuid: input.uuid,
  };
}

/** Whether the session's commits and pull requests carry Claude's own trailers. */
export function attributionEvent(input: {
  readonly attribution: Readonly<Record<string, unknown>>;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: `apply-attribution-${input.requestId}`,
    request: { subtype: "apply_flag_settings", settings: { attribution: input.attribution } },
    uuid: input.uuid,
  };
}

/**
 * What a mode has to ask about. A cloud session runs commands and edits in its sandbox without a
 * prompt whatever its mode says, so the modes that ask on this machine need these rules there.
 */
const ASK_RULES: Readonly<Record<string, ReadonlyArray<string>>> = {
  default: ["Bash", "Edit", "Write", "NotebookEdit", "WebFetch"],
  acceptEdits: ["Bash", "WebFetch"],
};

export function askRulesEvent(input: {
  readonly mode: string;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: `apply-ask-rules-${input.requestId}`,
    request: {
      subtype: "apply_flag_settings",
      settings: { permissions: { ask: ASK_RULES[input.mode] ?? [] } },
    },
    uuid: input.uuid,
  };
}

const READ_ONLY_COMMAND =
  /^(?:(?:ls|cat|head|tail|wc|pwd|grep|stat|file|which|cd|echo|du|df|uname|whoami|basename|dirname|realpath)(?:\s|$)|git\s+(?:status|log|diff|show|rev-parse|ls-files|blame)(?:\s|$)(?!.*\s--(?:output|ext-diff)))/;

/** Commands that only read, which Claude Code runs without asking under Supervised too. */
export function isReadOnlyBashCommand(command: string): boolean {
  // Redirects, substitutions, variables, escapes and background jobs are never taken for a read.
  if (/[<>`$\\(){}]|(?:^|[^&])&(?!&)/.test(command)) return false;
  return command.split(/&&|\|\||[;|\n]/).every((part) => READ_ONLY_COMMAND.test(part.trim()));
}
