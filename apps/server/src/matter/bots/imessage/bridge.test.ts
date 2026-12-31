// oxlint-disable effecttsgo/node-builtin-import -- A synthetic Messages database and a recorded AppleScript runner.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Links from "../../../peer/PeerLinks.ts";
import * as Env from "../../../environment/ServerEnvironment.ts";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Bots from "../MatterBotService.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { make, digest } from "./MatterBotIMessageService.ts";
import { BridgeRequest, peerPath, makeBridge } from "./bridge.ts";
import { makeMacMessages } from "./macMessages.ts";

const decodeRequest = Schema.decodeUnknownEffect(Schema.fromJsonString(BridgeRequest));
const fixture = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-imessage-fixture-"));
  const file = NodePath.join(dir, "chat.db");
  const db = new NodeSqlite.DatabaseSync(file);
  db.exec(`CREATE TABLE handle(id TEXT);
    CREATE TABLE chat(guid TEXT, service_name TEXT);
    CREATE TABLE chat_message_join(chat_id INTEGER,message_id INTEGER);
    CREATE TABLE chat_handle_join(chat_id INTEGER,handle_id INTEGER);
    CREATE TABLE message(guid TEXT,text TEXT,attributedBody BLOB,handle_id INTEGER,is_from_me INTEGER,service TEXT,item_type INTEGER,associated_message_type INTEGER);
    INSERT INTO handle VALUES ('Ada@Example.org'),('+15550101111'),('outsider@example.org');
    INSERT INTO chat VALUES ('iMessage;+;group','iMessage'),('iMessage;-;outsider@example.org','iMessage'),('any;-;ada@example.org','iMessage');
    INSERT INTO chat_handle_join VALUES (1,1),(1,2),(2,3),(3,1);`);
  function add(
    chat: number,
    handle: number,
    text: string | null,
    options: { body?: Buffer; mine?: number; service?: string } = {},
  ) {
    const row = db
      .prepare("INSERT INTO message VALUES(hex(randomblob(8)),?,?,?,?,?,0,0)")
      .run(
        text,
        options.body ?? null,
        handle,
        options.mine ?? 0,
        options.service ?? "iMessage",
      ).lastInsertRowid;
    db.prepare("INSERT INTO chat_message_join VALUES(?,?)").run(chat, row);
  }
  return {
    db,
    file,
    add,
    [Symbol.dispose]: () => {
      db.close();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    },
  };
};

it.effect(
  "starts at enrollment, filters before reading bodies, and sends the approved chat once across a lost response and restart",
  () =>
    Effect.gen(function* () {
      using f = fixture();
      f.add(1, 1, "before enrollment");
      const commands: string[][] = [];
      const mac = makeMacMessages(f.file, async (file, args) => {
        commands.push([file, ...args]);
        f.add(args.at(-3) === "chat" ? 1 : 3, 1, args.at(-1)!, { mine: 1 });
      });
      const binding = { botId: "bot", generation: "revision" };
      const allowed = ["ada@example.org", "+15550101111"];
      const bridge = yield* makeBridge(mac, "darwin");
      yield* bridge.enroll({
        ...binding,
        session: "oracle",
        handles: ["Ada@Example.org", "+1 (555) 010-1111"],
      });
      f.add(1, 1, "incoming");
      f.add(2, 3, "private");
      f.add(1, 2, "own message", { mine: 1 });
      f.add(1, 1, "sms", { service: "SMS" });
      const long = "é".repeat(150);
      const length = Buffer.alloc(2);
      length.writeUInt16LE(Buffer.byteLength(long));
      f.add(1, 1, null, {
        body: Buffer.concat([
          Buffer.from("\x04\x0bstreamtyped NSString", "latin1"),
          Buffer.from([0x84, 1, 0x2b, 0x81]),
          length,
          Buffer.from(long),
        ]),
      });
      const read = { ...binding, kind: "read" as const, cursor: 0 };
      expect((yield* bridge.perform("other-peer", read).pipe(Effect.flip)).message).toContain(
        "Reconnect",
      );
      const page = yield* bridge.perform("oracle", read);
      expect(page.messages.map((m) => m.text)).toEqual(["incoming", long]);
      expect(page.messages[0]).toMatchObject({
        row: 2,
        sender: allowed[0],
        chat: "iMessage;+;group",
      });
      expect((yield* bridge.perform("oracle", { ...read, cursor: page.cursor })).messages).toEqual(
        [],
      );
      const req = {
        ...binding,
        kind: "send" as const,
        key: "a".repeat(64),
        handle: allowed[0]!,
        participants: allowed.toSorted(),
        chat: "iMessage;+;group",
        text: 'a quote " and a newline\n--literal',
      };
      yield* bridge.perform("oracle", req);
      const restarted = yield* makeBridge(mac, "darwin");
      yield* restarted.perform("oracle", req);
      expect(commands).toHaveLength(1);
      expect(commands[0]?.slice(-4)).toEqual(["--", "chat", req.chat, req.text]);
      f.db.exec("INSERT INTO chat_handle_join VALUES (1,3)");
      expect(
        (yield* restarted.perform("oracle", { ...req, key: "b".repeat(64) }).pipe(Effect.flip))
          .message,
      ).toContain("participants changed");
      expect(commands).toHaveLength(1);
      f.add(1, 1, "group now includes outsider");
      expect(
        (yield* restarted.perform("oracle", { ...read, cursor: page.cursor })).messages,
      ).toEqual([]);
      yield* restarted.perform("oracle", {
        ...req,
        key: "c".repeat(64),
        chat: null,
        participants: [allowed[0]!],
      });
      expect(commands[1]?.slice(-3)).toEqual(["handle", allowed[0], req.text]);
      yield* restarted.perform("oracle", { ...binding, kind: "release" });
      expect((yield* restarted.perform("oracle", read).pipe(Effect.flip)).message).toContain(
        "Reconnect",
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "keeps an uncertain AppleScript success from sending twice when Messages records the text in another chat",
  () =>
    Effect.gen(function* () {
      using f = fixture();
      let attempts = 0;
      const mac = makeMacMessages(
        f.file,
        async (_file, args) => {
          attempts++;
          f.add(2, 3, args.at(-1)!, { mine: 1 });
        },
        async () => {},
      );
      const bridge = yield* makeBridge(mac, "darwin");
      const binding = { botId: "bot", generation: "revision" };
      const handles = ["+15550101111", "ada@example.org"];
      yield* bridge.enroll({ ...binding, session: "local", handles });
      const request = {
        ...binding,
        kind: "send" as const,
        handle: handles[1]!,
        chat: "iMessage;+;group",
        participants: handles,
        text: "hello",
        key: "d".repeat(64),
      };
      const send = bridge.perform("local", request).pipe(Effect.flip);
      expect((yield* send).message).toContain("intended chat");
      expect((yield* send).message).toContain("intended chat");
      expect(attempts).toBe(1);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "reports missing permissions independently and opens the requested pane on the bridge Mac",
  () =>
    Effect.gen(function* () {
      using f = fixture();
      const opened: string[] = [];
      const mac = makeMacMessages(NodePath.join(f.file, "absent"), async (file, args) => {
        if (file.endsWith("osascript")) throw new Error("Apple event not authorized (-1743)");
        opened.push(...args);
      });
      const bridge = yield* makeBridge(mac, "darwin");
      expect(yield* bridge.permissions()).toEqual({
        disk: expect.stringContaining("Full Disk Access"),
        automation: expect.stringContaining("Automation"),
      });
      yield* bridge.open("automation");
      expect(opened[0]).toMatch(/Privacy_Automation$/);
      const linux = yield* makeBridge(mac, "linux");
      expect((yield* linux.permissions().pipe(Effect.flip)).message).toContain("Choose a Mac");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "a Linux bot host receives a Mac batch, retries the same thread command and routes an approved reply back over its link",
  () =>
    Effect.gen(function* () {
      using f = fixture();
      const sent: string[][] = [];
      const bridge = yield* makeBridge(
        makeMacMessages(f.file, async (_file, args) => {
          sent.push(args);
          f.add(1, 1, args.at(-1)!, { mine: 1 });
        }),
        "darwin",
      );
      const macId = EnvironmentId.make("mac");
      const id = "ee51ad21-0b72-433f-bcdc-27e2ced5b57a";
      const thread = ThreadId.make("bot-thread");
      const deliveries: string[] = [];
      let received = "";
      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          expect(request.url).toBe("http://fixture.invalid" + peerPath);
          expect(request.headers.authorization).toBe("Bearer fixture");
          if (request.body._tag !== "Uint8Array") throw new Error("Expected bridge JSON");
          const payload = yield* decodeRequest(new TextDecoder().decode(request.body.body));
          const answer = yield* bridge.perform("oracle-link", payload);
          return HttpClientResponse.fromWeb(request, Response.json(answer));
        }).pipe(Effect.orDie),
      );
      const deps = Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.mock(Links.PeerLinks)({
          disabled: undefined,
          resolve: () =>
            Effect.succeed({
              url: "http://fixture.invalid",
              token: "fixture",
            } as Links.ResolvedPeerLink),
        }),
        Layer.mock(Env.ServerEnvironmentIdentity)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("oracle")),
        }),
        Layer.mock(Addons.AddonConfigService)({
          manifests: [],
          isEnabled: () => Effect.succeed(true),
        }),
        Layer.mock(Bots.MatterBotService)({
          get: () => Effect.succeed({ enabled: true, archivedAt: null } as MatterBot),
          ensureMainThread: () => Effect.succeed(thread),
          message: (_id, text, from, nonce) => {
            expect(from).toMatchObject({
              kind: "imessage",
              owner: false,
              replyTo: nonce?.slice(9),
            });
            deliveries.push(nonce!);
            received = text;
            return deliveries.length === 1
              ? Effect.fail(new MatterBotError({ reason: "thread" }))
              : Effect.succeed({ threadId: thread, delivery: "queued" as const });
          },
        }),
      );
      const host = yield* make.pipe(Effect.provide(deps));
      const handles = ["ada@example.org", "+15550101111"];
      const enrollment = yield* host.prepare(id, macId, handles);
      yield* bridge.enroll(enrollment);
      yield* host.save(id, { bridgeId: macId, enrollment });
      f.add(1, 1, "Is the report ready?");
      yield* host.poll;
      expect((yield* host.settings(id)).error).toContain("retry");
      yield* host.poll;
      yield* host.poll;
      expect(deliveries).toHaveLength(2);
      expect(deliveries[0]).toBe(deliveries[1]);
      expect((yield* host.settings(id)).error).toBeNull();
      const input = { text: "Ready.", replyTo: received.match(/replyTo "([a-f0-9]+)"/)?.[1] };
      expect(input.replyTo).toBeTruthy();
      const target = yield* host.destination(id, thread, input);
      expect(target.chat).toBe("iMessage;+;group");
      expect(
        (yield* host.destination(id, ThreadId.make("another"), input).pipe(Effect.flip)).message,
      ).toContain("not allowed");
      const approved = digest(target, input.text);
      expect(
        (yield* host
          .send(id, thread, { ...input, text: "changed" }, approved, "wrong")
          .pipe(Effect.flip)).message,
      ).toContain("approval");
      yield* host.send(id, thread, input, approved, "a".repeat(64));
      expect(sent).toHaveLength(1);
      yield* host.save(id, null);
      expect((yield* host.destination(id, thread, input).pipe(Effect.flip)).message).toContain(
        "Enable",
      );
      yield* host.poll;
      expect(
        (yield* bridge.perform("oracle-link", { kind: "check", ...enrollment }).pipe(Effect.flip))
          .message,
      ).toContain("Reconnect");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "recognizes verified owner self-messages and explicit ownerHandles while keeping third parties and groups untrusted",
  () =>
    Effect.gen(function* () {
      const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-imessage-owner-"));
      const file = NodePath.join(dir, "chat.db");
      const db = new NodeSqlite.DatabaseSync(file);
      db.exec(`CREATE TABLE handle(id TEXT);
        CREATE TABLE chat(guid TEXT, service_name TEXT, account_login TEXT);
        CREATE TABLE chat_message_join(chat_id INTEGER, message_id INTEGER);
        CREATE TABLE chat_handle_join(chat_id INTEGER, handle_id INTEGER);
        CREATE TABLE message(guid TEXT, text TEXT, attributedBody BLOB, handle_id INTEGER, is_from_me INTEGER, service TEXT, item_type INTEGER, associated_message_type INTEGER);
        INSERT INTO handle VALUES ('+15550101111'), ('ada@example.org');
        INSERT INTO chat VALUES
          ('iMessage;-;+15550101111', 'iMessage', 'P:+15550101111'),
          ('iMessage;-;ada@example.org', 'iMessage', 'P:+15550101111'),
          ('iMessage;+;group', 'iMessage', 'P:+15550101111');
        INSERT INTO chat_handle_join VALUES (1, 1), (2, 2), (3, 1), (3, 2);`);
      const add = (chat: number, handle: number, text: string) => {
        const row = db
          .prepare("INSERT INTO message VALUES(hex(randomblob(8)),?,NULL,?,0,'iMessage',0,0)")
          .run(text, handle).lastInsertRowid;
        db.prepare("INSERT INTO chat_message_join VALUES(?,?)").run(chat, row);
      };
      try {
        const bridge = yield* makeBridge(makeMacMessages(file), "darwin");
        const macId = EnvironmentId.make("mac");
        const botId = "ee51ad21-0b72-433f-bcdc-27e2ced5b57a";
        const thread = ThreadId.make("bot-thread");
        const origins: Array<{ senderId: string; owner: boolean; group: boolean }> = [];
        const http = HttpClient.make((request) =>
          Effect.gen(function* () {
            if (request.body._tag !== "Uint8Array") throw new Error("Expected bridge JSON");
            const payload = yield* decodeRequest(new TextDecoder().decode(request.body.body));
            const answer = yield* bridge.perform("host-link", payload);
            return HttpClientResponse.fromWeb(request, Response.json(answer));
          }).pipe(Effect.orDie),
        );
        const deps = Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.mock(Links.PeerLinks)({
            disabled: undefined,
            resolve: () =>
              Effect.succeed({
                url: "http://fixture.invalid",
                token: "fixture",
              } as Links.ResolvedPeerLink),
          }),
          Layer.mock(Env.ServerEnvironmentIdentity)({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("host")),
          }),
          Layer.mock(Addons.AddonConfigService)({
            manifests: [],
            isEnabled: () => Effect.succeed(true),
          }),
          Layer.mock(Bots.MatterBotService)({
            get: () => Effect.succeed({ enabled: true, archivedAt: null } as MatterBot),
            ensureMainThread: () => Effect.succeed(thread),
            message: (_id, _text, from) => {
              if (typeof from === "object" && "kind" in from) {
                origins.push({
                  senderId: from.senderId,
                  owner: from.owner,
                  group: from.group,
                });
              }
              return Effect.succeed({ threadId: thread, delivery: "queued" as const });
            },
          }),
        );
        const host = yield* make.pipe(Effect.provide(deps));
        const handles = ["+15550101111", "ada@example.org"];

        // 1. Default enrollment (no ownerHandles): self-message verified via account_login is owner,
        //    third-party allowed sender and group chats stay owner: false.
        const defaultEnrollment = yield* host.prepare(botId, macId, handles);
        yield* bridge.enroll(defaultEnrollment);
        yield* host.save(botId, { bridgeId: macId, enrollment: defaultEnrollment });
        add(1, 1, "from self");
        add(2, 2, "from ada");
        add(3, 1, "self in group");
        yield* host.poll;
        expect(origins).toEqual([
          { senderId: "+15550101111", owner: true, group: false },
          { senderId: "ada@example.org", owner: false, group: false },
          { senderId: "+15550101111", owner: false, group: true },
        ]);

        // 2. Rejects ownerHandles that are not in allowed handles.
        expect(
          (yield* host.prepare(botId, macId, handles, ["stranger@example.org"]).pipe(Effect.flip))
            .message,
        ).toContain("allowed handles");

        // 3. Explicit ownerHandles: only listed handle in 1-on-1 DM gets owner: true.
        origins.length = 0;
        const explicit = yield* host.prepare(botId, macId, handles, ["Ada@Example.org"]);
        yield* bridge.enroll(explicit);
        yield* host.save(botId, { bridgeId: macId, enrollment: explicit });
        expect((yield* host.settings(botId)).ownerHandles).toEqual(["ada@example.org"]);
        add(1, 1, "self no longer listed as owner");
        add(2, 2, "explicit owner dm");
        add(3, 2, "explicit owner in group");
        yield* host.poll;
        expect(origins).toEqual([
          { senderId: "+15550101111", owner: false, group: false },
          { senderId: "ada@example.org", owner: true, group: false },
          { senderId: "ada@example.org", owner: false, group: true },
        ]);

        // 4. Explicit empty ownerHandles: disables owner recognition even for self-messages.
        origins.length = 0;
        const none = yield* host.prepare(botId, macId, handles, []);
        yield* bridge.enroll(none);
        yield* host.save(botId, { bridgeId: macId, enrollment: none });
        add(1, 1, "self with empty ownerHandles");
        yield* host.poll;
        expect(origins).toEqual([{ senderId: "+15550101111", owner: false, group: false }]);
      } finally {
        db.close();
        NodeFS.rmSync(dir, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
