// @effect-diagnostics globalJsonInEffect:off -- Aside's CLI exchanges JSON over stdin/stdout.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ProcessRunner from "../../../processRunner.ts";

export class MatterBotGmailError extends Schema.TaggedError<MatterBotGmailError>()(
  "MatterBotGmailError",
  {
    reason: Schema.Literals([
      "disabled",
      "forbidden",
      "not_found",
      "sign_in",
      "unavailable",
      "storage",
      "invalid_request",
      "delivery_unknown",
    ]),
  },
) {}
export interface GmailMessage {
  readonly email: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly replyToThreadId?: string;
}
export type GmailRequest =
  | { op: "discover" }
  | { op: "search"; email: string; query: string; offset: number }
  | { op: "read"; email: string; threadId: string }
  | ({ op: "draft" | "send" } & GmailMessage);

const Envelope = Schema.fromJsonString(
  Schema.Struct({
    run: Schema.Struct({
      error: Schema.NullOr(Schema.String),
      content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
    }),
  }),
);

const decodeEnvelope = Schema.decodeUnknownEffect(Envelope);
const decodeResult = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

// Resolve the Gmail index on every call. It changes when the host signs in or out.
// Only this fixed program runs in Aside. Input goes through stdin, never argv or shell expansion.
const program = String.raw`
const address = a => (typeof a?.email === "string" ? a.email.trim().toLowerCase() : "");
const accounts = async () => {
  const rows = (await googleAccounts.list()).map(a => ({ email: address(a), id: a?.accountId }));
  const valid = new Map();
  for (const { email, id } of rows) {
    if (!Number.isSafeInteger(id) || id < 0 || email.length > 320 || !/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(email))
      continue;
    if (rows.some(a => (a.email === email && a.id !== id) || (a.id === id && a.email !== email))) continue;
    valid.set(email, id);
  }
  return valid;
};
let uid;
const current = async () => (await accounts()).get(input.email) === uid;
const subject = s => (input.replyToThreadId ? s.replace(/^re:\s*/i, "") : s);
const hasLabel = (m, name) => m.labels.some(label => label.toLowerCase() === name);
const isDraft = m => hasLabel(m, "draft");
const plain = text => text.replace(/\r\n/g, "\n");
const matches = m =>
  m.messageId &&
  address(m.from) === input.email &&
  m.to.length === 1 &&
  address(m.to[0]) === input.to.toLowerCase() &&
  !m.cc?.length &&
  !m.bcc?.length &&
  !m.attachments?.length &&
  (m.subject === undefined || subject(m.subject) === subject(input.subject)) &&
  plain(m.body) === plain(input.text);
const threadMatches = (thread, id) =>
  thread?.threadId === id && subject(thread.subject) === subject(input.subject);
const chronological = messages => messages.toSorted((a, b) => a.timestamp.valueOf() - b.timestamp.valueOf());
const recentSentThreads = async since => {
  const page = await gmail.search(uid, "in:sent to:" + input.to + " after:" + Math.floor(since / 1000));
  return page.results
    .filter(r => r.subject === input.subject && r.timestamp.valueOf() >= since)
    .map(r => r.threadId);
};
const checkComposer = expected => {
  if (!location.pathname.startsWith("/mail/u/" + expected.uid + "/")) return false;
  const bodies = [...document.querySelectorAll("[contenteditable=true][role=textbox]")].filter(
    e => e.getClientRects().length,
  );
  if (bodies.length !== 1) return false;
  const body = bodies[0];
  // Inline replies may share the page with every participant in the conversation.
  let box = body.parentElement;
  const send = '[role=button][data-tooltip^="Send "]';
  while (
    box &&
    box !== document.body &&
    !box.matches("[role=dialog]") &&
    !(box.querySelector("input[name=from],input[name=to],[name=subjectbox]") && box.querySelector(send))
  )
    box = box.parentElement;
  if (!box || box === document.body) return false;
  if (expected.op === "send" && ![...box.querySelectorAll(send)].some(e => e.getClientRects().length))
    return false;
  const identity = document
    .querySelector('a[aria-label*="Google Account"]')
    ?.getAttribute("aria-label")
    ?.toLowerCase();
  if (!identity?.includes("(" + expected.email + ")")) return false;
  const mailbox = value => (value.match(/^[^@<>]*<([^<>]+)>$/)?.[1] ?? value).trim().toLowerCase();
  const sender = box.querySelector("input[name=from]")?.value;
  if (sender && mailbox(sender) !== expected.email) return false;
  if ([...box.querySelectorAll("[name=cc],[name=bcc]")].some(e => e.value?.trim())) return false;
  const recipients = [...box.querySelectorAll("[name=to]")]
    .filter(e => e.value?.trim())
    .map(e => mailbox(e.value));
  const chips = [...box.querySelectorAll("span[email]")].map(e => mailbox(e.getAttribute("email")));
  const addresses = [...recipients, ...chips];
  if (
    recipients.length > 1 ||
    chips.length > 1 ||
    !addresses.length ||
    addresses.some(email => email !== expected.to.toLowerCase())
  )
    return false;
  const title = (box.querySelector("[name=subjectbox]") || box.querySelector("[name=subject]"))?.value;
  if (
    expected.replyToThreadId
      ? title !== undefined && title.replace(/^re:\s*/i, "") !== expected.subject.replace(/^re:\s*/i, "")
      : title !== expected.subject
  )
    return false;
  return (
    body.innerText.replace(/\r\n/g, "\n").trimEnd() === expected.text.trimEnd() &&
    !body.querySelector("img,iframe,object")
  );
};

let attempted = false;
const run = async () => {
  const initial = await accounts();
  if (input.op === "discover") return { emails: [...initial.keys()] };
  uid = initial.get(input.email);
  if (uid === undefined) return { error: "sign_in" };
  if (input.op === "search") {
    const page = await gmail.search(uid, input.query, { offset: input.offset });
    if (typeof page.hasMore !== "boolean" || (page.hasMore && !Number.isSafeInteger(page.nextOffset)))
      return { error: "unavailable" };
    return {
      email: input.email,
      results: page.results.map(r => ({
        threadId: r.threadId,
        subject: (r.subject ?? "").slice(0, 998),
        timestamp: r.timestamp.toISOString(),
        isUnread: r.isUnread,
      })),
      nextOffset: page.hasMore ? page.nextOffset : null,
    };
  }
  if (input.op === "read") {
    const thread = await gmail.getThread(uid, input.threadId);
    if (!thread) return { error: "not_found" };
    return {
      email: input.email,
      threadId: thread.threadId,
      subject: thread.subject ?? "",
      messages: chronological(thread.messages)
        .slice(-30)
        .map(m => ({
          messageId: m.messageId,
          from: m.from.email,
          to: m.to.map(p => p.email),
          timestamp: m.timestamp.toISOString(),
          body: m.body.slice(0, 12000),
        })),
    };
  }
  const html = input.text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "<br>");
  const reply = input.replyToThreadId;
  const previous = new Set();
  if (reply) {
    const original = await gmail.getThread(uid, reply);
    if (!threadMatches(original, reply)) return { error: "invalid_request" };
    const drafts = original.messages.filter(isDraft);
    const messages = chronological(original.messages.filter(m => !isDraft(m)));
    if (
      address(messages.at(-1)?.from) !== input.to.toLowerCase() ||
      drafts.length > 1 ||
      (drafts.length && !matches(drafts[0]))
    )
      return { error: "invalid_request" };
    if (drafts.length && input.op === "draft") return { status: "draft" };
    for (const m of messages) previous.add(m.messageId);
    if (!(await current())) return { error: "sign_in" };
  } else if (input.op === "send") {
    // A previous copy can share the send timestamp, especially with clock skew.
    for (const id of await recentSentThreads(Date.now())) {
      const thread = await gmail.getThread(uid, id);
      if (!threadMatches(thread, id)) return { error: "unavailable" };
      for (const m of thread.messages) previous.add(m.messageId);
    }
    if (!(await current())) return { error: "sign_in" };
  }
  const p = reply
    ? await gmail.openReplyComposer(uid, { threadId: reply, bodyHtml: html })
    : await gmail.openComposer(uid, { to: input.to, subject: input.subject, bodyHtml: html });
  try {
    const editor = p.locator("[contenteditable=true][role=textbox]:visible");
    await editor.waitFor({ state: "visible", timeout: 10000 });
    const check = () => p.evaluate(checkComposer, { ...input, uid });
    if (!(await check())) return { error: "invalid_request" };
    if (input.op === "draft") {
      const saved = p
        .getByText("Draft saved", { exact: true })
        .first()
        .waitFor({ state: "visible", timeout: 12000 });
      if (reply) {
        await saved.catch(() => {});
        if (!(await current())) return { error: "sign_in" };
        const thread = await gmail.getThread(uid, reply);
        if (!threadMatches(thread, reply) || !thread.messages.some(m => isDraft(m) && matches(m)))
          return { error: "unavailable" };
      } else {
        await saved;
        if (!(await check())) return { error: "invalid_request" };
      }
      return { status: "draft" };
    }
    const send = p.locator('[role=button][data-tooltip^="Send "]:visible');
    if ((await send.count()) !== 1) return { error: "unavailable" };
    if (!(await current())) return { error: "sign_in" };
    if (!(await check())) return { error: "invalid_request" };
    const clickedAt = Date.now();
    attempted = true;
    await send.click({ timeout: 4000 });
    // The toast and tab close only tell us when to look for the sent message.
    if (reply)
      await p
        .getByText("Message sent", { exact: true })
        .first()
        .waitFor({ timeout: 10000 })
        .catch(() => {});
    else if (!p.isClosed()) await p.waitForEvent("close", { timeout: 10000 }).catch(() => {});
    if (!(await current())) return { error: "delivery_unknown" };
    for (const id of reply ? [reply] : await recentSentThreads(clickedAt)) {
      const thread = await gmail.getThread(uid, id);
      if (
        threadMatches(thread, id) &&
        thread.messages.some(
          m =>
            !previous.has(m.messageId) &&
            m.timestamp.valueOf() >= clickedAt &&
            hasLabel(m, "sent") &&
            !isDraft(m) &&
            matches(m),
        )
      )
        return { status: "sent" };
    }
    return { error: "delivery_unknown" };
  } finally {
    await closeTab(p).catch(() => {});
  }
};
let result;
try {
  result = await run();
  if (uid !== undefined && !(await current())) result = { error: attempted ? "delivery_unknown" : "sign_in" };
} catch {
  result = { error: attempted ? "delivery_unknown" : "unavailable" };
}
console.log("matter-gmail:" + JSON.stringify(result));
`;

const gmailProgram = (input: GmailRequest) => `const input = ${JSON.stringify(input)};\n${program}`;

export const makeAsideGmail = Effect.gen(function* () {
  const processes = yield* ProcessRunner.ProcessRunner;
  const home = yield* HostProcess.HomeDirectory;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Config.String("PATH").pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
  );
  return Effect.fn("AsideGmail.call")(function* <A, I>(
    input: GmailRequest,
    schema: Schema.Codec<A, I>,
  ) {
    const unavailable = new MatterBotGmailError({ reason: "unavailable" });
    const failure =
      input.op === "send" ? new MatterBotGmailError({ reason: "delivery_unknown" }) : unavailable;
    let binary: string | undefined;
    for (const dir of [
      path.join(home, ".local", "bin"),
      ...paths.split(":").filter((d) => path.isAbsolute(d)),
    ]) {
      const candidate = path.join(dir, "aside");
      if (yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false))) {
        binary = candidate;
        break;
      }
    }
    if (!binary) return yield* unavailable;
    const out = yield* processes
      .run({
        command: binary,
        args: [
          "repl",
          "--host",
          "local",
          "--agent",
          "other",
          "--title",
          "Matter Bots · Gmail",
          "--json",
          "--file",
          "-",
        ],
        stdin: gmailProgram(input),
        cwd: home,
        timeout: "60 seconds",
        maxOutputBytes: 4_000_000,
      })
      .pipe(Effect.mapError(() => failure));
    if (out.code !== 0 || out.timedOut || out.stdoutTruncated || out.stdoutInvalidUtf8)
      return yield* failure;
    const envelope = yield* decodeEnvelope(out.stdout).pipe(Effect.mapError(() => failure));
    const lines = envelope.run.content
      .filter((c) => c.type === "text")
      .flatMap((c) => c.text.split("\n"))
      .filter((l) => l.startsWith("matter-gmail:"));
    const [line] = lines;
    if (!line || lines.length !== 1 || envelope.run.error !== null) return yield* failure;
    const payload = yield* decodeResult(line.slice("matter-gmail:".length)).pipe(
      Effect.mapError(() => failure),
    );
    if (typeof payload === "object" && payload && "error" in payload) {
      if (
        payload.error === "sign_in" ||
        payload.error === "not_found" ||
        payload.error === "invalid_request" ||
        payload.error === "unavailable"
      )
        return yield* new MatterBotGmailError({ reason: payload.error });
      return yield* failure;
    }
    return yield* Schema.decodeUnknownEffect(schema)(payload).pipe(Effect.mapError(() => failure));
  });
});
