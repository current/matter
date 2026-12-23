export interface MatterErrorLike {
  readonly _tag?: string;
  readonly name?: string;
  readonly status?: number;
  readonly code?: string | null;
  readonly detail?: string;
  readonly message?: string;
}

const DEFAULT_FALLBACK = "Something went wrong. Check your connection and try again.";

const FORK_CODE_MESSAGES: Readonly<Record<string, string>> = {
  addon_disabled:
    "This feature is turned off on this computer. Turn it on in Settings under Add-ons.",
  body_stalled:
    "The computer stopped responding mid-request. Check that it is online and try again.",
  bot_not_found: "This bot is no longer available. Reload to see your current bots.",
  cli_failed: "That tool did not finish on this computer. Check its setup in Settings and try again.",
  cli_missing: "That tool is not installed on this computer. Install it and check Settings under Add-ons.",
  cli_unavailable:
    "That tool is unavailable on this computer right now. Check Settings under Add-ons and try again.",
  conflict: "This changed somewhere else. Reload and try again.",
  consent_required: "Accept the terms in Settings under Add-ons before continuing.",
  disabled:
    "This feature is turned off on this computer. Turn it on in Settings under Add-ons.",
  forbidden: "This device does not have permission to do that. Try from an owner device.",
  inbox_limit: "The inbox limit has been reached. Remove an older inbox before creating a new one.",
  invalid_args: "Matter could not process that request. Reload and try again.",
  invalid_audio: "That audio recording could not be read. Record it again and retry.",
  invalid_json: "Matter could not read that request. Reload and try again.",
  invalid_mcp_credential:
    "Your tool credentials are no longer valid. Reconnect this computer and try again.",
  invalid_payload: "Matter could not read that response. Reload and try again.",
  invalid_request: "Matter could not process that request. Reload and try again.",
  launch_timeout:
    "The session did not start in time. Check your connection and try again.",
  library_failed: "Could not load the voice library right now. Check your connection and try again.",
  limit: "This storage limit has been reached. Free up space and try again.",
  mcp_shared_failed: "The shared tool server did not respond. Wait a moment and try again.",
  no_inbox: "This bot does not have an email inbox yet. Create one in the bot's Email settings.",
  not_configured: "This feature needs setup first. Check its settings on this computer and try again.",
  not_found: "That item is no longer available. Reload to see the latest list.",
  not_live: "This call has already ended or has not been answered yet.",
  origin_not_allowed:
    "This device is not allowed to reach that service. Check your connection settings.",
  pdf_unavailable: "PDF export is not available right now. Try exporting in another format.",
  processing_failed: "The computer could not finish that request. Try again in a moment.",
  project_not_found: "That project is no longer available. Reload and choose another project.",
  provider: "The connected service could not complete that request. Check its settings and try again.",
  read_failed: "Could not read saved data on this computer. Check permissions and try again.",
  replies_waiting: "New replies are waiting in this room. Review them before sending another message.",
  secret_config_key: "That setting could not be saved here. Reload Settings and try again.",
  storage: "Could not save data on this computer. Check disk space and try again.",
  store_failed: "Could not save that change on this computer. Check disk space and try again.",
  store_unavailable: "The connected app is not ready yet. Reopen it and try again.",
  taken: "That name or address is already in use. Choose a different one and try again.",
  teleport_failed: "Could not bring this cloud session back locally. Check git status and try again.",
  thread: "This chat is unavailable right now. Reopen it and try again.",
  unauthorized: "Your session or credentials are no longer valid. Sign in again and retry.",
  unavailable: "This service is unavailable right now. Wait a moment and try again.",
  unconfigured: "This feature needs setup first. Check its settings on this computer and try again.",
  unknown_addon: "That add-on is not available on this computer. Reload Settings and try again.",
  upstream: "The connected service did not respond. Wait a moment and try again.",
  usage_limit: "This account is near its usage limit. Wait for the reset or switch accounts.",
  webhook_unavailable: "Incoming messages are paused right now. Wait a moment and try again.",
  write_failed: "Could not save changes on this computer. Check disk space and try again.",
};

const RAW_TECHNICAL_PATTERN =
  /(?:^http_\d{3}$|^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$|^[a-z]+\/[a-z-]+$|\b(?:TypeError|ReferenceError|SyntaxError|RangeError|AbortError|TimeoutError|DOMException|FetchError|NetworkError|OSStatus|NSURLErrorDomain|ENOENT|EACCES|EPERM|ENOSPC|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|SQLITE_[A-Z_]+)\b|Failed to fetch|Load failed|Network request failed|127\.0\.0\.1|localhost:\d+|\/Users\/|\/home\/|\/var\/|\/tmp\/|[A-Za-z]:\\|\bat\s+\S+\s*\()/i;

function readObject(error: unknown): MatterErrorLike | null {
  return typeof error === "object" && error !== null ? (error as MatterErrorLike) : null;
}

function isTimeoutError(error: unknown, obj: MatterErrorLike | null, text: string): boolean {
  const name = obj?.name ?? obj?._tag ?? "";
  if (name === "AbortError" || name === "TimeoutError" || name === "TimeoutException") return true;
  if (obj?.code === "body_stalled" || obj?.code === "launch_timeout") return true;
  return /\b(?:body_stalled|timed?\s*out|ETIMEDOUT|timeout)\b/i.test(text);
}

function isNetworkError(obj: MatterErrorLike | null, text: string): boolean {
  const tag = obj?._tag ?? obj?.name ?? "";
  if (
    tag === "MatterBotsUnreachable" ||
    tag === "MatterTasksUnreachable" ||
    tag === "MatterPhoneUnreachable" ||
    tag === "AsideMediaFetchError"
  ) {
    return true;
  }
  if (text === "not-connected") return true;
  return /\b(?:Failed to fetch|Load failed|NetworkError|Network request failed|ERR_NETWORK|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|offline)\b/i.test(
    text,
  );
}

function statusFrom(obj: MatterErrorLike | null, code: string | null): number | null {
  if (typeof obj?.status === "number" && Number.isFinite(obj.status)) return obj.status;
  if (code) {
    const match = /^http_(\d{3})$/.exec(code);
    if (match) return Number(match[1]);
  }
  return null;
}

function messageForStatus(status: number): string | null {
  if (status === 401) return "Your session expired. Reconnect to this computer and try again.";
  if (status === 403)
    return "This device does not have permission to do that. Try from an owner device.";
  if (status === 404)
    return "That item is no longer available, or this computer needs a newer version of Matter. Reload or update Matter on that computer.";
  if (status === 409) return "This changed somewhere else. Reload and try again.";
  if (status === 413) return "That file or message is too large to send. Make it smaller and try again.";
  if (status === 429) return "Too many requests were sent. Wait a moment and try again.";
  if (status >= 500 && status <= 599)
    return "The computer ran into a problem handling that request. Try again in a moment.";
  return null;
}

export function isPlainUserMessage(text: string | undefined): text is string {
  if (!text) return false;
  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > 260) return false;
  if (RAW_TECHNICAL_PATTERN.test(trimmed)) return false;
  if (/^[a-z0-9_]+:\s/.test(trimmed)) return false;
  return true;
}

/**
 * Turns a network, HTTP, RPC, or fork error into plain, sentence-case recovery copy
 * without leaking raw codes, file paths, or JS/Swift exception strings.
 */
export function formatMatterError(error: unknown, fallback = DEFAULT_FALLBACK): string {
  const obj = readObject(error);
  const rawCode = typeof obj?.code === "string" ? obj.code.trim() : null;
  const rawDetail = typeof obj?.detail === "string" ? obj.detail.trim() : undefined;
  const rawMessage =
    typeof error === "string"
      ? error.trim()
      : typeof obj?.message === "string"
        ? obj.message.trim()
        : "";

  if (isTimeoutError(error, obj, rawMessage)) {
    return "The computer did not respond in time. Check that it is online and try again.";
  }
  if (isNetworkError(obj, rawMessage)) {
    return "Could not reach this computer. Check that it is online and connected, then try again.";
  }

  if (isPlainUserMessage(rawDetail)) return rawDetail;

  if (rawCode) {
    const mappedCode = FORK_CODE_MESSAGES[rawCode];
    if (mappedCode) return mappedCode;
  }

  const status = statusFrom(obj, rawCode);
  if (status !== null) {
    const mappedStatus = messageForStatus(status);
    if (mappedStatus) return mappedStatus;
  }

  if (rawMessage && FORK_CODE_MESSAGES[rawMessage]) {
    return FORK_CODE_MESSAGES[rawMessage];
  }
  if (isPlainUserMessage(rawMessage)) return rawMessage;

  return fallback;
}
