import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { MatterBotGmailError, type GmailMessage, type GmailRequest } from "./gmailTypes.ts";

import type { ClaudeInbox } from "./claudeMail.ts";
type ClaudeAccount = ClaudeInbox | { readonly id: string; readonly legacy: GmailMcpClient };
export type GmailClient = GmailMcpClient | { readonly claude: ReadonlyArray<ClaudeAccount> };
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

// The account list belongs to the tool schema. Link IDs are opaque and must never
// be inferred from list positions, profile IDs or an email address.
function links(field: unknown) {
  const { description, enum: ids } = object(field);
  const entries = new Map<string, string | undefined>();
  const add = (id: unknown, email?: string) => {
    if (typeof id !== "string" || !id.trim() || entries.has(id)) fail("sign_in");
    entries.set(id, email);
  };
  const list = string(description).match(/\[\s*\{[\s\S]*\}\s*\]/)?.[0];
  if (list) {
    for (const row of records(parse(list))) add(row.link_id, address(row.profile_email));
    const emails = new Set(entries.values());
    if (emails.size !== entries.size) fail("sign_in");
  }
  if (ids !== undefined) {
    if (!Array.isArray(ids) || !ids.every(Predicate.isString)) fail();
    if (list) {
      if (new Set(ids).size !== entries.size || ids.some((id) => !entries.has(id))) fail("sign_in");
    } else {
      for (const id of ids) add(id);
    }
  }
  return list || ids !== undefined ? entries : undefined;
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
    links: links(props.link_id),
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

function supports(tool: Tool, linkId: string | undefined, email?: string) {
  if (Object.hasOwn(tool.props, "link_id") !== (linkId !== undefined)) return false;
  if (
    ["account", "accountId", "account_id", "linkId", "user_id", "userId"].some(
      (key) => key in tool.props,
    )
  )
    return false;
  if (linkId === undefined || !tool.links) return true;
  const expected = tool.links.get(linkId);
  return tool.links.has(linkId) && (!email || !expected || email === expected);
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
  if (linkId !== undefined) args.link_id = linkId;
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
    "link_id",
    "to",
    "subject",
    body,
    field(tool, "from_address", "from"),
    field(tool, "mime_type", "mimeType", "content_type"),
  ];
  if (tool.required.some((key) => !names.includes(key))) return;
  return body;
}

async function discoverClaude(inbox: ClaudeAccount): Promise<Account> {
  if ("legacy" in inbox) {
    const profiles = await discoverGmail(inbox.legacy);
    const [profile] = profiles;
    if (!profile || profiles.length !== 1 || profile.linkId !== undefined) fail("sign_in");
    return { ...profile, linkId: inbox.id };
  }
  return {
    email: await claudeAddress(inbox),
    linkId: inbox.id,
    mode: inbox.send ? "send" : inbox.draft ? "draft" : "read",
  };
}

export async function discoverGmail(client: GmailClient): Promise<ReadonlyArray<Account>> {
  if ("claude" in client) {
    const verified = new Map<string, Account | undefined>();
    for (const inbox of client.claude) {
      if (client.claude.filter((c) => c.id === inbox.id).length !== 1) continue;
      // A signed-out sibling must not hide a usable inbox. Connect selects by
      // source and email, so two connectors claiming one address are ambiguous.
      const account = await discoverClaude(inbox).catch(() => undefined);
      if (account) verified.set(account.email, verified.has(account.email) ? undefined : account);
    }
    const accounts = [...verified.values()].filter(Predicate.isNotUndefined);
    if (client.claude.length && !accounts.length) fail("sign_in");
    return accounts;
  }
  const tools = connector(client);
  if (!tools) return [];
  const { profile, search, read, draft, send } = tools;
  if (!search || !read || !queryField(search) || !threadField(read)) fail();
  const ids = "link_id" in profile.props ? profile.links?.keys() : [undefined];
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
  if ("claude" in client) {
    const matches = client.claude.filter((c) => c.id === linkId);
    const inbox = matches[0];
    if (!inbox || matches.length !== 1) fail("sign_in");
    if ("legacy" in inbox) return callGmail(inbox.legacy, request, undefined);
    if ((await claudeAddress(inbox)) !== request.email) fail("sign_in");
    if (request.op === "search") return searchClaude(inbox, request);
    return callGmail(claudeTools(inbox, request.email), request, undefined);
  }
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

// Claude's Gmail tools don't offer get_profile. Use the owner in Gmail's
// canonical thread link, never a message header, connector order or display name.
async function claudeThread(
  inbox: ClaudeInbox,
  id: string,
  format: "METADATA_ONLY" | "PLAIN_TEXT",
) {
  const data = result(await inbox.call("get_thread", { threadId: id, messageFormat: format }));
  const url = string(data.viewUrl);
  if (data.id !== id || data.omittedContent || !URL.canParse(url)) fail("sign_in");
  if (format === "METADATA_ONLY") checkPage(data);
  const link = new URL(url);
  const owner = link.searchParams.getAll("authuser");
  if (
    link.origin !== "https://mail.google.com" ||
    link.pathname !== "/mail/" ||
    link.username ||
    link.password ||
    owner.length !== 1
  )
    fail("sign_in");
  return { email: address(owner[0]), messages: records(data.messages) };
}

async function claudeAddress(inbox: ClaudeInbox) {
  const data = result(
    await inbox.call("search_threads", { pageSize: 1, view: "THREAD_VIEW_IDS_ONLY" }),
  );
  const id = rawThreadId(records(data.threads)[0]?.id);
  return (await claudeThread(inbox, id, "METADATA_ONLY")).email;
}

async function checkedThread(inbox: ClaudeInbox, email: string, id: string, full = false) {
  const data = await claudeThread(inbox, id, full ? "PLAIN_TEXT" : "METADATA_ONLY");
  if (data.email !== email || !data.messages.length || data.messages.some((m) => m.threadId !== id))
    fail("sign_in");
  return data.messages;
}

// Claude can omit the page token even for a full page. Use one extra hit
// to prove there is another page. Overlap time boundaries and deduplicate IDs.
async function searchClaude(inbox: ClaudeInbox, request: Extract<GmailRequest, { op: "search" }>) {
  const { email, query, offset } = request;
  const watch = /^in:inbox -from:me after:\d+ before:(?<before>\d+)(?: (?<filter>.+))?$/.exec(
    query,
  )?.groups;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= PAGE_SIZE * MAX_PAGES)
    fail("invalid_request");
  // Search hits omit dates and labels. A newer reply in the metadata can be
  // unrelated to the filter, so only use IDs returned by the search itself.
  const hydrate = async (hit: Fields) => {
    const messages = await checkedThread(inbox, email, rawThreadId(hit.id));
    const matches = records(hit.messages);
    let candidates = messages;
    if (watch?.filter) {
      const missing = new Set(matches.map((m) => string(m.id)));
      if (missing.has("")) fail();
      candidates = messages.filter((m) => missing.delete(string(m.id)));
      if (missing.size) fail();
    }
    const latest = watch
      ? candidates.findLast(
          (m) =>
            Array.isArray(m.labelIds) &&
            m.labelIds.includes("INBOX") &&
            !m.labelIds.includes("SENT") &&
            !m.labelIds.includes("DRAFT"),
        )
      : candidates.at(-1);
    if (!latest) fail();
    return summary(latest, matches.find((m) => m.id === latest.id)?.subject);
  };
  const hits = new Map<string, Fields>();
  const end = offset + 10;
  let params: Fields = { query };
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES + 1) fail();
    const pageSize = Math.min(PAGE_SIZE, end + 1);
    const data = result(
      await inbox.call("search_threads", { ...params, pageSize, view: "THREAD_VIEW_MINIMAL" }),
    );
    checkPage(data, data.nextPageToken);
    if (
      !Object.keys(data).length ||
      (data.threads == null && String(data.resultCountEstimate) === "0" && !data.nextPageToken)
    ) {
      if (params.pageToken) fail();
      break;
    }
    const rows = records(data.threads);
    if (params.pageToken && !rows.length) fail();
    const previous = hits.size;
    for (const row of rows) {
      if (row.omittedContent) fail();
      hits.set(rawThreadId(row.id), row);
    }
    if (hits.size > end) break;
    if (data.nextPageToken != null) {
      if (hits.size === previous || !string(data.nextPageToken).trim()) fail();
      params.pageToken = data.nextPageToken;
    } else {
      if (rows.length < pageSize) break;
      if (hits.size === previous) fail();
      const last = await hydrate(rows.at(-1)!);
      const seconds = Math.floor(Date.parse(last.timestamp) / 1000) + 1;
      params = {
        query: watch
          ? query.replace(/before:\d+/, "before:" + Math.min(seconds, Number(watch.before)))
          : query + " before:" + seconds,
      };
    }
  }
  const rows = [...hits.values()].slice(offset, end);
  const results: ReturnType<typeof summary>[] = [];
  for (let i = 0; i < rows.length; i += 4) {
    const batch = await Promise.all(rows.slice(i, i + 4).map(hydrate));
    results.push(...batch);
  }
  return { email, results, nextOffset: hits.size > end ? end : null };
}

function claudeTools(inbox: ClaudeInbox, email: string): GmailMcpClient {
  const text = { type: "string" };
  const write = { to: { type: "array" }, body: text, subject: text };
  const tool = (name: string, properties: Fields) => ({
    name,
    inputSchema: { type: "object", properties },
  });
  const wrap = (structuredContent: Fields) => ({ structuredContent });
  return {
    tools: [
      tool("get_profile", {}),
      tool("get_thread", { threadId: text }),

      ...(inbox.draft ? [tool("create_draft", { ...write, reply_message_id: text })] : []),
      ...(inbox.send ? [tool("send_message", { ...write, threadId: text })] : []),
    ],
    async call(name, args) {
      if (name === "get_profile") return wrap({ email });
      if (name === "get_thread") {
        const id = rawThreadId(args.threadId);
        return wrap({
          id,
          messages: (await checkedThread(inbox, email, id, true)).map((m) => ({
            ...m,
            from: m.sender,
            to: m.toRecipients,
            body: m.plaintextBody || htmlText(string(m.htmlBody)),
          })),
        });
      }
      const fields = {
        to: args.to,
        body: args.body,
        subject: args.subject,
        includeSignature: false,
      };
      if (name === "create_draft" && inbox.draft)
        return inbox.call("create_draft", {
          ...fields,
          ...(args.reply_message_id ? { replyToMessageId: args.reply_message_id } : {}),
        });
      if (name !== "send_message" || !inbox.send) fail("forbidden");
      const receipt = result(
        await inbox.call("send_message", {
          ...fields,
          ...(args.threadId ? { replyThreadId: args.threadId } : {}),
        }),
      );
      if (
        populated(receipt.ccRecipients) ||
        populated(receipt.bccRecipients) ||
        !Array.isArray(receipt.labelIds) ||
        !receipt.labelIds.includes("SENT")
      )
        fail("delivery_unknown");
      return wrap({
        ...receipt,
        from: receipt.sender,
        to: receipt.toRecipients,
        body: receipt.plaintextBody,
      });
    },
  };
}
