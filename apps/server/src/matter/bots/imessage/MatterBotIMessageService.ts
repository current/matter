// oxlint-disable effecttsgo/node-builtin-import -- Stable message identities include the Mac, chat and Messages row.
import * as NodeCrypto from "node:crypto";
import { EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { IMessageSettings, IMessageEnrollment } from "@t3tools/contracts/matterBotIMessage";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as Request from "effect/http/HttpClientRequest";
import * as SqlClient from "effect/sql/SqlClient";
import * as Addons from "../../../bots/AddonConfigService.ts";
import * as Env from "../../../environment/ServerEnvironment.ts";
import * as Links from "../../../peer/PeerLinks.ts";
import { LINK_EXPIRES_AT_HEADER } from "../../../mcp/McpInvocationContext.ts";
import * as Bots from "../MatterBotService.ts";
import {
  allowedHandles,
  decodeHandles,
  encodeHandles,
  isIMessageError,
  ownerHandlesFor,
  BridgeResult,
  type BridgeRequest,
  fail,
  makeBridge,
  peerPath,
  storage,
} from "./bridge.ts";
import { makeMacMessages, normalizeHandle } from "./macMessages.ts";

export const digest = (...parts: readonly unknown[]) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex");
interface Binding {
  bot: string;
  bridge: string;
  generation: string;
  handles: string;
  owner_handles: string | null;
  cursor: number;
  poll_error: string | null;
  send_error: string | null;
}
const decodeIssue = Schema.decodeUnknownEffect(Schema.Struct({ detail: Schema.String }));
const decodeResult = Schema.decodeUnknownEffect(BridgeResult);
const cleanError = (cause: unknown) => (isIMessageError(cause) ? cause : storage());

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const bots = yield* Bots.MatterBotService;
  const addons = yield* Addons.AddonConfigService;
  const enabled = addons.isEnabled("matter-bots");
  const links = yield* Links.PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const self = yield* (yield* Env.ServerEnvironmentIdentity).getEnvironmentId;
  const bridge = yield* makeBridge(makeMacMessages(), yield* HostProcess.Platform);
  const lock = yield* Semaphore.make(1);
  yield* sql`CREATE TABLE IF NOT EXISTS matter_imessage_bots (bot TEXT PRIMARY KEY, bridge TEXT NOT NULL, generation TEXT NOT NULL, handles TEXT NOT NULL, owner_handles TEXT, cursor INTEGER NOT NULL DEFAULT 0, poll_error TEXT, send_error TEXT)`;
  const botColumns = yield* sql<{ name: string }>`PRAGMA table_info(matter_imessage_bots)`;
  if (!botColumns.some((col) => col.name === "owner_handles")) {
    yield* sql`ALTER TABLE matter_imessage_bots ADD COLUMN owner_handles TEXT`;
  }
  yield* sql`CREATE TABLE IF NOT EXISTS matter_imessage_inbound (receipt TEXT PRIMARY KEY, bot TEXT NOT NULL, generation TEXT NOT NULL, thread TEXT NOT NULL, sender TEXT NOT NULL, chat TEXT NOT NULL, message_row INTEGER NOT NULL, participants TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_imessage_releases (bot TEXT NOT NULL, bridge TEXT NOT NULL, generation TEXT PRIMARY KEY)`;
  const load = (id: string) =>
    sql<Binding>`SELECT * FROM matter_imessage_bots WHERE bot=${id}`.pipe(
      Effect.map((rows) => rows[0]),
    );
  const call = Effect.fn("IMessage.callBridge")(
    function* (id: string, request: BridgeRequest) {
      if (id === self) return yield* bridge.perform("local", request);
      if (links.disabled !== undefined) return yield* fail(links.disabled);
      const peer = yield* links
        .resolve(EnvironmentId.make(id))
        .pipe(Effect.mapError((e) => fail(e.message)));
      const response = yield* http
        .execute(
          Request.post(peer.url + peerPath).pipe(
            Request.setHeaders({ authorization: "Bearer " + peer.token }),
            Request.bodyJsonUnsafe(request),
          ),
        )
        .pipe(
          Effect.mapError(() => fail("The bridge Mac did not answer. Check its environment link.")),
        );
      const renewed = Option.flatMap(
        Option.fromNullishOr(response.headers[LINK_EXPIRES_AT_HEADER]),
        DateTime.make,
      );
      if (Option.isSome(renewed)) yield* links.recordExpiry(EnvironmentId.make(id), renewed.value);
      const raw = yield* response.json.pipe(
        Effect.mapError(() =>
          fail("Update Matter on the bridge Mac and check its environment link."),
        ),
      );
      if (response.status !== 200) {
        const issue = yield* decodeIssue(raw).pipe(Effect.option);
        return yield* fail(
          Option.isSome(issue) ? issue.value.detail : "The bridge Mac refused the request.",
        );
      }
      return yield* decodeResult(raw).pipe(
        Effect.mapError(() => fail("Update Matter on the bridge Mac.")),
      );
    },
    (effect) =>
      effect.pipe(
        Effect.timeoutOrElse({
          duration: "30 seconds",
          orElse: () => Effect.fail(fail("The bridge Mac timed out.")),
        }),
        Effect.mapError(cleanError),
      ),
  );
  const settings = Effect.fn("IMessage.settings")(function* (
    id: string,
  ): Effect.fn.Return<IMessageSettings, unknown> {
    const b = yield* load(id);
    if (!b) return { bridgeId: null, handles: [], error: null };
    const ownerHandles =
      b.owner_handles !== null ? yield* decodeHandles(b.owner_handles) : undefined;
    return {
      bridgeId: EnvironmentId.make(b.bridge),
      handles: yield* decodeHandles(b.handles),
      ...(ownerHandles !== undefined ? { ownerHandles } : {}),
      error: b.send_error ?? b.poll_error,
    };
  }, Effect.mapError(storage));
  const prepare = Effect.fn("IMessage.prepare")(function* (
    botId: string,
    bridgeId: EnvironmentId,
    raw: readonly string[],
    rawOwnerHandles?: readonly string[] | undefined,
  ) {
    yield* bots.get(botId).pipe(Effect.mapError(() => fail("This bot is unavailable.")));
    const handles = yield* Effect.try({ try: () => allowedHandles(raw), catch: cleanError });
    const ownerHandles =
      rawOwnerHandles === undefined
        ? undefined
        : yield* Effect.try({
            try: () => ownerHandlesFor(rawOwnerHandles, handles),
            catch: cleanError,
          });
    const { session } = yield* call(bridgeId, { kind: "identify" });
    return {
      botId,
      generation: yield* randomUuidV4,
      session,
      handles,
      ...(ownerHandles !== undefined ? { ownerHandles } : {}),
    } satisfies IMessageEnrollment;
  });
  const save = Effect.fn("IMessage.save")(
    function* (
      botId: string,
      next: { bridgeId: EnvironmentId; enrollment: IMessageEnrollment } | null,
    ) {
      const previous = yield* load(botId);
      let validatedHandles: readonly string[] | undefined;
      let validatedOwners: readonly string[] | undefined;
      if (next) {
        if (next.enrollment.botId !== botId)
          return yield* fail("This bridge enrollment belongs to another bot.");
        validatedHandles = yield* Effect.try({
          try: () => allowedHandles(next.enrollment.handles),
          catch: cleanError,
        });
        if (next.enrollment.ownerHandles !== undefined) {
          validatedOwners = yield* Effect.try({
            try: () => ownerHandlesFor(next.enrollment.ownerHandles!, validatedHandles!),
            catch: cleanError,
          });
        }
        // The Mac must have been authorized by its owner before this host starts reading.
        yield* call(next.bridgeId, {
          kind: "check",
          botId,
          generation: next.enrollment.generation,
        });
      }
      yield* sql.withTransaction(
        Effect.gen(function* () {
          if (previous && previous.generation !== next?.enrollment.generation)
            yield* sql`INSERT OR IGNORE INTO matter_imessage_releases VALUES(${botId},${previous.bridge},${previous.generation})`;
          if (next) {
            const encodedOwners =
              validatedOwners !== undefined ? yield* encodeHandles(validatedOwners) : null;
            yield* sql`INSERT INTO matter_imessage_bots(bot,bridge,generation,handles,owner_handles) VALUES(${botId},${next.bridgeId},${next.enrollment.generation},${yield* encodeHandles(validatedHandles!)},${encodedOwners})
        ON CONFLICT(bot) DO UPDATE SET bridge=excluded.bridge,generation=excluded.generation,handles=excluded.handles,owner_handles=excluded.owner_handles,cursor=0,poll_error=NULL,send_error=NULL WHERE generation<>excluded.generation`;
          } else yield* sql`DELETE FROM matter_imessage_bots WHERE bot=${botId}`;
        }),
      );
      return yield* settings(botId);
    },
    lock.withPermit,
    (effect) => effect.pipe(Effect.mapError(cleanError)),
  );
  const pollBot = Effect.fn("IMessage.pollBot")(
    function* (id: string) {
      const b = yield* load(id);
      if (!b) return;
      const bot = yield* bots.get(id).pipe(Effect.mapError(() => fail("This bot is unavailable.")));
      if (!bot.enabled || bot.archivedAt !== null) return;
      const batch = yield* call(b.bridge, {
        kind: "read",
        botId: id,
        generation: b.generation,
        cursor: b.cursor,
      });
      const allowed = yield* decodeHandles(b.handles);
      const configuredOwners =
        b.owner_handles !== null ? yield* decodeHandles(b.owner_handles) : null;
      for (const m of batch.messages) {
        if (!allowed.includes(m.sender)) continue;
        const group = m.participants.length > 1;
        const owner =
          !group &&
          (configuredOwners !== null
            ? configuredOwners.includes(m.sender)
            : m.ownerVerified === true);
        const receipt = digest(b.bridge, id, m.row, m.chat, m.guid);
        const thread = yield* bots.ensureMainThread(id);
        yield* sql`INSERT OR IGNORE INTO matter_imessage_inbound VALUES(${receipt},${id},${b.generation},${thread},${m.sender},${m.chat},${m.row},${yield* encodeHandles(m.participants)})`;
        const text = `iMessage from ${m.sender}. To answer in this chat, call matter_bot_imessage_send with replyTo "${receipt}".\n\n${m.text}`;
        yield* bots
          .message(
            id,
            text,
            {
              kind: "imessage",
              accountId: b.generation,
              conversationId: m.chat,
              threadId: null,
              senderId: m.sender,
              senderName: m.sender,
              owner,
              group,
              addressed: !group,
              replyTo: receipt,
            },
            "imessage:" + receipt,
          )
          .pipe(
            Effect.mapError(() =>
              fail("The bot could not receive an iMessage. Matter will retry."),
            ),
          );
      }
      if (batch.cursor !== b.cursor || b.poll_error)
        yield* sql`UPDATE matter_imessage_bots SET cursor=${batch.cursor},poll_error=NULL WHERE bot=${id}`;
    },
    (effect, id) =>
      lock.withPermit(
        effect.pipe(
          Effect.catch(
            (e) =>
              sql`UPDATE matter_imessage_bots SET poll_error=${cleanError(e).message} WHERE bot=${id} AND poll_error IS NOT ${cleanError(e).message}`,
          ),
        ),
      ),
  );
  const poll = Effect.gen(function* () {
    if (!(yield* enabled)) return;
    const releases = yield* sql<{
      bot: string;
      bridge: string;
      generation: string;
    }>`SELECT * FROM matter_imessage_releases LIMIT 32`;
    for (const r of releases)
      yield* call(r.bridge, { kind: "release", botId: r.bot, generation: r.generation }).pipe(
        Effect.andThen(sql`DELETE FROM matter_imessage_releases WHERE generation=${r.generation}`),
        Effect.ignore,
      );
    const rows = yield* sql<{ bot: string }>`SELECT bot FROM matter_imessage_bots`;
    for (const row of rows) yield* pollBot(row.bot);
  });
  const destination = Effect.fn("IMessage.destination")(
    function* (
      id: string,
      thread: ThreadId,
      input: { replyTo?: string | undefined; handle?: string | undefined },
    ) {
      const bot = yield* bots.get(id);
      const b = yield* load(id);
      if (!b || !bot.enabled || bot.archivedAt !== null)
        return yield* fail("Enable iMessage for this bot before sending.");
      if (Boolean(input.handle) === Boolean(input.replyTo))
        return yield* fail("Choose one allowed handle or one iMessage to reply to.");
      const [source] = input.replyTo
        ? yield* sql<{
            sender: string;
            chat: string;
            participants: string;
          }>`SELECT sender,chat,participants FROM matter_imessage_inbound WHERE receipt=${input.replyTo} AND generation=${b.generation} AND bot=${id} AND thread=${thread}`
        : [];
      const handle = input.handle ? normalizeHandle(input.handle) : source?.sender;
      if (!handle || !(yield* decodeHandles(b.handles)).includes(handle))
        return yield* fail("This handle or reply is not allowed in this bot’s chat.");
      return {
        handle,
        participants: source ? yield* decodeHandles(source.participants) : [handle],
        chat: source?.chat ?? null,
        generation: b.generation,
        bridge: b.bridge,
      };
    },
    (effect) => effect.pipe(Effect.mapError(cleanError)),
  );
  const send = Effect.fn("IMessage.send")(
    function* (
      id: string,
      thread: ThreadId,
      input: { replyTo?: string | undefined; handle?: string | undefined; text: string },
      approved: string,
      key: string,
    ) {
      const target = yield* destination(id, thread, input);
      if (digest(target, input.text) !== approved)
        return yield* fail("The reply destination changed. Request approval again.");
      yield* call(target.bridge, {
        kind: "send",
        botId: id,
        generation: target.generation,
        chat: target.chat,
        participants: target.participants,
        handle: target.handle,
        text: input.text,
        key,
      }).pipe(
        Effect.retry({ times: 1, schedule: Schedule.spaced("1 second") }),
        Effect.tapError(
          (e) => sql`UPDATE matter_imessage_bots SET send_error=${e.message} WHERE bot=${id}`,
        ),
      );
      yield* sql`UPDATE matter_imessage_bots SET send_error=NULL WHERE bot=${id}`;
    },
    lock.withPermit,
    (effect) => effect.pipe(Effect.mapError(cleanError)),
  );
  return { bridge, enabled, settings, prepare, save, destination, send, poll };
});
export class MatterBotIMessage extends Context.Service<
  MatterBotIMessage,
  Effect.Success<typeof make>
>()("t3/matter/bots/imessage/MatterBotIMessageService/MatterBotIMessage") {}
export const layer = Layer.effect(
  MatterBotIMessage,
  Effect.gen(function* () {
    const service = yield* make;
    yield* service.poll.pipe(
      Effect.ignoreCause({ log: true }),
      Effect.repeat(Schedule.spaced("5 seconds")),
      Effect.forkScoped,
    );
    return service;
  }),
);
