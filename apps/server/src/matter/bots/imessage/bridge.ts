import {
  IMessageBinding,
  IMessageEntry,
  IMessageHandles,
  type IMessageEnrollment,
} from "@t3tools/contracts/matterBotIMessage";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import { makeMacMessages, MessageNotSent, normalizeHandle } from "./macMessages.ts";

export class IMessageError extends Schema.TaggedError<IMessageError>()("IMessageError", {
  message: Schema.String,
}) {}
export const isIMessageError = Schema.is(IMessageError);
const isMessageNotSent = Schema.is(MessageNotSent);
export const encodeHandles = Schema.encodeEffect(Schema.fromJsonString(IMessageHandles));
export const decodeHandles = Schema.decodeEffect(Schema.fromJsonString(IMessageHandles));
export const fail = (message: string) => new IMessageError({ message });
export const storage = () => fail("Matter could not save or read the iMessage channel.");
export const BridgeRequest = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("identify") }),
  Schema.Struct({ kind: Schema.Literal("release"), ...IMessageBinding.fields }),
  Schema.Struct({ kind: Schema.Literal("check"), ...IMessageBinding.fields }),
  Schema.Struct({ kind: Schema.Literal("read"), ...IMessageBinding.fields, cursor: Schema.Int }),
  Schema.Struct({
    kind: Schema.Literal("send"),
    ...IMessageBinding.fields,
    handle: Schema.String,
    participants: IMessageHandles,
    chat: Schema.NullOr(Schema.String),
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(28000)),
    key: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
  }),
]);
export type BridgeRequest = typeof BridgeRequest.Type;
export const BridgeResult = Schema.Struct({
  session: Schema.String,
  cursor: Schema.Int,
  messages: Schema.Array(IMessageEntry),
});
export const peerPath = "/api/mattr/imessage/peer";

export function allowedHandles(handles: readonly string[]) {
  const valid = handles.map(normalizeHandle);
  if (!valid.length || valid.some((h) => h === null))
    throw fail(
      "Enter a phone number with its country code or an email address for each allowed person.",
    );
  return [...new Set(valid.filter((h) => h !== null))];
}

export function ownerHandlesFor(handles: readonly string[], allowed: readonly string[]) {
  const valid = handles.map(normalizeHandle);
  if (valid.some((h) => h === null))
    throw fail("Enter a valid phone number with country code or email address for each owner.");
  const normalized = [...new Set(valid.filter((h) => h !== null))];
  if (normalized.some((h) => !allowed.includes(h)))
    throw fail("Each owner handle must also be in the allowed handles list.");
  return normalized;
}

const macFailure = (cause: unknown) =>
  fail(cause instanceof Error ? cause.message : "Messages is unavailable on the bridge Mac.");
export const makeBridge = Effect.fn("IMessage.makeBridge")(function* (
  mac: ReturnType<typeof makeMacMessages>,
  platform: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const lock = yield* Semaphore.make(1);
  yield* sql`CREATE TABLE IF NOT EXISTS matter_imessage_enrollments (session TEXT NOT NULL, bot TEXT NOT NULL, generation TEXT NOT NULL, handles TEXT NOT NULL, start_row INTEGER, PRIMARY KEY(session,bot,generation))`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_imessage_receipts (session TEXT NOT NULL, generation TEXT NOT NULL, send_key TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY(session,generation,send_key))`;
  const requireMac =
    platform === "darwin"
      ? Effect.void
      : Effect.fail(fail("Choose a Mac running Matter as the iMessage bridge."));
  const enroll = Effect.fn("IMessage.enroll")(function* (input: IMessageEnrollment) {
    yield* requireMac;
    const handles = yield* Effect.try({
      try: () => {
        const allowed = allowedHandles(input.handles);
        if (input.ownerHandles !== undefined) ownerHandlesFor(input.ownerHandles, allowed);
        return allowed;
      },
      catch: macFailure,
    });
    // Access may be granted after enrollment. In that case the first successful read starts at the tip.
    const start = yield* Effect.try({ try: mac.latest, catch: macFailure }).pipe(
      Effect.orElseSucceed(() => null),
    );
    yield* sql`INSERT INTO matter_imessage_enrollments(session,bot,generation,handles,start_row)
      VALUES(${input.session},${input.botId},${input.generation},${yield* encodeHandles(handles).pipe(Effect.mapError(storage))},${start})
      ON CONFLICT(session,bot,generation) DO NOTHING`;
  }, lock.withPermit);
  const perform = Effect.fn("IMessage.bridge")(function* (session: string, req: BridgeRequest) {
    yield* requireMac;
    const empty = { session, cursor: 0, messages: [] };
    if (req.kind === "identify") return empty;
    if (req.kind === "release") {
      yield* sql`DELETE FROM matter_imessage_enrollments WHERE session=${session} AND bot=${req.botId} AND generation=${req.generation}`;
      return empty;
    }
    const [binding] = yield* sql<{
      handles: string;
      start_row: number | null;
    }>`SELECT handles,start_row FROM matter_imessage_enrollments WHERE session=${session} AND bot=${req.botId} AND generation=${req.generation}`;
    if (!binding)
      return yield* fail("Reconnect this bot to the bridge Mac in its iMessage settings.");
    if (req.kind === "check") return empty;
    const handles = yield* decodeHandles(binding.handles).pipe(Effect.mapError(storage));
    if (req.kind === "read") {
      const start =
        binding.start_row ?? (yield* Effect.try({ try: mac.latest, catch: macFailure }));
      if (binding.start_row === null)
        yield* sql`UPDATE matter_imessage_enrollments SET start_row=${start} WHERE session=${session} AND bot=${req.botId} AND generation=${req.generation}`;
      const batch = yield* Effect.try({
        try: () => mac.batch(Math.max(start, req.cursor), handles),
        catch: macFailure,
      });
      return { session, ...batch };
    }
    if (!handles.includes(req.handle))
      return yield* fail("This handle is not allowed for this bot.");
    const [receipt] = yield* sql<{
      status: string;
    }>`SELECT status FROM matter_imessage_receipts WHERE session=${session} AND generation=${req.generation} AND send_key=${req.key}`;
    if (receipt?.status === "sent") return empty;
    if (receipt)
      return yield* fail(
        receipt.status === "sending"
          ? "The previous send was interrupted. Check Messages on the bridge Mac before sending again."
          : receipt.status,
      );
    yield* sql`INSERT INTO matter_imessage_receipts VALUES(${session},${req.generation},${req.key},'sending')`;
    yield* Effect.tryPromise({
      try: () => mac.send(req.handle, req.chat, req.text, handles, req.participants),
      catch: (cause) => ({ error: macFailure(cause), unsent: isMessageNotSent(cause) }),
    }).pipe(
      Effect.tapError((e) =>
        e.unsent
          ? sql`DELETE FROM matter_imessage_receipts WHERE session=${session} AND generation=${req.generation} AND send_key=${req.key}`
          : sql`UPDATE matter_imessage_receipts SET status=${e.error.message} WHERE session=${session} AND generation=${req.generation} AND send_key=${req.key}`,
      ),
      Effect.mapError((e) => ("error" in e ? e.error : e)),
    );
    yield* sql`UPDATE matter_imessage_receipts SET status='sent' WHERE session=${session} AND generation=${req.generation} AND send_key=${req.key}`;
    return empty;
  }, lock.withPermit);
  const permissions = Effect.fn("IMessage.permissions")(function* () {
    yield* requireMac;
    const issue = <A>(op: Effect.Effect<A, IMessageError>) =>
      op.pipe(
        Effect.as(null),
        Effect.catch((e) => Effect.succeed(e.message)),
      );
    return {
      disk: yield* issue(Effect.try({ try: mac.probeDisk, catch: macFailure })),
      automation: yield* issue(Effect.tryPromise({ try: mac.probeAutomation, catch: macFailure })),
    };
  });
  const open = (pane: "disk" | "automation") =>
    requireMac.pipe(
      Effect.andThen(
        Effect.tryPromise({
          try: () => mac.openSettings(pane),
          catch: () => fail("System Settings could not be opened on the bridge Mac."),
        }),
      ),
      Effect.asVoid,
    );
  return { enroll, perform, permissions, open };
});
