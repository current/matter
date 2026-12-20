import {
  legacySelector,
  legacyAccountIds,
  withLegacyAccount,
} from "../connectors/legacyAccount.ts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { MatterBotGmailError, type GmailMessage, type GmailRequest } from "./gmailTypes.ts";

export type GmailClient = GmailMcpClient;
export interface GmailMcpClient {
  readonly tools: ReadonlyArray<{
    readonly name: string;
    readonly inputSchema: unknown;
    readonly annotations?: unknown;
  }>;
  readonly call: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
}

type Fields = Record<string, unknown>;
type Account = { email: string; linkId?: string; mode: "read" | "draft" | "send" };
const PAGE_SIZE = 50;
const MAX_PAGES = 10;
const MAX_MESSAGES = 30;
const MAX_BODY = 12_000;

function fail(reason: MatterBotGmailError["reason"] = "unavailable"): never {
  throw new MatterBotGmailError({ reason });
}

const object = (value: unknown): Fields => (Predicate.isObject(value) ? value : {});
const string = (value: unknown) => (typeof value === "string" ? value : "");
const json = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const parse = (value: unknown) => Option.getOrUndefined(json(value));
const isGmailError = Schema.is(MatterBotGmailError);

function records(value: unknown): Fields[] {
  if (!Array.isArray(value) || !value.every(Predicate.isObject)) fail();
  return value;
}

function address(value: unknown, reason: "sign_in" | "invalid_request" = "sign_in") {
  const email = string(value).trim().toLowerCase();
  if (email.length > 320 || !/^[^\s<>,;@"\\\p{Cc}]+@[^\s<>,;@"\\\p{Cc}]+$/u.test(email))
    fail(reason);
  return email;
}

function describe(tool: GmailMcpClient["tools"][number]) {
  const schema = tool.inputSchema;
  if (!Predicate.isObject(schema)) fail();
  const props = object(schema.properties);
  const required = schema.required ?? [];
  if (!Array.isArray(required) || !required.every(Predicate.isString)) fail();
  return {
    name: tool.name,
    props,
    required,
    readOnly: object(tool.annotations).readOnlyHint,
    links: legacyAccountIds(props),
  };
}
type Tool = ReturnType<typeof describe>;

function connector(client: GmailMcpClient) {
  const profiles = client.tools.filter(({ name }) =>
    /^(?:(?:.*[_.:/-])?gmail[_.:/-]+)?get_profile$/i.test(name),
  );
  const [first] = profiles;
  if (!first) return;
  if (profiles.length !== 1) fail();
  const profile = describe(first);
  const prefix = profile.name.slice(0, -"get_profile".length);
  const find = (...names: string[]) => {
    const found = client.tools.filter((tool) => names.some((name) => tool.name === prefix + name));
    if (found.length > 1) fail();
    return found[0] && describe(found[0]);
  };
  return {
    profile,
    search: find("search_emails", "search_messages", "list_messages"),
    read: find("read_email_thread", "read_thread", "get_thread"),
    draft: find("create_draft"),
    send: find("send_email", "send_message"),
  };
}

function supports(tool: Tool, linkId: string | undefined, _email?: string) {
  if (Object.hasOwn(tool.props, legacySelector) !== (linkId !== undefined)) return false;
  if (
    ["account", "accountId", "account_id", "linkId", "user_id", "userId"].some(
      (key) => key in tool.props,
    )
  )
    return false;
  if (linkId === undefined || !tool.links) return true;
  return tool.links.has(linkId);
}

function field(tool: Tool, ...names: string[]) {
  const keys = names.filter((name) => name in tool.props);
  if (keys.length > 1) fail();
  return keys[0];
}

function result(raw: unknown): Fields {
  const response = object(raw);
  if (response.isError || response.error) fail();
  let value = response.structuredContent;
  if (value == null || (Predicate.isObject(value) && !Object.keys(value).length)) {
    const blocks = records(response.content);
    if (blocks.length !== 1 || blocks[0]?.type !== "text") fail();
    value = parse(blocks[0].text);
  }
  if (!Predicate.isObject(value) || value.error || value.isError || value.success === false) fail();
  return value;
}

async function invoke(
  client: GmailMcpClient,
  tool: Tool,
  linkId: string | undefined,
  args: Fields,
  send = false,
) {
  args = withLegacyAccount(args, linkId);
  if (tool.required.some((name) => !Object.hasOwn(args, name))) fail();
  try {
    return result(await client.call(tool.name, args));
  } catch (error) {
    // A connection rule can deny a tool locally, before dispatch.
    if (isGmailError(error) && error.reason === "forbidden") throw error;
    fail(send ? "delivery_unknown" : "unavailable");
  }
}

async function verify(
  client: GmailMcpClient,
  profile: Tool,
  linkId: string | undefined,
  expected?: string,
) {
  if (!supports(profile, linkId, expected) || (linkId !== undefined && !profile.links))
    fail("sign_in");
  if (profile.readOnly === false) fail();
  const row = await invoke(client, profile, linkId, {});
  const emails = new Set(
    [row.email, row.emailAddress, row.email_address]
      .filter(Predicate.isNotNullish)
      .map((value) => address(value)),
  );
  const [email] = emails;
  if (
    !email ||
    emails.size !== 1 ||
    !supports(profile, linkId, email) ||
    (expected !== undefined && email !== expected)
  )
    fail("sign_in");
  return email;
}

const queryField = (tool: Tool) =>
  tool.readOnly === false ? undefined : field(tool, "query", "q");
const threadField = (tool: Tool) =>
  tool.readOnly === false ? undefined : field(tool, "thread_id", "threadId", "id");
const extras = ["cc", "bcc", "attachment_files", "attachments"];
const populated = (value: unknown) => (Array.isArray(value) ? value.length > 0 : Boolean(value));

function composeField(tool: Tool) {
  const props = tool.props;
  if (tool.readOnly === true || !("to" in props) || !("subject" in props)) return;
  const implicit = [...extras, "reply_message_id", "thread_id", "threadId"];
  if (implicit.some((key) => populated(object(props[key]).default))) return;
  const body = field(tool, "payload", "body", "text");
  if (!body) return;
  const type = object(props[body]).type;
  if (type !== undefined && type !== (body === "payload" ? "object" : "string")) return;
  const names = [
    legacySelector,
    "to",
    "subject",
    body,
    field(tool, "from_address", "from"),
    field(tool, "mime_type", "mimeType", "content_type"),
  ];
  if (tool.required.some((key) => !names.includes(key))) return;
  return body;
}

export async function discoverGmail(client: GmailClient): Promise<ReadonlyArray<Account>> {
  const tools = connector(client);
  if (!tools) return [];
  const { profile, search, read, draft, send } = tools;
  if (!search || !read || !queryField(search) || !threadField(read)) fail();
  const ids = legacySelector in profile.props ? profile.links?.keys() : [undefined];
  if (!ids) fail("sign_in");
  const accounts: Account[] = [];
  for (const linkId of ids) {
    const email = await verify(client, profile, linkId);
    if (accounts.some((account) => account.email === email)) fail("sign_in");
    if (!supports(search, linkId, email) || !supports(read, linkId, email)) fail("sign_in");
    const usable = (tool?: Tool) => tool && supports(tool, linkId, email) && composeField(tool);
    accounts.push({
      email,
      ...(linkId === undefined ? {} : { linkId }),
      mode: usable(send) ? "send" : usable(draft) ? "draft" : "read",
    });
  }
  return accounts;
}

function rawThreadId(id: unknown) {
  const raw = string(id).replace(/^thread-f:/, "");
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(raw)) fail();
  return raw;
}

function timestamp(row: Fields, fallback?: string) {
  const internal = row.internal_date ?? row.internalDate;
  const value = internal ?? row.email_ts ?? row.timestamp ?? row.date ?? fallback;
  if (typeof value !== "number" && typeof value !== "string") fail();
  let input = value;
  if (typeof value === "number" || /^\d+$/.test(value)) {
    const n = Number(value);
    input = internal == null && n < 1e11 ? n * 1000 : n;
  }
  const instant = DateTime.make(input);
  if (Option.isNone(instant)) fail();
  return DateTime.formatIso(instant.value);
}

function summary(row: Fields, subject = row.subject) {
  const labels = row.labels ?? row.label_ids ?? row.labelIds;
  const read = row.is_read ?? row.isRead;
  if (typeof read !== "boolean" && !Array.isArray(labels)) fail();
  return {
    threadId: "thread-f:" + rawThreadId(row.thread_id ?? row.threadId),
    subject: string(subject).slice(0, 998),
    timestamp: timestamp(row),
    isUnread:
      typeof read === "boolean" ? !read : Array.isArray(labels) && labels.includes("UNREAD"),
  };
}

type CheckedCall = (tool: Tool, args: Fields) => Promise<Fields>;

function checkPage(data: Fields, next?: unknown) {
  if (
    data.omittedContent ||
    data.partial ||
    data.incomplete ||
    data.truncated ||
    (next == null && (data.has_more || data.hasMore))
  )
    fail();
}

async function search(
  call: CheckedCall,
  tool: Tool,
  request: Extract<GmailRequest, { op: "search" }>,
) {
  const { email, query, offset } = request;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= PAGE_SIZE * MAX_PAGES)
    fail("invalid_request");
  const q = queryField(tool);
  const limit = field(tool, "max_results", "maxResults");
  const token = field(tool, "next_page_token", "page_token", "pageToken");
  if (!q) fail();
  // Offsets count messages, including multiple hits in a thread. Gmail's tokens
  // belong to this query and account and never leave this invocation.
  const args: Fields = { [q]: query };
  if (limit) args[limit] = PAGE_SIZE;
  const seen = new Set<string>();
  let skip = offset;
  for (let page = 0; page < MAX_PAGES; page++) {
    const data = await call(tool, { ...args });
    const rows = records(data.emails ?? data.messages);
    const next = data.next_page_token ?? data.nextPageToken;
    checkPage(data, next);
    if (rows.length > PAGE_SIZE) fail();
    if (next != null) {
      if (!token || typeof next !== "string" || !next.trim() || seen.has(next) || !rows.length)
        fail();
      seen.add(next);
      args[token] = next;
    }
    if (skip < rows.length || next == null) {
      const results = rows.slice(skip).map((row) => summary(row));
      return { email, results, nextOffset: next == null ? null : offset + results.length };
    }
    skip -= rows.length;
  }
  fail();
}

function htmlText(html: string) {
  let text = "";
  const walk = (node: DefaultTreeAdapterTypes.Node, depth: number) => {
    if (depth > 64 || text.length >= MAX_BODY) return;
    if ("value" in node) text += node.value;
    if (!("childNodes" in node) || /^(script|style|title|head)$/.test(node.nodeName)) return;
    for (const child of node.childNodes) walk(child, depth + 1);
    if (/^(br|div|p|li|tr)$/.test(node.nodeName)) text += "\n";
  };
  walk(parseFragment(html.slice(0, 256_000)), 0);
  return text.trim();
}

function bodyOf(payload: Fields) {
  let html = "";
  const plain = (part: Fields, depth: number): string => {
    if (depth > 16 || part.filename || part.content_disposition === "attachment") return "";
    const mime = string(part.mime_type ?? part.mimeType)
      .toLowerCase()
      .split(";")[0];
    const body = object(part.body);
    if (mime === "text/plain" || mime === "text/html" || !mime) {
      const content =
        string(body.content) ||
        (typeof body.data === "string" ? Buffer.from(body.data, "base64url").toString("utf8") : "");
      if (mime === "text/html") html ||= content;
      else if (content) return content;
    }
    if (part.parts && (!mime || mime.startsWith("multipart/"))) {
      for (const child of records(part.parts)) {
        const text = plain(child, depth + 1);
        if (text) return text;
      }
    }
    return "";
  };
  return plain(payload, 0) || (html && htmlText(html));
}

function mailbox(value: unknown) {
  const text = string(object(value).email ?? value).trim();
  return (text.match(/^[^<>@]*<([^<>]+)>$/)?.[1] ?? text).trim().toLowerCase();
}

function headersOf(row: Fields) {
  const headers = records(object(row.payload).headers ?? row.headers ?? []);
  return (name: string) => {
    const matches = headers.filter((h) => string(h.name).toLowerCase() === name);
    if (matches.length > 1 && name !== "to") fail();
    return matches.map((h) => string(h.value)).join(", ");
  };
}

function message(row: Fields) {
  const header = headersOf(row);
  const id = string(row.id ?? row.message_id ?? row.messageId);
  if (!id.trim()) fail();
  const to = row.to ?? header("to");
  const labels = row.label_ids ?? row.labelIds ?? row.labels ?? [];
  if (!Array.isArray(labels)) fail();
  return {
    messageId: id,
    from: mailbox(header("from") || row.from_ || row.from),
    to: (Array.isArray(to) ? to : string(to).split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/))
      .map(mailbox)
      .filter(Boolean),
    subject: header("subject") || string(row.subject),
    timestamp: timestamp(row, header("date")),
    draft: labels.includes("DRAFT") || row.is_draft === true,
    row,
  };
}

async function readThread(call: CheckedCall, tool: Tool, threadId: string, reply: boolean) {
  if (!/^thread-f:[a-zA-Z0-9_-]{1,128}$/.test(threadId)) fail("invalid_request");
  const key = threadField(tool);
  if (!key) fail();
  const limit = field(tool, "max_messages", "maxMessages");
  const id = rawThreadId(threadId);
  const data = await call(tool, { [key]: id, ...(limit ? { [limit]: MAX_MESSAGES } : {}) });
  return parseThread(data, id, reply);
}
function parseThread(data: Fields, id: string, reply: boolean) {
  const rows = records(data.messages);
  if (!rows.length) fail(reply ? "invalid_request" : "not_found");
  const thread = data.id ?? data.thread_id ?? data.threadId;
  if (
    (thread != null && rawThreadId(thread) !== id) ||
    rows.some((row) => rawThreadId(row.thread_id ?? row.threadId ?? thread) !== id)
  )
    fail(reply ? "invalid_request" : "unavailable");
  const messages = rows
    .map(message)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .slice(-MAX_MESSAGES);
  const parent = messages.findLast((m) => !m.draft);
  const subject = string(data.subject) || parent?.subject || messages.at(-1)?.subject || "";
  return { messages, subject, parent };
}

function composeArgs(tool: Tool, request: GmailMessage) {
  const body = composeField(tool);
  if (!body) fail();
  const { email, to, subject, text } = request;
  if (
    address(to, "invalid_request") !== to.toLowerCase() ||
    /[\p{Cc}\p{Zl}\p{Zp}]/u.test(subject) ||
    !subject.trim() ||
    !text.trim()
  )
    fail("invalid_request");
  const args: Fields = {
    to: object(tool.props.to).type === "array" ? [to] : to,
    subject,
    [body]: body === "payload" ? { mime_type: "text/plain", body: { content: text } } : text,
  };
  const from = field(tool, "from_address", "from");
  if (from) args[from] = email;
  const mime = field(tool, "mime_type", "mimeType", "content_type");
  if (mime) args[mime] = "text/plain";
  return args;
}

const subjectOf = (subject: string) => subject.replace(/^re:\s*/i, "");

function matchesSend(receipt: Fields, request: GmailMessage) {
  const labels = receipt.label_ids ?? receipt.labelIds ?? receipt.labels;
  if (
    labels != null &&
    (!Array.isArray(labels) || !labels.includes("SENT") || labels.includes("DRAFT"))
  )
    return false;
  const header = headersOf(receipt);
  const sender = header("from") || receipt.from_address || receipt.from;
  const to = header("to") || receipt.to;
  const subject = header("subject") || receipt.subject;
  const body = object(object(receipt.payload).body).content ?? receipt.body ?? receipt.text;
  return (
    receipt.sent !== false &&
    !extras.some((key) => populated(receipt[key])) &&
    (receipt.status == null ||
      ["sent", "success", "ok"].includes(string(receipt.status).toLowerCase())) &&
    (sender == null || mailbox(sender) === request.email) &&
    (to == null ||
      mailbox(Array.isArray(to) && to.length === 1 ? to[0] : to) === request.to.toLowerCase()) &&
    !header("cc") &&
    !header("bcc") &&
    (subject == null || subject === request.subject) &&
    (body == null || string(body).replaceAll("\r\n", "\n") === request.text)
  );
}

export async function callGmail(
  client: GmailClient,
  request: GmailRequest,
  linkId: string | undefined,
): Promise<unknown> {
  const tools = connector(client);
  if (!tools) fail("sign_in");
  const { email, op } = request;
  const call: CheckedCall = async (tool, args) => {
    if (!supports(tool, linkId, email)) fail("sign_in");
    await verify(client, tools.profile, linkId, email);
    return invoke(client, tool, linkId, args, tool === tools.send);
  };
  const tool = tools[op];
  if (!tool) fail();
  if (op === "search") return search(call, tool, request);
  if (op === "read") {
    const { threadId } = request;
    const { messages, subject } = await readThread(call, tool, threadId, false);
    return threadResult(email, threadId, messages, subject);
  }

  const args = composeArgs(tool, request);
  const reply = request.replyToThreadId;
  if (reply !== undefined) {
    if (!tools.read) fail();
    const threadKey = field(tool, "thread_id", "threadId");
    // Codex Apps automatically quotes the parent with reply_message_id. That
    // extra body was never part of the user's approval for a send.
    if (!threadKey && (op === "send" || !("reply_message_id" in tool.props)))
      fail("invalid_request");
    const { parent, subject } = await readThread(call, tools.read, reply, true);
    if (
      !parent ||
      parent.from !== request.to.toLowerCase() ||
      subjectOf(subject) !== subjectOf(request.subject) ||
      (parent.subject && subjectOf(parent.subject) !== subjectOf(request.subject))
    )
      fail("invalid_request");
    if (threadKey) args[threadKey] = rawThreadId(reply);
    else args.reply_message_id = parent.messageId;
  }

  const receipt = await call(tool, args);
  const saved = op === "draft" ? object(receipt.message) : receipt;
  const id =
    op === "draft"
      ? (receipt.id ?? receipt.draft_id ?? receipt.draftId)
      : (receipt.id ?? receipt.message_id ?? receipt.messageId);
  const thread = saved.thread_id ?? saved.threadId ?? receipt.thread_id ?? receipt.threadId;
  if (!string(id).trim() || (reply && thread !== rawThreadId(reply) && thread !== reply))
    fail(op === "send" ? "delivery_unknown" : "unavailable");
  if (op === "draft") return { status: "draft" };
  try {
    if (matchesSend(receipt, request)) return { status: "sent" };
  } catch {
    // A malformed receipt can still follow a successful send.
  }
  fail("delivery_unknown");
}

function threadResult(
  email: string,
  threadId: string,
  messages: ReturnType<typeof message>[],
  subject: string,
) {
  return {
    email,
    threadId,
    subject,
    messages: messages.map(({ messageId, from, to, timestamp, row }) => ({
      messageId,
      from,
      to,
      timestamp,
      body: (
        string(row.body ?? row.text) ||
        bodyOf(object(row.payload)) ||
        string(row.snippet)
      ).slice(0, MAX_BODY),
    })),
  };
}
export function googleThread(response: Fields, email: string, threadId: string) {
  const { messages, subject } = parseThread(response, rawThreadId(threadId), false);
  return threadResult(email, threadId, messages, subject);
}
export function googleReply(response: Fields, input: GmailMessage) {
  const threadId = rawThreadId(input.replyToThreadId);
  const { parent, subject } = parseThread(response, threadId, true);
  if (
    !parent ||
    parent.from !== input.to.toLowerCase() ||
    subjectOf(subject) !== subjectOf(input.subject)
  )
    fail("invalid_request");
  return { threadId, messageId: headersOf(parent.row)("message-id") };
}
export function googlePage(response: Fields, email: string) {
  return {
    email,
    results: records(response.messages).map((row) => summary(row, headersOf(row)("subject"))),
    nextOffset: response.nextOffset,
  };
}
