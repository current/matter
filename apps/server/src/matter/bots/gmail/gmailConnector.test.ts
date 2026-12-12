import { expect, it } from "@effect/vitest";
import { callGmail, discoverGmail, type GmailMcpClient } from "./gmailConnector.ts";
import { MatterBotGmailError } from "./gmailTypes.ts";

const email = "work@example.test";
const other = "other@example.test";
const to = "reviewer@example.test";
const threadId = "thread-f:ab12";
const search = { op: "search", email, query: "in:inbox", offset: 0 } as const;
const read = { op: "read", email, threadId } as const;
const send = { op: "send", email, to, subject: "Review", text: "<plain> & exact\n " } as const;
const reply = { ...send, replyToThreadId: threadId };
const prefix = "mcp__codex_apps__gmail_";
const link = "work-link";
const links = {
  type: "string",
  description:
    "Select link_id from these accounts.\n" +
    JSON.stringify(
      [
        { link_id: "personal-link", profile_email: other },
        { link_id: link, profile_email: email },
      ],
      null,
      2,
    ),
};
const tool = (name: string, properties: Record<string, unknown>, required: string[] = []) => ({
  name,
  inputSchema: { type: "object", properties, required },
});
const str = { type: "string" };
const number = { type: "integer" };
const compose = {
  from_address: str,
  to: str,
  subject: str,
  payload: { type: "object" },
  reply_message_id: str,
};
function codex(link_id: unknown = links) {
  return [
    tool("mcp__codex_apps__google_drive_get_profile", {}),
    tool(prefix + "get_profile", { link_id }, ["link_id"]),
    tool(prefix + "search_emails", {
      link_id,
      query: str,
      max_results: number,
      next_page_token: str,
    }),
    tool(prefix + "read_email_thread", { link_id, thread_id: str, max_messages: number }),
    tool(prefix + "create_draft", { link_id, ...compose }, ["link_id", "subject", "payload"]),
    tool(prefix + "send_email", { link_id, ...compose }, ["link_id", "to", "subject", "payload"]),
  ];
}

const single = [
  tool("gmail_get_profile", {}),
  tool("gmail_search_messages", { q: str, maxResults: number, pageToken: str }),
  tool("gmail_get_thread", { threadId: str }),
  tool("gmail_create_draft", { to: str, subject: str, body: str, threadId: str }),
];
const singleSend = tool("gmail_send_message", {
  to: { type: "array", items: str },
  subject: str,
  body: str,
  threadId: str,
});
const ok = (structuredContent: unknown) => ({ structuredContent, content: [] });
const json = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const profile = ok({ email });
const hit = {
  thread_id: "ab12",
  email_ts: "2026-11-01T00:00:00Z",
  subject: "Review",
  is_read: false,
};
const incoming = {
  id: "latest",
  thread_id: "ab12",
  internal_date: "1793491200000",
  label_ids: ["INBOX"],
  payload: {
    headers: [
      { name: "From", value: "Reviewer <" + to + ">" },
      { name: "TO", value: '"Last, First" <' + email + ">, " + other },
      { name: "Subject", value: "Re: Review" },
    ],
    mime_type: "multipart/mixed",
    parts: [
      { mime_type: "text/plain", filename: "attached.txt", body: { content: "attachment" } },
      {
        mime_type: "multipart/alternative",
        parts: [
          { mime_type: "text/html", body: { content: "<b>HTML</b>" } },
          { mime_type: "text/plain", body: { content: "Plain text" } },
        ],
      },
    ],
  },
};
const thread = ok({ id: "ab12", messages: [incoming] });

function mock(tools: GmailMcpClient["tools"], ...answers: unknown[]) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const call: GmailMcpClient["call"] = async (name, args) => {
    calls.push([name, args]);
    const response = answers.shift();
    if (response instanceof Error) throw response;
    return response;
  };
  return { tools, call, calls };
}

it("discovers prefixed Gmail tools and checks each declared link against its own profile", async () => {
  const client = mock(codex(), ok({ email: other }), json({ email: email.toUpperCase() }));
  expect(await discoverGmail(client)).toEqual([
    { email: other, linkId: "personal-link", mode: "send" },
    { email, linkId: link, mode: "send" },
  ]);
  expect(client.calls).toEqual([
    [prefix + "get_profile", { link_id: "personal-link" }],
    [prefix + "get_profile", { link_id: link }],
  ]);
  const enumerated = mock(codex({ enum: [link] }).slice(0, -2), profile);
  expect(await discoverGmail(enumerated)).toEqual([{ email, linkId: link, mode: "read" }]);
  const claude = mock(single, json({ emailAddress: email }));
  expect(await discoverGmail(claude)).toEqual([{ email, mode: "draft" }]);
  expect(claude.calls).toEqual([["gmail_get_profile", {}]]);
});

it("rejects ambiguous identities, unknown links and cross-provider or implicit account switches", async () => {
  const repeated = mock(codex({ enum: [link, "another"] }), profile, profile);
  await expect(discoverGmail(repeated)).rejects.toMatchObject({ reason: "sign_in" });
  const mixed = mock([...codex(), ...single]);
  await expect(discoverGmail(mixed)).rejects.toBeInstanceOf(MatterBotGmailError);
  expect(mixed.calls).toHaveLength(0);
  for (const [tools, selection] of [
    [codex(), "unlisted"],
    [codex(), undefined],
    [[...single, singleSend], link],
    [codex(str), link],
    [codex({ ...links, enum: ["different"] }), link],
    [[...codex().slice(0, -1), tool(prefix + "send_email", compose)], link],
  ] as const) {
    const client = mock(tools, profile);
    await expect(callGmail(client, send, selection)).rejects.toMatchObject({ reason: "sign_in" });
    expect(client.calls).toHaveLength(0);
  }
});

it("never uses a stale profile to read, search, draft or send", async () => {
  for (const request of [read, search, { ...send, op: "draft" }, send] as const) {
    const client = mock(codex(), ok({ email: other }));
    await expect(callGmail(client, request, link)).rejects.toMatchObject({ reason: "sign_in" });
    expect(client.calls).toEqual([[prefix + "get_profile", { link_id: link }]]);
  }
});

it("does not infer missing schemas or advertise writes with extra recipients or unknown required fields", async () => {
  const schemaLess = mock(single.map(({ name }) => ({ name, inputSchema: { type: "object" } })));
  await expect(discoverGmail(schemaLess)).rejects.toMatchObject({ reason: "unavailable" });
  expect(schemaLess.calls).toEqual([]);
  for (const sendTool of [
    tool("gmail_send_message", { ...singleSend.inputSchema.properties, bcc: { default: other } }),
    tool("gmail_send_message", singleSend.inputSchema.properties, ["account_name"]),
    { ...singleSend, annotations: { readOnlyHint: true } },
  ]) {
    const client = mock([...single, sendTool], profile);
    expect(await discoverGmail(client)).toEqual([{ email, mode: "draft" }]);
    await expect(callGmail(client, send, undefined)).rejects.toMatchObject({
      reason: "unavailable",
    });
    expect(client.calls).toEqual([["gmail_get_profile", {}]]);
  }
});

it("traverses opaque page tokens by hit count, including duplicate threads and partial pages", async () => {
  const page = json({ emails: [hit, hit], next_page_token: "opaque" });
  const client = mock(
    codex(),
    profile,
    page,
    profile,
    page,
    profile,
    ok({ emails: [{ ...hit, is_read: true }], next_page_token: null }),
  );
  const row = {
    threadId,
    timestamp: "2026-11-01T00:00:00.000Z",
    subject: "Review",
    isUnread: true,
  };
  expect(await callGmail(client, { ...search, offset: 1 }, link)).toEqual({
    email,
    results: [row],
    nextOffset: 2,
  });
  expect(await callGmail(client, { ...search, offset: 2 }, link)).toEqual({
    email,
    results: [{ ...row, isUnread: false }],
    nextOffset: null,
  });
  const check = [prefix + "get_profile", { link_id: link }];
  const args = { query: search.query, max_results: 50, link_id: link };
  expect(client.calls).toEqual([
    check,
    [prefix + "search_emails", args],
    check,
    [prefix + "search_emails", args],
    check,
    [prefix + "search_emails", { ...args, next_page_token: "opaque" }],
  ]);
});

it("fails incomplete inbox scans on missing dates, non-advancing tokens and excessive offsets", async () => {
  const page = ok({ emails: [hit], next_page_token: "loop" });
  const repeated = mock(codex(), profile, page, profile, page);
  await expect(callGmail(repeated, { ...search, offset: 1 }, link)).rejects.toMatchObject({
    reason: "unavailable",
  });
  const invalid = mock(codex(), profile, ok({ emails: [{ ...hit, email_ts: null }] }));
  await expect(callGmail(invalid, search, link)).rejects.toMatchObject({ reason: "unavailable" });
  const partial = mock(codex(), profile, ok({ emails: [hit], partial: true }));
  await expect(callGmail(partial, search, link)).rejects.toMatchObject({ reason: "unavailable" });
  const large = mock(codex());
  await expect(callGmail(large, { ...search, offset: 1e9 }, link)).rejects.toMatchObject({
    reason: "invalid_request",
  });
  expect(large.calls).toHaveLength(0);
});

it("returns a bounded chronological thread with decoded headers and plain MIME bodies", async () => {
  const earlier = {
    id: "earlier",
    internalDate: "1793491199000",
    from: other,
    to: [email],
    payload: {
      mimeType: "text/html",
      body: { content: "<style>hidden</style><p>One &amp; two</p>" },
    },
  };
  const client = mock(codex(), profile, ok({ id: "ab12", messages: [incoming, earlier] }));
  expect(await callGmail(client, read, link)).toEqual({
    email,
    threadId,
    subject: "Re: Review",
    messages: [
      {
        messageId: "earlier",
        from: other,
        to: [email],
        timestamp: "2026-10-31T23:59:59.000Z",
        body: "One & two",
      },
      {
        messageId: "latest",
        from: to,
        to: [email, other],
        timestamp: "2026-11-01T00:00:00.000Z",
        body: "Plain text",
      },
    ],
  });
  expect(client.calls.at(-1)).toEqual([
    prefix + "read_email_thread",
    {
      link_id: link,
      thread_id: "ab12",
      max_messages: 30,
    },
  ]);
  const many = mock(
    single,
    profile,
    ok({
      threadId: "ab12",
      messages: Array.from({ length: 31 }, (_, i) => ({
        ...earlier,
        id: String(i),
        body: "x".repeat(12_001),
      })),
    }),
  );
  const result = await callGmail(many, read, undefined);
  expect(result).toMatchObject({
    messages: expect.objectContaining({
      length: 30,
      0: expect.objectContaining({ messageId: "1", body: "x".repeat(12_000) }),
    }),
  });
});

it("sends only the approved plain text and headers to the selected account", async () => {
  const client = mock(
    codex(),
    profile,
    ok({ id: "sent-id", thread_id: "new", label_ids: ["SENT"] }),
  );
  expect(await callGmail(client, send, link)).toEqual({ status: "sent" });
  expect(client.calls).toEqual([
    [prefix + "get_profile", { link_id: link }],
    [
      prefix + "send_email",
      {
        link_id: link,
        from_address: email,
        to,
        subject: send.subject,
        payload: { mime_type: "text/plain", body: { content: send.text } },
      },
    ],
  ]);
});

it("binds a reply draft to the latest non-draft message and rechecks identity before writing", async () => {
  const draft = { ...reply, op: "draft" } as const;
  const original = ok({
    id: "ab12",
    messages: [
      { ...incoming, id: "draft", internal_date: "1793491201000", label_ids: ["DRAFT"] },
      incoming,
      { ...incoming, id: "old", internal_date: "1793491199000" },
    ],
  });
  const client = mock(
    codex(),
    profile,
    original,
    profile,
    ok({ id: "new-draft", message: { thread_id: "ab12" } }),
  );
  expect(await callGmail(client, draft, link)).toEqual({ status: "draft" });
  expect(client.calls.slice(-2)).toEqual([
    [prefix + "get_profile", { link_id: link }],
    [
      prefix + "create_draft",
      {
        link_id: link,
        from_address: email,
        to,
        subject: send.subject,
        payload: { mime_type: "text/plain", body: { content: send.text } },
        reply_message_id: "latest",
      },
    ],
  ]);
  const changed = mock(codex(), profile, thread, ok({ email: other }));
  await expect(callGmail(changed, draft, link)).rejects.toMatchObject({ reason: "sign_in" });
  expect(changed.calls).toHaveLength(3);
});

it("rejects an altered reply thread, recipient or subject before a write", async () => {
  const wrongId = ok({ id: "another", messages: [incoming] });
  for (const [original, request] of [
    [wrongId, reply],
    [thread, { ...reply, to: other }],
    [thread, { ...reply, subject: "Changed" }],
  ] as const) {
    const client = mock([...single, singleSend], profile, original);
    await expect(callGmail(client, request, undefined)).rejects.toMatchObject({
      reason: "invalid_request",
    });
    expect(client.calls.map(([name]) => name)).toEqual(["gmail_get_profile", "gmail_get_thread"]);
  }
});

it("sends a verified single-account thread reply only when the body can be kept exact", async () => {
  const client = mock(
    [...single, singleSend],
    profile,
    thread,
    profile,
    json({ messageId: "new", threadId: "ab12" }),
  );
  expect(await callGmail(client, reply, undefined)).toEqual({ status: "sent" });
  expect(client.calls.at(-1)).toEqual([
    "gmail_send_message",
    {
      to: [to],
      subject: reply.subject,
      body: reply.text,
      threadId: "ab12",
    },
  ]);
  const quotes = mock(codex());
  await expect(callGmail(quotes, reply, link)).rejects.toMatchObject({ reason: "invalid_request" });
  expect(quotes.calls).toHaveLength(0);
  const wrong = mock(
    [...single, singleSend],
    profile,
    thread,
    profile,
    ok({ id: "sent", threadId: "another" }),
  );
  await expect(callGmail(wrong, reply, undefined)).rejects.toMatchObject({
    reason: "delivery_unknown",
  });
  expect(wrong.calls).toHaveLength(4);
});

it("never retries a send with an uncertain outcome or exposes connector errors", async () => {
  for (const response of [
    new Error("private transport detail"),
    { ...ok({ id: "ignored" }), isError: true },
    { content: [{ type: "text", text: "Sent!" }] },
    ok({ success: true }),
    ok({ id: "draft", label_ids: ["DRAFT"] }),
    ok({ id: "wrong", to: [to, other] }),
    ok({ id: "extra", bcc: [other] }),
    ok({ id: "changed", payload: { body: { content: "Changed text" } } }),
    ok({ id: "queued", status: "pending" }),
  ]) {
    const client = mock(codex(), profile, response);
    await expect(callGmail(client, send, link)).rejects.toMatchObject({
      reason: "delivery_unknown",
    });
    expect(client.calls.map(([name]) => name)).toEqual([
      prefix + "get_profile",
      prefix + "send_email",
    ]);
  }
  const denied = mock(codex(), profile, new MatterBotGmailError({ reason: "forbidden" }));
  await expect(callGmail(denied, send, link)).rejects.toMatchObject({ reason: "forbidden" });
});

function claudeAccount(id: string, owner: string) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const account = {
    id,
    draft: true,
    send: true,
    calls,
    owner,
    matches: [{ id: "mail", subject: "Review" }],
    replies: [] as { id: string; labelIds: string[] }[],
    async call(name: string, args: Record<string, unknown>) {
      calls.push([name, args]);
      if (name === "search_threads") {
        if (args.view === "THREAD_VIEW_IDS_ONLY") return ok({ threads: [{ id: "check" }] });
        return ok({
          threads: Array.from({ length: Math.min(14, Number(args.pageSize)) }, (_, i) => ({
            id: "t" + i,
            messages: account.matches,
          })),
        });
      }
      if (name === "get_thread")
        return ok({
          id: args.threadId,
          viewUrl:
            "https://mail.google.com/mail/?authuser=" +
            encodeURIComponent(account.owner) +
            "#all/mail",
          messages: [
            {
              id: "mail",
              threadId: args.threadId,
              date: hit.email_ts,
              subject: "Review",
              sender: to,
              toRecipients: [owner],
              labelIds: ["INBOX", "UNREAD"],
              plaintextBody: "the question",
            },
            ...account.replies.map((reply) => ({
              ...reply,
              threadId: args.threadId,
              date: "2026-11-02T00:00:00Z",
            })),
          ],
        });
      if (name === "create_draft") return ok({ id: "draft", threadId: "ab12" });
      if (name === "send_message") return ok({ id: "sent", threadId: "ab12", labelIds: ["SENT"] });
      throw Error("unexpected Claude tool");
    },
  };
  return account;
}

it("pins Claude mail to the selected account, rechecks the Gmail link and never redirects a write", async () => {
  const school = claudeAccount("a", email);
  const personal = claudeAccount("b", other);
  const client = { claude: [personal, school] };
  expect(await discoverGmail(client)).toEqual([
    { email: other, linkId: "b", mode: "send" },
    { email, linkId: "a", mode: "send" },
  ]);
  personal.calls.length = 0;
  expect(await callGmail(client, read, "a")).toMatchObject({
    messages: [{ from: to, to: [email], body: "the question" }],
  });
  expect(await callGmail(client, { ...reply, op: "draft" }, "a")).toEqual({ status: "draft" });
  expect(school.calls.at(-1)).toEqual([
    "create_draft",
    {
      to: [to],
      subject: "Review",
      body: send.text,
      includeSignature: false,
      replyToMessageId: "mail",
    },
  ]);
  expect(await callGmail(client, reply, "a")).toEqual({ status: "sent" });
  expect(school.calls.at(-1)).toEqual([
    "send_message",
    {
      to: [to],
      subject: "Review",
      body: send.text,
      includeSignature: false,
      replyThreadId: "ab12",
    },
  ]);
  school.owner = other;
  await expect(callGmail(client, send, "a")).rejects.toMatchObject({ reason: "sign_in" });
  await expect(callGmail(client, send, "gone")).rejects.toMatchObject({ reason: "sign_in" });
  expect(school.calls.filter(([name]) => name === "send_message")).toHaveLength(1);
  expect(personal.calls).toEqual([]);
});

it("pages Claude hits with no cursor and fetches only metadata for an inbox watch", async () => {
  const inbox = claudeAccount("a", email);
  inbox.replies = [
    { id: "unrelated", labelIds: ["INBOX"] },
    { id: "sent", labelIds: ["SENT"] },
  ];
  inbox.matches.push({ id: "sent", subject: "Re: Review" });
  const client = { claude: [inbox] };
  const query =
    "in:inbox -from:me after:1 before:9999999999 {Cusplight Hitogai cusplight.com hitogai.com}";
  const watch = { ...search, query };
  expect(await callGmail(client, watch, "a")).toMatchObject({ nextOffset: 10 });
  const next = await callGmail(client, { ...watch, offset: 10 }, "a");
  expect(next).toMatchObject({
    nextOffset: null,
    results: [10, 11, 12, 13].map((i) => ({
      threadId: "thread-f:t" + i,
      isUnread: true,
      subject: "Review",
      timestamp: "2026-11-01T00:00:00.000Z",
    })),
  });
  expect(
    inbox.calls
      .filter(([, args]) => args.view === "THREAD_VIEW_MINIMAL")
      .map(([, args]) => args.query),
  ).toEqual([query, query]);
  expect(
    inbox.calls
      .filter(([name]) => name === "get_thread")
      .every(([, args]) => args.messageFormat === "METADATA_ONLY"),
  ).toBe(true);
  inbox.matches.push({ id: "missing", subject: "Re: Review" });
  await expect(callGmail(client, watch, "a")).rejects.toMatchObject({ reason: "unavailable" });
});
