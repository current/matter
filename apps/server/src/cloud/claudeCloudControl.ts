/**
 * The control messages Matter posts into a cloud session's event stream, shaped as the Claude CLI
 * and claude.ai post them (`POST /v1/code/sessions/{id}/events`). Pure, so tests pin the wire.
 */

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

/**
 * Bash commands that reach outside the sandbox or can't be undone: publishing, deploying,
 * merging, deleting repositories, sending requests that write, mail and remote shells. Tested
 * against the whole command line, so a chain (`make && npm publish`) is caught too.
 */
const OUTWARD_COMMANDS: ReadonlyArray<RegExp> = [
  /\b(?:npm|pnpm|yarn|bun)\b[^\n;&|]*\bpublish\b/,
  /\bcargo\s+publish\b/,
  /\btwine\s+upload\b/,
  /\bglab\b/,
  /\b(?:docker|docker-compose|podman|buildah|nerdctl)\b[^\n;&|]*(?:\b(?:push|login)\b|type=registry)/,
  /\b(?:skopeo|crane|oras|helm)\s+(?:push|copy|cp)\b/,
  /\bvercel\b/,
  /\bnetlify\b[^\n;&|]*\bdeploy\b/,
  /\bfly(?:ctl)?\s+deploy\b/,
  /\bwrangler\s+(?:deploy|publish)\b/,
  /\bterraform\s+(?:apply|destroy)\b/,
  /\bkubectl\s+(?:apply|delete|create|replace|patch)\b/,
  /\bhelm\s+(?:install|upgrade|uninstall|delete)\b/,
  new RegExp(
    String.raw`\b(?:curl|wget|http|https|xh)\b[^\n;&|]*(?:\s(?:-[A-Za-z]*X|--request)[\s=]*${WRITE_METHOD}\b|\s--method=${WRITE_METHOD}\b|\s(?:-d|-F|-T|--data\S*|--form\S*|--json|--upload-file|--post-data|--post-file)(?:[\s=]|$))`,
    "i",
  ),
  // Short flags run together (`-sd`, `-fsSF`); case matters here, so `-sSf` (fail on error) reads.
  /\b(?:curl|xh)\b[^\n;&|]*\s-[A-Za-z]*[dFT](?:[\s=]|$)/,
  /\b(?:mail|mailx|sendmail|mutt)\b/,
  /\bssh\b/,
  /\bscp\b/,
  /\brsync\b[^\n;&|]*\s\S*:/,
];

const shellWords = (command: string): ReadonlyArray<string> =>
  command
    .split(/\s+/)
    .map((word) => word.replace(/^['"]|['"]$/g, ""))
    .filter((word) => word.length > 0);

/** How Claude quotes a commit message; a quoted delimiter expands nothing inside. */
const HEREDOC_MESSAGE = /"\$\(cat <<'(\w+)'\n(?:(?!\n\1\n)[\s\S])*\n\1\n\s*\)"/g;
const QUIET_REDIRECT = /\s2>&1|\s[12]?>\s?\/dev\/null/g;

/** The command without its commit messages, whose words run nothing. */
const withoutCommitMessages = (command: string): string =>
  /\bgit\s+commit\b/.test(command)
    ? command
        .replace(HEREDOC_MESSAGE, "''")
        .replace(/(\s-[asqvnS]*m\s*|\s--message[\s=]\s*)(?:'[^']*'|"[^"$`\\]*")/g, "$1''")
    : command;

/** What `gh` can do without changing anything on GitHub. */
const GH_READ =
  /^(?:(?:-R|--repo)[\s=]\s*\S+\s+)?(?:(?:pr|issue|run|release|repo|workflow|label|gist|cache|ruleset)\s+(?:view|list|status|diff|checks|watch|download|clone|checkout)\b|auth\s+status\b(?!.*\s(?:-t|--show-token)\b)|search\s|status\b|(?:--)?version\b|(?:--)?help\b)/;
const GH_API_METHOD = /\s(?:-X|--method)[\s=]*['"]?(\w+)/g;
const GH_API_FIELD = /\s(?:-[A-Za-z]*[fF]|--(?:raw-)?field\b|--input\b)/;

/** Whether any `gh` in the command may change something: a request with fields is a POST. */
function writesToGitHub(command: string): boolean {
  return [...command.matchAll(/(?:^|[^\w.-])gh\s+/g)].some((match) => {
    const rest = command.slice(match.index + match[0].length);
    if (!/^api\b/.test(rest)) return !GH_READ.test(rest);
    const methods = [...rest.matchAll(GH_API_METHOD)].map(([, method]) => method!.toUpperCase());
    return methods.length > 0
      ? methods.some((method) => method !== "GET" && method !== "HEAD")
      : GH_API_FIELD.test(rest);
  });
}

const PLAIN_PUSH_FLAG = /^(?:-u|--set-upstream|-q|--quiet|-v|--verbose|--progress|--porcelain)$/;
const GIT_OPTION_WITH_VALUE = /^(?:-C|-c|--git-dir|--work-tree|--namespace)$/;

/** The words of a `git … push …`, or null when the segment runs none. */
function pushWords(
  segment: string,
): { readonly plain: boolean; readonly args: ReadonlyArray<string> } | null {
  const words = shellWords(segment);
  for (const [index, word] of words.entries()) {
    if (!/(?:^|[^\w.-])git$/.test(word)) continue;
    let next = index + 1;
    while (words[next]?.startsWith("-") === true) {
      next += GIT_OPTION_WITH_VALUE.test(words[next]!) ? 2 : 1;
    }
    if (words[next] === "push") return { plain: next === index + 1, args: words.slice(next + 1) };
  }
  return null;
}

/**
 * Whether one `git push` clearly keeps to the session's own branch: it goes to `origin`, names
 * that branch in full, and neither rewrites nor deletes. A bare push goes wherever git is set up
 * to send it, so it doesn't count.
 */
function isOwnBranchPush(segment: string, ownBranch: string | null): boolean {
  const push = pushWords(segment.replace(QUIET_REDIRECT, ""));
  if (push === null || !push.plain || ownBranch === null) return false;
  if (ownBranch === "main" || ownBranch === "master") return false;
  if (push.args.some((arg) => arg.startsWith("-") && !PLAIN_PUSH_FLAG.test(arg))) return false;
  const [remote, ...refspecs] = push.args.filter((arg) => !arg.startsWith("-"));
  return (
    remote === "origin" &&
    refspecs.length > 0 &&
    refspecs.every((refspec) => {
      const [source, target = source, ...more] = refspec.split(":");
      const from = source!.replace(/^refs\/heads\//, "");
      return (
        more.length === 0 &&
        (from === "HEAD" || from === ownBranch) &&
        target!.replace(/^refs\/heads\//, "") === ownBranch
      );
    })
  );
}

function isOutwardBashCommand(raw: string, ownBranch: string | null): boolean {
  const command = withoutCommitMessages(raw.replace(/\\\n/g, " "));
  if (OUTWARD_COMMANDS.some((pattern) => pattern.test(command)) || writesToGitHub(command)) {
    return true;
  }
  return command
    .split(/&&|\|\||;|\n|\|/)
    .some((segment) => pushWords(segment) !== null && !isOwnBranchPush(segment, ownBranch));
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
export function isOwnCommitCommand(command: string, ownBranch: string | null): boolean {
  const bare = command
    .replace(HEREDOC_MESSAGE, "''")
    .replace(/'[^']*'|"[^"$`\\]*"/g, "''")
    .replace(QUIET_REDIRECT, "");
  if (/[<>`$\\(){}]|(?:^|[^&])&(?!&)/.test(bare)) return false;
  return bare
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .every((part) => {
      if (READ_OR_COMMIT.test(part) || isReadOnlyBashCommand(part)) return true;
      return /^git push\b/.test(part) && isOwnBranchPush(part, ownBranch);
    });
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
