import { mSource, type M, msg } from "gt-i18n";

import { errorI18nMessage, resolveMarkedText } from "../errors/translatable.ts";

interface ErrorLike {
  readonly _tag?: unknown;
  readonly name?: unknown;
  readonly message?: unknown;
  /** Set only once the server answered. */
  readonly status?: unknown;
  readonly code?: unknown;
  readonly detail?: unknown;
  readonly cause?: unknown;
}

const GENERIC = msg("Something went wrong. Try again.");
const DISK_FULL = msg("The machine is out of disk space. Free some up, then try again.");
/** The request may have gone through, so this never says it failed. */
const NO_ANSWER = msg("No answer yet. It may still be working, so check before you try again.");
const UNREACHABLE = msg("Could not reach the machine. It may be asleep or offline.");
const FORBIDDEN = msg("This device isn't allowed to do that on this machine.");
const SIGN_IN = msg("Your sign-in to this machine has ended. Connect to it again.");
const OLDER_SERVER = msg("Update Matter on that machine to use this.");
const NOT_FOUND = msg("This is no longer there. Reload to see what changed.");
const TURNED_OFF = msg(
  "This is turned off on that machine. Turn it on in Settings → Bots and add-ons.",
);
const CONFLICT = msg("Something changed before this was saved. Reload and try again.");
const TOO_LARGE = msg("That is too large to send.");
const TOO_MANY = msg("Too many requests. Wait a moment and try again.");
const BUSY = msg("The machine can't answer right now. Try again in a moment.");
const COMPUTER_ERROR = msg("Something went wrong on that machine. Try again.");
const NOT_SAVED = msg("The machine could not save that. Try again.");
const NEEDS_SETUP = msg("This needs setup first. Check its settings on that machine.");
const SERVICE = msg("The connected service did not complete that. Try again in a moment.");

/** The bare codes Matter's own routes answer with. A detail, when there is one, says more. */
const CODE_TEXT: Readonly<Record<string, string>> = {
  addon_disabled: TURNED_OFF,
  busy: BUSY,
  cli_failed: msg("The tool this needs stopped before it finished. Try again."),
  cli_missing: msg("The tool this needs isn't installed on that machine."),
  conflict: CONFLICT,
  consent_required: msg("Accept the terms in Settings → Bots and add-ons first."),
  disabled: TURNED_OFF,
  forbidden: FORBIDDEN,
  limit: msg("You have reached the limit. Remove something, then try again."),
  not_configured: NEEDS_SETUP,
  not_found: NOT_FOUND,
  not_live: msg("This call is not on the line anymore."),
  provider: SERVICE,
  provider_disabled: TURNED_OFF,
  size: TOO_LARGE,
  storage: NOT_SAVED,
  store_failed: NOT_SAVED,
  taken: msg("That name is already in use. Choose another."),
  unauthorized: SIGN_IN,
  unavailable: BUSY,
  unconfigured: NEEDS_SETUP,
  upstream: SERVICE,
  write_failed: NOT_SAVED,
};

const DISK_FULL_PATTERN = /\b(?:ENOSPC|SQLITE_FULL)\b|no space left on device|disk is full/i;
const NETWORK_PATTERN =
  /^not-connected$|\bfailed to fetch\b|\bload failed\b|\bfetch failed\b|\bnetwork request failed\b|\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ERR_NETWORK)\b/i;
const CODE_PATTERN = /^[a-z][a-z0-9]*(?:[_-][a-z0-9]+)*$/;
const ROUTE_MISSING_PATTERN = /^http_404$/;
/** Exception names, system error codes, raw request lines and dumped values. */
const TECHNICAL_PATTERN =
  /\bhttp_\d{3}\b|\b[A-Z]\w*(?:Error|Exception)\b|\b(?:E(?:NOENT|ACCES|PERM|EXIST|PIPE|TIMEDOUT|ISDIR|NOTDIR|NOTEMPTY|MFILE|INVAL)|SQLITE_[A-Z_]+|ERR_[A-Z_]+)\b|\/api\/mattr\/|^\s*[[{]|\[object \w+\]|\b(?:undefined|null) is not\b|\bis not a function\b/;

/** Failures of the program itself, whose messages are written for developers. */
const PROGRAM_ERROR = /^(?:Type|Reference|Syntax|Range|Schema|Parse)Error$/;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The words someone wrote for a reader, without a stack, or null when there are none. */
function readable(value: string): string | null {
  const words = value
    .replace(/\n\s*at\s[\s\S]*$/, "")
    .replace(/^(?:Uncaught )?Error: /, "")
    .trim();
  if (words === "" || CODE_PATTERN.test(words) || TECHNICAL_PATTERN.test(words)) return null;
  return words;
}

function statusText(status: number, code: string): string {
  if (status === 401) return SIGN_IN;
  if (status === 403) return FORBIDDEN;
  // A route with no error code of its own isn't there: that computer runs an older Matter.
  if (status === 404) return ROUTE_MISSING_PATTERN.test(code) ? OLDER_SERVER : NOT_FOUND;
  if (status === 409) return CONFLICT;
  if (status === 413) return TOO_LARGE;
  if (status === 429) return TOO_MANY;
  if (status === 502 || status === 503 || status === 504) return BUSY;
  return COMPUTER_ERROR;
}

/** For a request whose answer never came, whether or not it went through. */
export const noAnswerText = (resolve: M = mSource) => resolve(NO_ANSWER);

/** True when the wait for an answer ran out, which says nothing about whether the work did. */
function gaveUpWaiting(name: string, words: string): boolean {
  return /Timeout(?:Error|Exception)$/.test(name) || words === "body_stalled";
}

/**
 * What to tell a person about a failed request, on every client: the words the computer sent when
 * it sent any, else what the failure means. Codes, exception names and stacks never show.
 *
 * What the computer answered always comes before a guess about the connection, so a reply that
 * happens to mention a timeout is never read as one.
 */
export function plainErrorText(error: unknown, resolve: M = mSource, fallback?: string): string {
  const like: ErrorLike = typeof error === "object" && error !== null ? error : {};
  const message = typeof error === "string" ? error.trim() : text(like.message);
  const detail = text(like.detail);
  if (DISK_FULL_PATTERN.test(detail) || DISK_FULL_PATTERN.test(message)) return resolve(DISK_FULL);

  const code = text(like.code);
  if (typeof like.status === "number") {
    const words = readable(detail);
    if (words !== null) return words;
    const known = CODE_TEXT[code];
    if (known !== undefined) return resolve(known);
    // An unlisted code means as much to a reader as its status does.
    return readable(message) ?? resolve(statusText(like.status, code));
  }

  const name = text(like._tag) || text(like.name);
  if (gaveUpWaiting(name, message)) return resolve(NO_ANSWER);
  if (name === "AbortError") return fallback ?? resolve(GENERIC);
  const cause = text((like.cause as ErrorLike | undefined)?.message);
  if (NETWORK_PATTERN.test(message) || NETWORK_PATTERN.test(cause) || /Unreachable$/.test(name))
    return resolve(UNREACHABLE);
  const marked = errorI18nMessage(error);
  if (marked !== undefined) return resolveMarkedText(marked, resolve);
  const known = CODE_TEXT[code] ?? CODE_TEXT[message];
  if (known !== undefined) return resolve(known);
  const words = readable(detail) ?? (PROGRAM_ERROR.test(name) ? null : readable(message));
  return words ?? fallback ?? resolve(GENERIC);
}
