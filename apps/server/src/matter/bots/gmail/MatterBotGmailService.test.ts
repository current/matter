// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off -- Run the fixed Aside program with in-memory Gmail and CLI doubles.
import * as NodeVM from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { MatterBot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import * as ProcessRunner from "../../../processRunner.ts";
import * as Store from "../MatterBotStore.ts";
import * as Gmail from "./MatterBotGmailService.ts";

const database = Sqlite.layerMemory.pipe(Layer.provideMerge(NodeServices.layer));
const email = "one@example.test";
const other = "two@example.test";
const botId = "a";
const threadId = "thread-f:12";
const message = { email, to: "recipient@example.test", subject: "Review", text: "For review" };
const reply = { ...message, replyToThreadId: threadId };
const makeService = (aside: Record<string, unknown>) =>
  Gmail.make.pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(Store.MatterBotStore)({
          get: (id) => Effect.succeed({ id, enabled: true } as MatterBot),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          isEnabled: () => Effect.succeed(true),
        }),
        FileSystem.layerNoop({ exists: () => Effect.succeed(true) }),
        Layer.mock(ProcessRunner.ProcessRunner)({
          run: ({ stdin }) =>
            Effect.promise(async () => {
              const content: Array<{ type: string; text: string }> = [];
              await (NodeVM.runInNewContext(`(async()=>{\n${stdin}\n})()`, {
                ...aside,
                console: { log: (text: string) => content.push({ type: "text", text }) },
              }) as Promise<void>);
              return {
                code: ChildProcessSpawner.ExitCode(0),
                stderr: "",
                stdout: JSON.stringify({ run: { content, error: null } }),
                timedOut: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              };
            }),
        }),
      ),
    ),
  );

it.effect("keeps access per inbox and bot, including when a mailbox is reconnected", () =>
  Effect.gen(function* () {
    const service = yield* makeService({
      googleAccounts: {
        list: () => [
          { email, accountId: 0 },
          { email: other, accountId: 1 },
        ],
      },
      gmail: { search: () => ({ results: [], hasMore: false }) },
    });
    yield* service.connect(email);
    yield* service.connect(other);
    expect((yield* Effect.flip(service.search(botId, { email, query: "in:inbox" }))).reason).toBe(
      "forbidden",
    );
    yield* service.access({ email, botId, mode: "read" });
    yield* service.access({ email: other, botId, mode: "send" });
    expect((yield* Effect.flip(service.search(botId, { query: "in:inbox" }))).reason).toBe(
      "invalid_request",
    );
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.draft(botId, message))).reason).toBe("forbidden");
    expect((yield* Effect.flip(service.read("b", { email, threadId }))).reason).toBe("forbidden");
    yield* service.search(botId, { email, query: "in:inbox" });
    yield* service.access({ email, botId, mode: "draft" });
    expect((yield* Effect.flip(service.send(botId, message))).reason).toBe("forbidden");
    yield* service.access({ email: other, botId, mode: "off" });
    expect((yield* Effect.flip(service.send(botId, { ...message, email: other }))).reason).toBe(
      "forbidden",
    );
    yield* service.disconnect(email);
    yield* service.connect(email);
    expect((yield* service.accounts(botId)).accounts).toEqual([]);
  }).pipe(Effect.provide(database)),
);

const incoming = {
  messageId: "incoming",
  from: { email: message.to },
  to: [{ email }],
  body: "Please review",
  timestamp: DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-01T00:00:00Z")),
  labels: ["INBOX"],
};

it.effect("resolves each inbox independently and drops results if the account moves", () =>
  Effect.gen(function* () {
    const work = { email: email.toUpperCase(), accountId: 0 };
    const home = { email: other, accountId: 1 };
    let accounts = [work, home, { email: "", accountId: 3 }];
    let swap = false;
    let incomplete = false;
    const searches: unknown[] = [];
    const rows = [true, false].map((isUnread, index) => ({
      threadId: "thread-f:" + index,
      subject: "Project",
      timestamp: incoming.timestamp,
      isUnread,
    }));
    const service = yield* makeService({
      googleAccounts: { list: () => accounts },
      gmail: {
        search: (id: number, query: string, options: { offset: number }) => {
          searches.push([id, query, options.offset]);
          if (swap) accounts = [home];
          return {
            results: rows,
            hasMore: true,
            nextOffset: incomplete ? null : options.offset + rows.length,
          };
        },
        getThread: (id: number) => ({
          threadId,
          subject: "Project",
          messages:
            id === 2
              ? [
                  incoming,
                  {
                    ...incoming,
                    messageId: "older",
                    timestamp: DateTime.toDateUtc(DateTime.makeUnsafe("2026-11-01T00:00:00Z")),
                  },
                ]
              : [],
        }),
      },
    });
    expect((yield* service.discover).emails).toEqual([email, other]);
    yield* service.connect(email);
    yield* service.connect(other);
    yield* service.access({ email, botId, mode: "read" });
    yield* service.access({ email: other, botId, mode: "read" });
    const search = service.search(botId, { email: work.email, query: "Project", offset: 4 });
    accounts = [home];
    expect((yield* Effect.flip(search)).reason).toBe("sign_in");
    accounts = [work, { ...work, accountId: 2 }, home];
    expect((yield* Effect.flip(search)).reason).toBe("sign_in");
    accounts = [{ ...work, accountId: 2 }, home];
    expect(yield* search).toEqual({
      email,
      results: rows.map((row) => ({ ...row, timestamp: row.timestamp.toISOString() })),
      nextOffset: 6,
    });
    const thread = yield* service.read(botId, { email, threadId });
    expect(thread.messages.map((entry) => entry.messageId)).toEqual(["older", "incoming"]);
    expect((yield* Effect.flip(service.read(botId, { email: other, threadId }))).reason).toBe(
      "not_found",
    );
    incomplete = true;
    expect((yield* Effect.flip(search)).reason).toBe("unavailable");
    incomplete = false;
    swap = true;
    expect((yield* Effect.flip(search)).reason).toBe("sign_in");
    expect(searches).toEqual(Array.from({ length: 3 }, () => [2, "Project", 4]));
  }).pipe(Effect.provide(database)),
);

const outgoing = {
  messageId: "outgoing",
  from: { email },
  to: [{ email: message.to }],
  body: message.text,
  timestamp: DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-02T00:00:00Z")),
  labels: ["SENT"],
};
function composer() {
  const state = {
    accountId: 0,
    threadId,
    messages: [incoming],
    cc: "",
    opens: 0,
    clicks: 0,
    onClick: () => {},
    onSave: () => {},
  };
  const box = {
    matches: () => false,
    querySelector: (selector: string) => {
      if (selector.includes("name=from")) return { value: email };
      if (selector.includes("name=subject")) return { value: message.subject };
      if (selector.includes("data-tooltip")) return {};
      return null;
    },
    querySelectorAll: (selector: string) => {
      if (selector.includes("name=cc")) return [{ value: state.cc }];
      if (selector.includes("name=to")) return [{ value: "Reviewer <" + message.to + ">" }];
      if (selector.includes("data-tooltip")) return [{ getClientRects: () => [{}] }];
      return [];
    },
  };
  const body = {
    getClientRects: () => [{}],
    innerText: message.text,
    querySelector: () => null,
    parentElement: box,
  };
  const page = {
    locator: () => ({
      waitFor: async () => {},
      count: () => 1,
      click: () => {
        state.clicks++;
        state.onClick();
      },
    }),
    evaluate: (check: (expected: unknown) => boolean, expected: unknown) => check(expected),
    getByText: (text: string) => ({
      first: () => ({
        waitFor: async () => {
          if (text === "Draft saved") state.onSave();
        },
      }),
    }),
    isClosed: () => true,
  };
  const open = () => {
    state.opens++;
    return page;
  };
  const service = makeService({
    Date: { now: () => outgoing.timestamp.valueOf() },
    location: { pathname: "/mail/u/0/" },
    document: {
      querySelectorAll: () => [body],
      querySelector: () => ({ getAttribute: () => "Google Account (" + email + ")" }),
    },
    googleAccounts: { list: () => [{ email, accountId: state.accountId }] },
    gmail: {
      search: () => ({
        results: [
          {
            threadId,
            subject: message.subject,
            timestamp: outgoing.timestamp,
            participants: outgoing.to,
          },
        ],
        hasMore: false,
      }),
      getThread: () => ({
        threadId: state.threadId,
        subject: message.subject,
        messages: state.messages,
      }),
      openComposer: open,
      openReplyComposer: open,
    },
    closeTab: async () => {},
  });
  return { service, state };
}

it.effect("preserves other drafts and allows an approved send of the exact saved reply", () =>
  Effect.gen(function* () {
    const { service, state } = composer();
    const mail = yield* service;
    yield* mail.connect(email);
    yield* mail.access({ email, botId, mode: "draft" });
    state.threadId = "thread-f:other";
    expect((yield* Effect.flip(mail.draft(botId, reply))).reason).toBe("invalid_request");
    state.threadId = threadId;
    const draft = { ...outgoing, labels: ["DRAFT"] };
    state.messages = [incoming, { ...draft, body: "A different draft" }];
    expect((yield* Effect.flip(mail.draft(botId, reply))).reason).toBe("invalid_request");
    expect(state.opens).toBe(0);
    state.messages = [incoming];
    expect(yield* mail.draft(botId, message)).toEqual({ status: "draft" });
    expect((yield* Effect.flip(mail.draft(botId, reply))).reason).toBe("unavailable");
    state.onSave = () => {
      state.messages = [incoming, draft];
    };
    expect(yield* mail.draft(botId, reply)).toEqual({ status: "draft" });
    expect(state.clicks).toBe(0);
    yield* mail.access({ email, botId, mode: "send" });
    state.cc = other;
    expect((yield* Effect.flip(mail.send(botId, reply))).reason).toBe("invalid_request");
    expect(state.clicks).toBe(0);
    state.cc = "";
    state.onClick = () => {
      state.messages = [incoming, outgoing];
    };
    expect(yield* mail.send(botId, reply)).toEqual({ status: "sent" });
    expect(state.clicks).toBe(1);
  }).pipe(Effect.provide(database)),
);

it.effect("requires a matching new sent message even after a toast or a matching search hit", () =>
  Effect.gen(function* () {
    const { service, state } = composer();
    const mail = yield* service;
    yield* mail.connect(email);
    yield* mail.access({ email, botId, mode: "send" });
    expect((yield* Effect.flip(mail.send(botId, reply))).reason).toBe("delivery_unknown");
    state.messages = [outgoing];
    expect((yield* Effect.flip(mail.send(botId, message))).reason).toBe("delivery_unknown");
    state.messages = [incoming];
    state.onClick = () => {
      state.messages = [{ ...outgoing, body: "Something else" }];
    };
    expect((yield* Effect.flip(mail.send(botId, message))).reason).toBe("delivery_unknown");
    state.onClick = () => {
      state.messages = [outgoing];
      state.accountId = 1;
    };
    expect((yield* Effect.flip(mail.send(botId, message))).reason).toBe("delivery_unknown");
    state.accountId = 0;
    state.messages = [incoming];
    state.onClick = () => {
      state.messages = [outgoing];
    };
    expect(yield* mail.send(botId, message)).toEqual({ status: "sent" });
    expect(state.clicks).toBe(5);
  }).pipe(Effect.provide(database)),
);
