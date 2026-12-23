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
  /\bgh\s+release\s+create\b/,
  /\bgh\s+pr\s+merge\b/,
  /\bgh\s+repo\s+delete\b/,
  new RegExp(String.raw`\bgh\s+api\b[^\n;&|]*(?:-X|--method)[\s=]*${WRITE_METHOD}\b`, "i"),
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

const REWRITING_PUSH_FLAG =
  /^(?:-f|--force(?:-with-lease|-if-includes)?(?:=.*)?|-d|--delete|--mirror|--all|--tags|--prune)$/;

/**
 * Whether one `git push` keeps to the session's own branch without rewriting or deleting: no
 * force or delete flags, and every refspec names only that branch or HEAD.
 */
function isOwnBranchPush(segment: string, ownBranch: string | null): boolean {
  const words = shellWords(segment);
  const args = words.slice(words.indexOf("push") + 1);
  if (args.some((arg) => REWRITING_PUSH_FLAG.test(arg))) return false;
  // The first positional is the remote; the rest are refspecs.
  const refspecs = args.filter((arg) => !arg.startsWith("-")).slice(1);
  return refspecs.every((refspec) => {
    if (refspec.startsWith("+") || refspec.startsWith(":")) return false;
    const target = refspec.includes(":") ? refspec.slice(refspec.indexOf(":") + 1) : refspec;
    const name = target.replace(/^refs\/heads\//, "");
    return name === "HEAD" || (ownBranch !== null && name === ownBranch);
  });
}

function isOutwardBashCommand(command: string, ownBranch: string | null): boolean {
  if (OUTWARD_COMMANDS.some((pattern) => pattern.test(command))) return true;
  return command
    .split(/&&|\|\||;|\n|\|/)
    .filter((segment) => /\bgit\b[^\n]*\bpush\b/.test(segment))
    .some((segment) => !isOwnBranchPush(segment, ownBranch));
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
const PLAIN_PUSH_FLAG = /^(?:-u|--set-upstream|-q|--quiet|-v|--verbose)$/;

/**
 * Whether a command does nothing but read, commit and push the session's own branch: what the
 * cloud's Stop hook asks for once a turn left work uncommitted.
 */
export function isOwnCommitCommand(command: string, ownBranch: string | null): boolean {
  const bare = command
    // How Claude quotes a commit message; a quoted delimiter expands nothing inside.
    .replace(/"\$\(cat <<'(\w+)'\n(?:(?!\n\1\n)[\s\S])*\n\1\n\s*\)"/g, "''")
    .replace(/'[^']*'|"[^"$`\\]*"/g, "''")
    .replace(/\s2>&1|\s[12]?>\s?\/dev\/null/g, "");
  if (/[<>`$\\(){}]|(?:^|[^&])&(?!&)/.test(bare)) return false;
  return bare
    .split(/&&|\|\||[;|\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .every((part) => {
      if (READ_OR_COMMIT.test(part) || isReadOnlyBashCommand(part)) return true;
      if (!/^git push\b/.test(part) || !isOwnBranchPush(part, ownBranch)) return false;
      const args = shellWords(part).slice(2);
      const flags = args.filter((arg) => arg.startsWith("-"));
      const [remote = "origin"] = args.filter((arg) => !arg.startsWith("-"));
      return remote === "origin" && flags.every((flag) => PLAIN_PUSH_FLAG.test(flag));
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
