import type { OrchestrationV2ProviderFailureClass } from "@t3tools/contracts";
import { WORKSPACE_MISSING_ERROR_CODE } from "@t3tools/contracts";
import { type M, msg } from "gt-i18n";

export interface RunFailure {
  readonly lastError: string | null;
  readonly lastErrorClass?: OrchestrationV2ProviderFailureClass | null;
  readonly lastErrorCode?: string | null;
}

const MAX_CHARS = 140;

const MODEL_REFUSED = /\b(?:did not accept|cannot run) the model "([^"]{1,80})"/iu;

const NEEDS_SIGN_IN =
  /\bneeds you to sign in\b|\bsign in again\b|\blog ?in required\b|\bnot logged in\b|\bauthentication failed\b/iu;

/** The server's own wording, which opens with what happened and puts why later or nowhere. */
const REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bprevious turn is still running\b/iu, msg("The last turn is still running")],
  [/\battachment could not be read\b/iu, msg("Couldn't read an attachment")],
  [/\bcould not initialize an MCP server\b/iu, msg("An MCP server didn't start")],
  [/\bdenied access to a file or folder\b/iu, msg("No access to a file or folder")],
  [NEEDS_SIGN_IN, msg("The agent needs you to sign in")],
  [/\bout of memory\b/iu, msg("Ran out of memory")],
  [/\btoo large for the provider\b/iu, msg("Too much to send at once")],
  [/\bprocess exited\b/iu, msg("The agent quit unexpectedly")],
  [
    /\bcould not start this turn\b|\bsession could not be opened\b/iu,
    msg("The agent couldn't start"),
  ],
  [/\bconversation could not be resumed\b/iu, msg("Couldn't resume the chat")],
  [
    /\bevent stream closed\b|\bprovider connection closed\b/iu,
    msg("Lost the connection to the agent"),
  ],
];

/** Says only that it failed, which the row's state word already does. */
const SAYS_NOTHING = /^provider turn failed\.?$/iu;

/**
 * Why a run failed, in a few words for one line of a list: the reason first, without what to do
 * about it. The chat keeps the whole text. An error with no words of its own here gives its first
 * sentence, without the prefix and payload a program wraps it in. Null when nothing says why.
 */
export function failureReason(failure: RunFailure, resolve: M): string | null {
  const text = failure.lastError?.trim() ?? "";
  const code = failure.lastErrorCode ?? "";
  if (code === WORKSPACE_MISSING_ERROR_CODE) return resolve(msg("The project folder is missing"));
  if (code === "oom_kill") return resolve(msg("Ran out of memory"));
  const model = MODEL_REFUSED.exec(text)?.[1];
  if (model !== undefined) return resolve(msg`Can't use the model ${{ model }}`);
  const known = REASONS.find(([pattern]) => pattern.test(text));
  if (known !== undefined) return resolve(known[1]);
  if (/^process_(?:exited|killed)/u.test(code)) return resolve(msg("The agent quit unexpectedly"));
  if (failure.lastErrorClass === "transport_error") {
    return resolve(msg("Lost the connection to the agent"));
  }
  return firstSentence(text);
}

/** The host's own wording for a chat it would not start, which names the project's folder. */
const REFUSED_BRANCH = /^Base ref "(.+?)" does not resolve to a commit in project "(.+)" \(/su;
const REFUSED_NOT_GIT = /^Project "(.+)" \(.*\) is not a Git repository/su;
const REFUSED_GIT = /^Git cannot use the repository of project "(.+)" \(/su;

/** Why a machine would not start a chat, for its page: plain words and no folder paths. */
export function launchRefusalText(message: string, resolve: M): string {
  const missing = REFUSED_BRANCH.exec(message);
  if (missing !== null) {
    const [, branch, project] = missing;
    return resolve(
      msg`Can't find the branch ${{ branch }} in ${{ project }}. Choose another branch and send again.`,
    );
  }
  const plain = REFUSED_NOT_GIT.exec(message)?.[1];
  if (plain !== undefined) {
    return resolve(
      msg`${{ project: plain }} isn't a Git repository, so a chat there can't have its own worktree.`,
    );
  }
  const unusable = REFUSED_GIT.exec(message)?.[1];
  if (unusable !== undefined) {
    return resolve(
      msg`Git can't read ${{ project: unusable }}. Check the project's Git settings on its machine.`,
    );
  }
  return message.replace(/ \((?:\/|~|[A-Za-z]:\\)[^)]*\)/gu, "");
}

/** What gets past the failure when sending again wouldn't. */
export function failureRemedy(failure: RunFailure): "sign-in" | "model" | null {
  const text = failure.lastError ?? "";
  if (failure.lastErrorClass === "usage_limit" || MODEL_REFUSED.test(text)) return "model";
  return NEEDS_SIGN_IN.test(text) ? "sign-in" : null;
}

function firstSentence(text: string): string | null {
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (line === undefined || SAYS_NOTHING.test(line)) return null;
  const words = line
    .replace(/^(?:[A-Za-z]*\s?Error:\s*)+/u, "")
    .replace(/\s*[{[]".*$/u, "")
    .trim();
  const end = words.search(/[.!?](?=\s|$)/u);
  const sentence = (end === -1 ? words : words.slice(0, end)) || line;
  return sentence.length <= MAX_CHARS ? sentence : `${sentence.slice(0, MAX_CHARS - 1).trimEnd()}…`;
}
