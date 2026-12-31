import { makeGate } from "../connectors/botToolGate.ts";
import * as Cause from "effect/Cause";
import * as Queue from "effect/Queue";
import {
  dispatchHiddenBotTurn,
  appConnectedPrompt,
  mcpConnectedPrompt,
} from "../turns/hiddenTurns.ts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotCardActions,
  matterBotCardReceiptId,
  matterBotCardRuleOffers,
  MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES,
  matterBotEmailDraftSupports,
  type MatterBotCard,
  type MatterBotCardActionRequest,
  type MatterBotCardContent,
  type MatterBotLearnedPayload,
  type MatterBotMemoryLineState,
  type MatterBotMemoryPayload,
  type MatterBotCardResult,
  type MatterBotRule,
  type MatterBotEmailDraftAttachment,
} from "@t3tools/contracts/matterBotCards";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../../../config.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Service from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";
import * as Email from "../email/MatterBotEmailService.ts";
import * as Gmail from "../gmail/MatterBotGmailService.ts";
import * as IMessage from "../imessage/MatterBotIMessageService.ts";
import * as Slack from "../slack/MatterBotSlackService.ts";
import * as Telegram from "../telegram/MatterBotTelegramService.ts";
import * as Discord from "../discord/MatterBotDiscordService.ts";
import {
  type CardChannels,
  CardActionRefused,
  CardSendFailed,
  answerOf,
  isAnswerCard,
  isPickCard,
  editDraft,
  isDraftCard,
  receiptText,
  saveEmailDraft,
  sendDraftCard,
  type DraftCard,
  type SendRecipients,
} from "./cardActions.ts";
import { ruleRef, saveRule, sendRulesFor } from "./cardRules.ts";
import { makeCardFiles } from "./cardFiles.ts";
import {
  effectOf,
  resultJson,
  rowToCard,
  toJson,
  type CardEffect,
  type CardRow,
} from "./cardStore.ts";

/** A card a routine posts stays actionable this long, then expires into a draft nobody sends. */
const ROUTINE_CARD_TTL_MS = 24 * 60 * 60 * 1000;

export type { CardEffect } from "./cardStore.ts";
export type CardEffectHandler = (
  input: unknown,
  card: MatterBotCard,
  bot: MatterBot,
  request: MatterBotCardActionRequest,
) => Effect.Effect<string, CardSendFailed>;

export class MatterBotCardError extends Schema.TaggedError<MatterBotCardError>()(
  "MatterBotCardError",
  {
    reason: Schema.Literals(["not_found", "conflict", "refused", "storage"]),
    message: Schema.String,
  },
) {}
const storage = (cause: unknown) =>
  new MatterBotCardError({ reason: "storage", message: String(cause).slice(0, 500) });

/** Cards only the host posts, never a bot's tool. */
export type HostCardContent =
  | Pick<Extract<MatterBotCard, { kind: "confirm" }>, "kind" | "payload">
  | { readonly kind: "learned"; readonly payload: MatterBotLearnedPayload }
  | { readonly kind: "memory"; readonly payload: MatterBotMemoryPayload };

export interface CardCreateInput {
  readonly bot: MatterBot;
  readonly threadId: ThreadId;
  readonly content: MatterBotCardContent | HostCardContent;
  readonly title: string | null;
  readonly effect?: CardEffect;
  readonly expectedRunId?: string;
  /**
   * A card the host posts for a run it names: shown to the user in chat, never a routine's, so
   * it never expires.
   */
  readonly hostRunId?: string;
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* Threads.ThreadManagementService;
  const bots = yield* Service.MatterBotService;
  const lock = yield* KeyedLock.make<string>();
  const changes = yield* PubSub.unbounded<MatterBotCard>();
  const effects = new Map<string, CardEffectHandler>();
  // Optional like the channels: a host or test without them reads cards but keeps no files.
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig.ServerConfig));
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  const path = Option.getOrUndefined(yield* Effect.serviceOption(Path.Path));
  const digest = Option.getOrUndefined(yield* Effect.serviceOption(Digest.Digest));
  const files =
    config && fs && path && digest ? makeCardFiles(config.stateDir, fs, path, digest) : undefined;
  // Channels are optional so hosts and tests without one still read and answer cards.
  const channels: CardChannels = {
    files,
    email: Option.getOrUndefined(yield* Effect.serviceOption(Email.MatterBotEmailService)),
    gmail: Option.getOrUndefined(yield* Effect.serviceOption(Gmail.MatterBotGmailService)),
    slack: Option.getOrUndefined(yield* Effect.serviceOption(Slack.MatterBotSlackService)),
    telegram: Option.getOrUndefined(yield* Effect.serviceOption(Telegram.MatterBotTelegramService)),
    discord: Option.getOrUndefined(yield* Effect.serviceOption(Discord.MatterBotDiscordService)),
    imessage: Option.getOrUndefined(yield* Effect.serviceOption(IMessage.MatterBotIMessage)),
  };
  const memory = Option.getOrUndefined(yield* Effect.serviceOption(Store.MatterBotStore));
  /** One line per card action in the bot's journal, once per card revision and action. */
  const journal = (card: MatterBotCard, action: string, line: string) =>
    memory
      ? memory
          .appendJournal(
            card.botId,
            card.updatedAt.slice(0, 10),
            `<!-- card:${card.id}:${card.revision}:${action} -->`,
            line.replace(/\s+/g, " ").slice(0, 600),
          )
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("Could not journal a card action", { cardId: card.id, cause }),
            ),
          )
      : Effect.void;
  // A client can receive two states of one revision within the same clock tick.
  const after = (previous: string) =>
    DateTime.now.pipe(
      Effect.map((time) =>
        DateTime.formatIso(
          DateTime.makeUnsafe(Math.max(Date.parse(previous) + 1, DateTime.toEpochMillis(time))),
        ),
      ),
    );

  const gate = yield* makeGate;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_card_outbox(id TEXT PRIMARY KEY,card_id TEXT NOT NULL,revision INTEGER NOT NULL,action TEXT NOT NULL,body TEXT NOT NULL)`;
  const enqueue = (
    card: MatterBotCard,
    action: MatterBotCardActionRequest["action"],
    summary?: string,
  ) =>
    sql`INSERT OR IGNORE INTO matter_bot_card_outbox VALUES(${matterBotCardReceiptId(card.id, card.revision, action)},${card.id},${card.revision},${action},${receiptText(card, action, card.result, summary)})`;
  // A send cut off by a restart may have gone out: it fails as uncertain and is never retried.
  const interrupted = yield* sql<CardRow>`SELECT * FROM matter_bot_cards WHERE state='sending'`;
  for (const row of interrupted) {
    const card = rowToCard(row);
    if (!card) continue;
    const at = yield* after(card.updatedAt);
    const outcome = yield* gate.cardOutcome(card.id);
    const completed = outcome?.state === "completed";
    const [recorded] = yield* sql<{
      action: MatterBotCardActionRequest["action"];
    }>`SELECT action FROM matter_bot_card_actions WHERE card_id=${card.id} AND revision=${card.revision} ORDER BY rowid DESC LIMIT 1`;
    const action =
      recorded?.action ??
      (card.kind === "event" ? "add" : card.kind === "confirm" ? "confirm" : "send");
    const result: MatterBotCardResult = {
      action,
      revision: card.revision,
      at,
      ...(!completed
        ? {
            error: outcome?.failure
              ? { message: outcome.failure.message, uncertain: outcome.failure.uncertain }
              : { message: "Matter stopped while processing this request.", uncertain: true },
          }
        : {}),
    };
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`UPDATE matter_bot_cards SET state=${completed ? "done" : "failed"}, result_json=${resultJson(result)}, updated_at=${at} WHERE id=${card.id}`;
        yield* gate.close(card.id);
        yield* enqueue(
          { ...card, result },
          action,
          completed
            ? outcome.result?.slice(0, 4000)
            : "Interrupted. Check the outcome before retrying.",
        );
      }),
    );
  }

  const write = (card: MatterBotCard) =>
    sql`UPDATE matter_bot_cards SET revision=${card.revision}, state=${card.state}, title=${card.title},
      payload_json=${toJson(card.payload)}, result_json=${resultJson(card.result)},
      edited_by=${card.editedBy}, updated_at=${card.updatedAt}, expires_at=${card.expiresAt}
      WHERE id=${card.id}`;

  /** Expiry is applied as cards are read, so nothing has to run on a timer. */
  const settle = Effect.fnUntraced(function* (card: MatterBotCard, bot: MatterBot | undefined) {
    const nowMs = DateTime.toEpochMillis(yield* DateTime.now);
    const expired =
      (card.state === "open" || card.state === "failed") &&
      ((card.expiresAt !== null && Date.parse(card.expiresAt) <= nowMs) ||
        (bot !== undefined && bot.archivedAt !== null));
    if (!expired) return card;
    const next: MatterBotCard = {
      ...card,
      state: "expired",
      updatedAt: yield* after(card.updatedAt),
    };
    const rows = yield* sql.withTransaction(
      Effect.gen(function* () {
        const changed =
          yield* sql`UPDATE matter_bot_cards SET state='expired',updated_at=${next.updatedAt} WHERE id=${card.id} AND state=${card.state} AND revision=${card.revision} RETURNING id`;
        if (changed.length) yield* gate.expire(card.id);
        return changed;
      }),
    );
    if (!rows.length) return (yield* read(card.botId, card.id)).card;
    yield* PubSub.publish(changes, next);
    return next;
  });

  const read = Effect.fnUntraced(function* (botId: string, cardId: string) {
    const [row] =
      yield* sql<CardRow>`SELECT * FROM matter_bot_cards WHERE id=${cardId} AND bot_id=${botId}`;
    const card = row && rowToCard(row);
    if (!card)
      return yield* new MatterBotCardError({ reason: "not_found", message: "No such card." });
    return { card, effect: effectOf(row) };
  });

  const originOf = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.orElseSucceed(() => null));
    const runId = shell?.activeRunId ?? null;
    if (!runId) return { runId: null, routine: false };
    const { runs } = yield* threads
      .getThreadRecords(threadId, ["runs"], { runIds: [runId] })
      .pipe(Effect.orElseSucceed(() => ({ runs: [] as const })));
    const run = runs.find((candidate) => candidate.id === runId);
    // A routine's run, or the host's own unattended turn: nobody is there to look at the card.
    const background =
      run !== undefined &&
      (run.trigger === "routine" ||
        run.trigger === "webhook" ||
        run.userMessageId.startsWith("scheduled-task:") ||
        run.unattended === true);
    return { runId, routine: background };
  });

  const create = Effect.fn("MatterBotCards.create")(function* (input: CardCreateInput) {
    const id = `mbc_${(yield* randomUuidV4).replaceAll("-", "")}`;
    const at = DateTime.formatIso(yield* DateTime.now);
    const { runId, routine } =
      input.hostRunId === undefined
        ? yield* originOf(input.threadId)
        : { runId: input.hostRunId, routine: false };
    if (input.expectedRunId && runId !== input.expectedRunId)
      return yield* new MatterBotCardError({ reason: "conflict", message: "Run changed." });
    const expiresAt = routine
      ? DateTime.formatIso(DateTime.makeUnsafe(Date.parse(at) + ROUTINE_CARD_TTL_MS))
      : null;
    const card = {
      id,
      botId: input.bot.id,
      threadId: input.threadId,
      runId,
      kind: input.content.kind,
      payload: input.content.payload,
      revision: 1,
      state: "open",
      title: input.title,
      result: null,
      origin: routine ? "routine" : "chat",
      editedBy: "bot",
      createdAt: at,
      updatedAt: at,
      expiresAt,
    } as MatterBotCard;
    yield* sql`INSERT INTO matter_bot_cards (id, bot_id, thread_id, run_id, kind, revision, state,
      title, payload_json, result_json, effect_json, origin, edited_by, created_at, updated_at, expires_at)
      VALUES (${id}, ${card.botId}, ${card.threadId}, ${runId}, ${card.kind}, 1, 'open', ${card.title},
      ${toJson(card.payload)}, NULL, ${input.effect ? toJson(input.effect) : null},
      ${card.origin}, 'bot', ${at}, ${at}, ${expiresAt})`.pipe(Effect.mapError(storage));
    yield* PubSub.publish(changes, card);
    return card;
  });

  const get = Effect.fn("MatterBotCards.get")(function* (botId: string, cardId: string) {
    const { card } = yield* read(botId, cardId).pipe(
      Effect.catchTags({ SqlError: (e) => Effect.fail(storage(e)) }),
    );
    const bot = yield* bots.get(botId).pipe(Effect.orElseSucceed(() => undefined));
    return yield* settle(card, bot).pipe(Effect.mapError(storage));
  });

  const list = Effect.fn("MatterBotCards.list")(function* (
    botId: string,
    filter: { readonly threadId?: string; readonly ids?: ReadonlyArray<string> } = {},
  ) {
    const rows = yield* (
      filter.threadId
        ? sql<CardRow>`SELECT * FROM matter_bot_cards WHERE bot_id=${botId} AND thread_id=${filter.threadId} ORDER BY created_at`
        : sql<CardRow>`SELECT * FROM matter_bot_cards WHERE bot_id=${botId} ORDER BY created_at DESC LIMIT 500`
    ).pipe(Effect.mapError(storage));
    const bot = yield* bots.get(botId).pipe(Effect.orElseSucceed(() => undefined));
    const wanted = filter.ids ? new Set(filter.ids) : undefined;
    const cards: MatterBotCard[] = [];
    for (const row of rows) {
      if (wanted && !wanted.has(row.id)) continue;
      const card = rowToCard(row);
      if (card) cards.push(yield* settle(card, bot).pipe(Effect.mapError(storage)));
    }
    return cards;
  });

  /** Every card of a bot that could still wait on the user, uncapped, newest first. */
  const listOpen = Effect.fn("MatterBotCards.listOpen")(function* (botId: string) {
    const rows = yield* sql<CardRow>`SELECT * FROM matter_bot_cards
      WHERE bot_id=${botId} AND state IN ('open', 'failed') ORDER BY created_at DESC`.pipe(
      Effect.mapError(storage),
    );
    const bot = yield* bots.get(botId).pipe(Effect.orElseSucceed(() => undefined));
    const cards: MatterBotCard[] = [];
    for (const row of rows) {
      const card = rowToCard(row);
      if (card) cards.push(yield* settle(card, bot).pipe(Effect.mapError(storage)));
    }
    return cards;
  });

  /**
   * The bot changes an open card it posted, against the revision it last saw. A draft keeps who
   * it is from and where it goes: a new target is a new card.
   */
  const revise = Effect.fn("MatterBotCards.revise")(function* (input: {
    readonly bot: MatterBot;
    readonly cardId: string;
    readonly expectedRevision: number;
    readonly title?: string | null;
    readonly content: MatterBotCardContent;
  }) {
    return yield* lock.withLock(
      input.cardId,
      Effect.gen(function* () {
        const card = yield* get(input.bot.id, input.cardId);
        const { effect } = yield* read(card.botId, card.id).pipe(Effect.mapError(storage));
        const conflict = (message: string) =>
          Effect.fail(new MatterBotCardError({ reason: "conflict", message }));
        if (card.revision !== input.expectedRevision)
          return yield* conflict(`The card is at revision ${card.revision}; read it again.`);
        if (card.state !== "open")
          return yield* conflict(`The card is ${card.state}; post a new one instead.`);
        // Its words must keep saying what Confirm does.
        if (
          card.kind === "confirm" &&
          (effect || card.payload.secretAction || card.payload.alwaysLabel)
        )
          return yield* conflict("Only the host can change this request.");
        if (card.kind !== input.content.kind)
          return yield* conflict("A card keeps its kind; post a new one instead.");
        if (isDraftCard(card) && !sameTarget(card.payload, input.content.payload))
          return yield* conflict(
            "A draft keeps its sender and destination; post a new one instead.",
          );
        // An event keeps the calendar its proposal bound, and an email whether it may send; a bot
        // can't change either.
        const payload =
          card.kind === "event" && input.content.kind === "event"
            ? (({ calendar: _ignored, ...rest }) => ({
                ...rest,
                ...(card.payload.calendar ? { calendar: card.payload.calendar } : {}),
              }))(input.content.payload)
            : card.kind === "email_draft" && input.content.kind === "email_draft"
              ? (({ draftOnly: _ignored, ...rest }) => ({
                  ...rest,
                  ...(card.payload.draftOnly ? { draftOnly: true as const } : {}),
                }))(input.content.payload)
              : input.content.payload;
        const next = {
          ...card,
          payload,
          title: input.title === undefined ? card.title : input.title,
          revision: card.revision + 1,
          editedBy: "bot",
          updatedAt: yield* after(card.updatedAt),
        } as MatterBotCard;
        yield* sql
          .withTransaction(write(next).pipe(Effect.andThen(gate.refresh(next))))
          .pipe(Effect.mapError(storage));
        yield* PubSub.publish(changes, next);
        return next;
      }),
    );
  });

  const receipt = Effect.fnUntraced(function* (
    card: MatterBotCard,
    text: string,
    action: MatterBotCardActionRequest["action"],
  ) {
    const shell = yield* threads.getThreadShell(card.threadId as ThreadId);
    if (!shell)
      return yield* new MatterBotCardError({ reason: "not_found", message: "Thread unavailable." });
    const id = matterBotCardReceiptId(card.id, card.revision, action);
    if (card.kind === "connect" && action === "confirm") {
      const name = card.payload.server;
      yield* dispatchHiddenBotTurn(threads, {
        threadId: shell.id,
        projectId: shell.projectId,
        id,
        trigger: "follow_up",
        text: /^(calendar|gmail|google|api)/i.test(name)
          ? appConnectedPrompt(name)
          : mcpConnectedPrompt(name),
      });
      return;
    }
    yield* threads.sendToThread({
      projectId: shell.projectId,
      threadId: card.threadId as ThreadId,
      commandId: CommandId.make(id),
      messageId: MessageId.make(id),
      text,
      attachments: [],
      // A receipt never steers a running turn; the bot reads it when it is free.
      mode: "queue",
      createdBy: "user",
      creationSource: "server",
    });
  });
  const delivery = yield* KeyedLock.make<string>();
  const retryDelivery = yield* Queue.sliding<void>(1);
  const retry = Queue.offer(retryDelivery, undefined);
  const drain = Effect.gen(function* () {
    const rows = yield* sql<{
      id: string;
      card_id: string;
      revision: number;
      action: MatterBotCardActionRequest["action"];
      body: string;
      bot_id: string;
    }>`SELECT o.*,c.bot_id FROM matter_bot_card_outbox o JOIN matter_bot_cards c ON c.id=o.card_id ORDER BY o.rowid`;
    for (const row of rows)
      yield* delivery.withLock(
        row.id,
        Effect.gen(function* () {
          if (!(yield* sql`SELECT 1 FROM matter_bot_card_outbox WHERE id=${row.id}`).length) return;
          const { card } = yield* read(row.bot_id, row.card_id);
          yield* receipt({ ...card, revision: row.revision }, row.body, row.action);
          yield* sql`DELETE FROM matter_bot_card_outbox WHERE id=${row.id}`;
        }).pipe(
          Effect.catchCause(() =>
            Effect.logWarning("Card receipt pending", { cardId: row.card_id }).pipe(
              Effect.andThen(retry),
            ),
          ),
        ),
      );
  }).pipe(
    Effect.catchCause(() =>
      Effect.logWarning("Could not read card receipts").pipe(Effect.andThen(retry)),
    ),
  );
  yield* drain;
  yield* Queue.take(retryDelivery).pipe(
    Effect.andThen(Effect.sleep("30 seconds")),
    Effect.andThen(drain),
    Effect.forever,
    Effect.forkScoped,
  );
  const finish = (
    card: MatterBotCard,
    action: MatterBotCardActionRequest["action"],
    summary?: string,
  ) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          yield* write(card);
          yield* gate.close(card.id);
          yield* enqueue(card, action, summary);
        }),
      )
      .pipe(
        Effect.mapError(storage),
        Effect.tap(() => PubSub.publish(changes, card)),
        Effect.tap(() => drain),
      );

  /** What became of an action already recorded as sending; cut off, its outcome is unknown. */
  const attempt = <A>(run: Effect.Effect<A, CardSendFailed>) =>
    run.pipe(
      Effect.catchCause((cause) =>
        Effect.fail(
          Option.getOrElse(
            Cause.findErrorOption(cause),
            () =>
              new CardSendFailed({
                cause,
                message: "The action was interrupted.",
                uncertain: true,
              }),
          ),
        ),
      ),
      Effect.result,
    );

  /**
   * The user acts on the revision they see. A repeated `actionId` answers with the card as it
   * stands and changes nothing; a stale revision answers `conflict` with the current card.
   */
  const act = Effect.fn("MatterBotCards.act")(function* (
    botId: string,
    cardId: string,
    request: MatterBotCardActionRequest,
    viewer: string,
  ) {
    let before: MatterBotCard | undefined;
    const answer = yield* lock.withLock(
      cardId,
      Effect.gen(function* () {
        const bot = yield* bots.get(botId).pipe(
          Effect.mapError(
            // oxlint-disable-next-line t3code/require-error-cause -- wire error with no cause field; clients match on the reason
            () => new MatterBotCardError({ reason: "not_found", message: "No such bot." }),
          ),
        );
        const { card: stored, effect } = yield* read(botId, cardId).pipe(
          Effect.catchTags({ SqlError: (e) => Effect.fail(storage(e)) }),
        );
        const card = yield* settle(stored, bot).pipe(Effect.mapError(storage));
        before = card;
        const [seen] =
          yield* sql`SELECT 1 FROM matter_bot_card_actions WHERE action_id=${request.actionId}`.pipe(
            Effect.mapError(storage),
          );
        if (seen) return { outcome: "ok" as const, card };
        if (card.revision !== request.expectedRevision)
          return { outcome: "conflict" as const, card };
        if (!matterBotCardActions(card).includes(request.action))
          return yield* new MatterBotCardError({
            reason: "refused",
            message: `This card can't ${request.action.replace("_", " ")} now.`,
          });
        const at = yield* after(card.updatedAt);
        const record = sql`INSERT INTO matter_bot_card_actions (action_id, card_id, revision, action, viewer, at)
          VALUES (${request.actionId}, ${card.id}, ${card.revision}, ${request.action}, ${viewer}, ${at})`;
        const base = { action: request.action, revision: card.revision, at };
        const commit = (next: MatterBotCard, notify = false) =>
          sql
            .withTransaction(
              Effect.gen(function* () {
                yield* record;
                yield* write(next);
                if (next.state === "dismissed" || next.state === "done")
                  yield* gate.close(next.id, next.state === "dismissed");
                if (next.state === "open" && effect)
                  yield* gate.refresh(next, request.action === "reopen");
                if (notify) yield* enqueue(next, request.action);
              }),
            )
            .pipe(
              Effect.mapError(storage),
              Effect.tap(() => PubSub.publish(changes, next)),
              Effect.tap(() => (notify ? drain : Effect.void)),
            );

        const connector = effect?.type === "account" || effect?.type === "connector";
        const runConnector = () => {
          const handler = effect && effects.get(effect.type);
          return handler && effect
            ? handler(effect.input, card, bot, request)
            : Effect.fail(
                new CardSendFailed({ message: "Connection unavailable.", uncertain: false }),
              );
        };
        switch (request.action) {
          case "edit": {
            if (!isDraftCard(card) || !request.draft)
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Nothing to edit.",
              });
            const payload = yield* editDraft(card, request.draft).pipe(Effect.mapError(refused));
            if ("attachments" in payload)
              for (const file of payload.attachments ?? []) {
                const bytes = files
                  ? yield* files.read(botId, file.id).pipe(Effect.mapError(storage))
                  : null;
                if (!bytes || bytes.byteLength !== file.size)
                  return yield* new MatterBotCardError({
                    reason: "refused",
                    message: `Add ${file.name} again; this host doesn't have it.`,
                  });
              }
            const next = {
              ...card,
              payload,
              revision: card.revision + 1,
              state: "open",
              result: null,
              editedBy: "user",
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next);
            return { outcome: "ok" as const, card: next };
          }
          case "reopen": {
            const next = {
              ...card,
              revision: card.revision + 1,
              state: "open",
              result: null,
              expiresAt: null,
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next);
            return { outcome: "ok" as const, card: next };
          }
          case "send": {
            if (!isDraftCard(card))
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Only drafts send.",
              });
            const offers = matterBotCardRuleOffers(card);
            if (
              (request.alwaysAllow && !offers.alwaysAllow) ||
              (request.autoReply && !offers.autoReply)
            )
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "This draft can't save that rule.",
              });
            // Recorded as sending before anything leaves, so a crash mid-send reads as uncertain.
            return yield* Effect.uninterruptibleMask((restore) =>
              Effect.gen(function* () {
                yield* commit({ ...card, state: "sending", updatedAt: at } as MatterBotCard);
                const send: Effect.Effect<
                  { to: SendRecipients; externalId?: string },
                  CardSendFailed
                > =
                  connector && card.kind === "email_draft"
                    ? runConnector().pipe(
                        Effect.as({
                          to: { channel: "gmail" as const, recipients: card.payload.to },
                        }),
                      )
                    : sendDraftCard(card, bot, channels);
                const sent = yield* attempt(restore(send));
                const done = yield* after(at);
                const savedRules =
                  sent._tag === "Success"
                    ? yield* saveChosenRules(card, sent.success.to, request, viewer).pipe(
                        Effect.provideService(SqlClient.SqlClient, sql),
                        Effect.catchCause((cause) =>
                          Effect.logWarning("Could not save a send rule", {
                            cardId: card.id,
                            cause,
                          }).pipe(Effect.as([] as const)),
                        ),
                      )
                    : [];
                const next = {
                  ...card,
                  state: sent._tag === "Success" ? "done" : "failed",
                  result:
                    sent._tag === "Success"
                      ? {
                          ...base,
                          at: done,
                          ...(sent.success.externalId
                            ? { externalId: sent.success.externalId }
                            : {}),
                          ...(savedRules.length ? { savedRules: savedRules.map(ruleRef) } : {}),
                        }
                      : {
                          ...base,
                          at: done,
                          error: {
                            message: sent.failure.message,
                            uncertain: sent.failure.uncertain,
                          },
                        },
                  updatedAt: done,
                } as MatterBotCard;
                yield* finish(next, "send");
                return { outcome: "ok" as const, card: next };
              }),
            );
          }
          case "save_draft": {
            if (card.kind !== "email_draft")
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Only email saves.",
              });
            if (connector) {
              return yield* Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                  yield* commit({ ...card, state: "sending", updatedAt: at });
                  const ran = yield* attempt(restore(Effect.suspend(runConnector)));
                  const next = {
                    ...card,
                    state: ran._tag === "Success" ? "done" : "failed",
                    result:
                      ran._tag === "Success"
                        ? base
                        : {
                            ...base,
                            error: {
                              message: ran.failure.message,
                              uncertain: ran.failure.uncertain,
                            },
                          },
                    updatedAt: yield* after(at),
                  } as MatterBotCard;
                  yield* finish(next, "save_draft");
                  return { outcome: "ok" as const, card: next };
                }),
              );
            }
            const saved = yield* saveEmailDraft(card, bot, channels).pipe(
              Effect.mapError(
                (e) => new MatterBotCardError({ reason: "refused", message: e.message }),
              ),
            );
            const next = {
              ...card,
              state: "done",
              result: { ...base, ...saved },
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next, true);
            return { outcome: "ok" as const, card: next };
          }
          case "submit": {
            if (!isAnswerCard(card))
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Nothing to submit.",
              });
            const answer = yield* answerOf(card, request).pipe(Effect.mapError(refused));
            const next = {
              ...card,
              state: "done",
              result: { ...base, ...answer },
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next, true);
            return { outcome: "ok" as const, card: next };
          }
          case "confirm": {
            if (effect) {
              const handler = effects.get(effect.type);
              if (!handler)
                return yield* new MatterBotCardError({
                  reason: "refused",
                  message: "This host can't carry out this card.",
                });
              // Once claimed, a client disconnect must not strand the card or retry the action.
              return yield* Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                  yield* commit({ ...card, state: "sending", updatedAt: at });
                  const ran = yield* attempt(
                    restore(Effect.suspend(() => handler(effect.input, card, bot, request))),
                  );
                  const done = yield* after(at);
                  const next: MatterBotCard = {
                    ...card,
                    state: ran._tag === "Success" ? "done" : "failed",
                    result: {
                      ...base,
                      at: done,
                      ...(ran._tag === "Failure"
                        ? {
                            error: {
                              message: ran.failure.message,
                              uncertain: ran.failure.uncertain,
                            },
                          }
                        : {}),
                    },
                    updatedAt: done,
                  };
                  yield* finish(next, "confirm", ran._tag === "Success" ? ran.success : undefined);
                  return { outcome: "ok" as const, card: next };
                }),
              );
            }
            const next = { ...card, state: "done", result: base, updatedAt: at } as MatterBotCard;
            yield* commit(next, true);
            return { outcome: "ok" as const, card: next };
          }
          case "suggest_time": {
            const note = request.note?.trim();
            if (!note)
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Suggest a time.",
              });
            const next = {
              ...card,
              state: "done",
              result: { ...base, note },
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next, true);
            return { outcome: "ok" as const, card: next };
          }
          case "keep":
          case "forget":
          case "undo": {
            if (card.kind !== "learned" && card.kind !== "memory")
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "Nothing to keep or forget.",
              });
            const undo = request.action === "undo";
            // Undo takes back a keep or a forget; the others decide an open line.
            const eligible = card.payload.items.filter((item) =>
              undo ? item.state === "kept" || item.state === "forgotten" : item.state === "open",
            );
            const ids =
              request.ids ??
              (request.action === "keep" ? eligible.map((item) => item.id) : undefined) ??
              [];
            const chosen = ids.map((id) => eligible.find((item) => item.id === id));
            if (ids.length === 0 || chosen.some((item) => item === undefined))
              return yield* new MatterBotCardError({
                reason: "refused",
                message: undo
                  ? "That line has nothing to undo."
                  : "That line was already kept or forgotten.",
              });
            const fileChanged = (e: { readonly reason: string }) =>
              e.reason === "conflict"
                ? new MatterBotCardError({
                    reason: "conflict",
                    message: "The file changed; try again.",
                  })
                : storage(e);
            const decided = new Map<string, MatterBotMemoryLineState>();
            for (const item of chosen) {
              if (!item) continue;
              if (request.action === "keep") decided.set(item.id, "kept");
              else if (request.action === "forget")
                decided.set(
                  item.id,
                  yield* bots.forgetMemoryLine(bot, item).pipe(Effect.mapError(fileChanged)),
                );
              else {
                if (item.state === "forgotten")
                  yield* bots.restoreMemoryLine(bot, item).pipe(Effect.mapError(fileChanged));
                decided.set(item.id, "open");
              }
            }
            const items = card.payload.items.map((item) => {
              const state = decided.get(item.id);
              return state ? { ...item, state } : item;
            });
            // Learned lines all decided closes the card; a memory card stays to show what it found.
            const settled = card.kind === "learned" && items.every((i) => i.state !== "open");
            const next = {
              ...card,
              payload: { ...card.payload, items },
              revision: card.revision + 1,
              state: settled ? "done" : "open",
              result: { ...base, ids },
              updatedAt: at,
            } as MatterBotCard;
            yield* commit(next);
            // The bot isn't told: nothing here asks it anything, and a memory card is no question.
            return { outcome: "ok" as const, card: next };
          }
          case "add": {
            // An event bound to a calendar is created there; without one, Add was an .ics download.
            const handler =
              effect && (effect.type === "calendar_add" || connector)
                ? effects.get(effect.type)
                : undefined;
            if (!effect || card.kind !== "event" || !card.payload.calendar) {
              const next = { ...card, state: "done", result: base, updatedAt: at } as MatterBotCard;
              yield* commit(next, true);
              return { outcome: "ok" as const, card: next };
            }
            if (!handler)
              return yield* new MatterBotCardError({
                reason: "refused",
                message: "This host can't add events.",
              });
            // Recorded first, so a restart mid-add reads as uncertain and never adds twice.
            return yield* Effect.uninterruptibleMask((restore) =>
              Effect.gen(function* () {
                yield* commit({ ...card, state: "sending", updatedAt: at } as MatterBotCard);
                const ran = yield* attempt(
                  restore(Effect.suspend(() => handler(effect.input, card, bot, request))),
                );
                const done = yield* after(at);
                const added =
                  ran._tag === "Success"
                    ? Option.getOrUndefined(decodeAdded(ran.success))
                    : undefined;
                const next = {
                  ...card,
                  state: ran._tag === "Success" ? "done" : "failed",
                  result:
                    ran._tag === "Success"
                      ? {
                          ...base,
                          at: done,
                          ...(added?.id ? { externalId: added.id } : {}),
                          ...(added?.url ? { url: added.url } : {}),
                        }
                      : {
                          ...base,
                          at: done,
                          error: { message: ran.failure.message, uncertain: ran.failure.uncertain },
                        },
                  updatedAt: done,
                } as MatterBotCard;
                yield* finish(next, "add");
                return { outcome: "ok" as const, card: next };
              }),
            );
          }
          default: {
            // discard, cancel, dismiss: the card closes with no send.
            const next = {
              ...card,
              state: "dismissed",
              result: base,
              updatedAt: at,
            } as MatterBotCard;
            // Dismissing a card that only shows something is not news to the bot.
            const quiet =
              request.action === "dismiss" &&
              card.kind !== "choice" &&
              card.kind !== "form" &&
              card.kind !== "time_slots" &&
              card.kind !== "event" &&
              !isPickCard(card);
            yield* commit(next, !quiet);
            return { outcome: "ok" as const, card: next };
          }
        }
      }),
    );
    // A replayed action or a stale revision changed nothing, so it is not journaled.
    if (answer.outcome === "ok" && answer.card !== before)
      yield* journal(answer.card, request.action, journalLine(answer.card, request.action));
    return answer;
  });

  /** The rules the user ticked on a Send, saved once it went out, for where it really went. */
  const saveChosenRules = Effect.fnUntraced(function* (
    card: DraftCard,
    to: SendRecipients,
    request: MatterBotCardActionRequest,
    viewer: string,
  ) {
    const saved: MatterBotRule[] = [];
    const where = card.kind === "message_draft" ? card.payload.where : undefined;
    const base = {
      botId: card.botId,
      channel: to.channel,
      sourceCardId: card.id,
      createdBy: viewer,
    };
    if (request.alwaysAllow)
      for (const recipient of to.recipients) {
        const rule = yield* saveRule({
          ...base,
          kind: "send_to",
          recipient,
          threadTs: null,
          label:
            to.channel === "slack" || to.channel === "telegram" || to.channel === "discord"
              ? (where ?? recipient)
              : recipient,
        });
        if (rule) saved.push(rule);
      }
    const [conversation] = to.recipients;
    if (request.autoReply && conversation && card.kind === "message_draft") {
      const threadTs = card.payload.channel === "slack" ? (card.payload.threadTs ?? null) : null;
      const rule = yield* saveRule({
        ...base,
        kind: "auto_reply",
        recipient: conversation,
        threadTs,
        label: card.payload.where,
      });
      if (rule) saved.push(rule);
    }
    return saved;
  });

  /**
   * A draft the bot just posted goes out without a click only when the user's rules name every
   * recipient it resolves to at this moment. A routine's card, a paused bot or a draft any rule
   * misses stays an open draft with nothing sent.
   */
  const sendByRule = Effect.fn("MatterBotCards.sendByRule")(function* (
    botId: string,
    cardId: string,
  ) {
    return yield* lock.withLock(
      cardId,
      Effect.gen(function* () {
        const bot = yield* bots.get(botId).pipe(Effect.orElseSucceed(() => undefined));
        const card = yield* get(botId, cardId);
        if (!bot || !bot.enabled || bot.archivedAt) return card;
        if (!isDraftCard(card) || card.state !== "open" || card.origin !== "chat") return card;
        const { effect } = yield* read(botId, cardId).pipe(Effect.mapError(storage));
        if (effect?.type === "connector" || effect?.type === "account") return card;
        let sendingAt = card.updatedAt;
        const allowed: { rules: ReadonlyArray<MatterBotRule> | null } = { rules: null };
        const gate = Effect.fnUntraced(function* (to: SendRecipients) {
          // Read at the moment of sending: a rule revoked since the draft was posted is gone.
          allowed.rules = yield* sendRulesFor(bot.id, to.channel, to.recipients).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orElseSucceed(() => null),
          );
          if (!allowed.rules) return yield* new CardSendFailed({ message: "", uncertain: false });
          sendingAt = yield* after(card.updatedAt);
          yield* write({ ...card, state: "sending", updatedAt: sendingAt } as MatterBotCard).pipe(
            Effect.mapError(
              (cause) =>
                new CardSendFailed({
                  message: "Matter couldn't record the send.",
                  uncertain: false,
                  cause,
                }),
            ),
          );
        });
        const sent = yield* sendDraftCard(card, bot, channels, gate).pipe(Effect.result);
        const rules = allowed.rules;
        // Nothing left before the gate passed: the card stays the draft it was.
        if (rules === null) return card;
        const at = yield* after(sendingAt);
        const base = {
          action: "send" as const,
          revision: card.revision,
          at,
          allowedBy: rules.map(ruleRef),
        };
        const next = {
          ...card,
          state: sent._tag === "Success" ? "done" : "failed",
          result:
            sent._tag === "Success"
              ? {
                  ...base,
                  ...(sent.success.externalId ? { externalId: sent.success.externalId } : {}),
                }
              : {
                  ...base,
                  error: { message: sent.failure.message, uncertain: sent.failure.uncertain },
                },
          updatedAt: at,
        } as MatterBotCard;
        yield* write(next).pipe(Effect.mapError(storage));
        yield* PubSub.publish(changes, next);
        yield* journal(next, "send", journalLine(next, "send"));
        return next;
      }),
    );
  });

  /**
   * The user made the connection a bot's open connect cards ask for: each closes as done and the
   * bot is told, so it can carry on. Cards for other servers stay open.
   */
  const settleConnect = Effect.fn("MatterBotCards.settleConnect")(function* (
    botId: string,
    server: string,
    summary: string,
  ) {
    const rows =
      yield* sql<CardRow>`SELECT * FROM matter_bot_cards WHERE bot_id=${botId} AND kind='connect' AND state='open'`.pipe(
        Effect.mapError(storage),
      );
    for (const row of rows) {
      const stored = rowToCard(row);
      if (stored?.kind !== "connect" || stored.payload.server.trim().toLowerCase() !== server)
        continue;
      yield* lock.withLock(
        stored.id,
        Effect.gen(function* () {
          const card = yield* get(botId, stored.id);
          if (
            card.state !== "open" ||
            card.kind !== "connect" ||
            card.payload.server.trim().toLowerCase() !== server
          )
            return;
          const at = yield* after(card.updatedAt);
          const next = {
            ...card,
            state: "done",
            result: { action: "confirm", revision: card.revision, at },
            updatedAt: at,
          } as MatterBotCard;
          yield* finish(next, "confirm", summary);
          yield* journal(next, "confirm", journalLine(next, "confirm"));
        }),
      );
    }
  });

  /** Keeps a file for a draft the bot is about to post. */
  const storeFile = Effect.fn("MatterBotCards.storeFile")(function* (
    botId: string,
    bytes: Uint8Array,
  ) {
    if (!files)
      return yield* new MatterBotCardError({
        reason: "refused",
        message: "This host can't keep attachments.",
      });
    return yield* files.put(botId, bytes).pipe(Effect.mapError(storage));
  });

  /**
   * A file the user adds to an open email draft. It joins the draft only with the next edit that
   * lists it, so the draft on screen is always the one that sends.
   */
  const addAttachment = Effect.fn("MatterBotCards.addAttachment")(function* (
    botId: string,
    cardId: string,
    upload: { readonly name: string; readonly contentType: string; readonly bytes: Uint8Array },
  ) {
    const card = yield* get(botId, cardId);
    const refuse = (message: string) =>
      Effect.fail(new MatterBotCardError({ reason: "refused", message }));
    if (card.kind !== "email_draft" || !matterBotCardActions(card).includes("edit"))
      return yield* refuse("Only an open email draft takes files.");
    if (!matterBotEmailDraftSupports(card.payload.from).attachments)
      return yield* refuse("Gmail drafts can't carry attachments.");
    if (upload.bytes.byteLength > MATTER_BOT_EMAIL_ATTACHMENT_MAX_TOTAL_BYTES)
      return yield* refuse("Attachments can be 4 MB in all.");
    const id = yield* storeFile(botId, upload.bytes);
    return {
      id,
      name: upload.name,
      contentType: upload.contentType,
      size: upload.bytes.byteLength,
    } satisfies MatterBotEmailDraftAttachment;
  });

  /** A file on the draft as it stands. */
  const readAttachment = Effect.fn("MatterBotCards.readAttachment")(function* (
    botId: string,
    cardId: string,
    attachmentId: string,
  ) {
    const card = yield* get(botId, cardId);
    const file =
      card.kind === "email_draft"
        ? card.payload.attachments?.find((candidate) => candidate.id === attachmentId)
        : undefined;
    const bytes =
      file && files ? yield* files.read(botId, file.id).pipe(Effect.mapError(storage)) : null;
    if (!file || !bytes)
      return yield* new MatterBotCardError({ reason: "not_found", message: "No such file." });
    return { file, bytes };
  });

  return {
    gate: Effect.succeed(gate),
    create,
    revise,
    storeFile,
    addAttachment,
    readAttachment,
    get,
    list,
    listOpen,
    act,
    sendByRule,
    settleConnect,
    /** Registers what a confirm card's `effect.type` does when the user confirms it. */
    registerEffect: (type: string, handler: CardEffectHandler) =>
      Effect.sync(() => {
        effects.set(type, handler);
      }),
    /** Changes to one bot's cards, for the web client's live view. */
    events: (botId: string) =>
      Stream.fromPubSub(changes).pipe(Stream.filter((card) => card.botId === botId)),
    /** Changes to every bot's cards, for the inbox. */
    allEvents: Stream.fromPubSub(changes),
  };
});

/** What the journal keeps of a card action: what happened, and the rule behind a send nobody clicked. */
const journalLine = (card: MatterBotCard, action: MatterBotCardActionRequest["action"]) => {
  const text = receiptText(card, action, card.result).replace(/^\[card [^\]]*\]\s*/, "");
  const head = `Card ${card.kind} ${card.id}${card.title ? ` "${card.title}"` : ""}:`;
  const thread =
    card.kind === "message_draft" && card.payload.channel === "slack" && card.payload.threadTs
      ? "a thread in "
      : "";
  const rules = (refs: ReadonlyArray<{ id: string; kind: string; label: string }>) =>
    refs
      .map(
        (rule) =>
          `${rule.kind === "auto_reply" ? `auto-send replies in ${thread}` : "always allow "}${rule.label} (${rule.id})`,
      )
      .join(", ");
  if (card.result?.allowedBy?.length)
    return `${head} ${card.result.error ? `sending failed (${card.result.error.message})` : "sent"} without a click, allowed by the rule ${rules(card.result.allowedBy)}.`;
  const saved = card.result?.savedRules?.length
    ? ` The user saved: ${rules(card.result.savedRules)}.`
    : "";
  return `${head} ${text}${saved}`;
};

/** What the calendar effect reports for a created event. */
const decodeAdded = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.String),
    }),
  ),
);

const refused = (error: CardActionRefused) =>
  new MatterBotCardError({ reason: "refused", message: error.message });

const sameTarget = (a: MatterBotCard["payload"], b: MatterBotCardContent["payload"]) => {
  const target = (p: unknown) => {
    const v = p as Record<string, unknown>;
    return "from" in v
      ? JSON.stringify(v.from)
      : JSON.stringify([
          v.channel,
          v.conversation ?? null,
          v.threadTs ?? null,
          v.handle ?? null,
          v.replyTo ?? null,
        ]);
  };
  return target(a) === target(b);
};

export class MatterBotCardService extends Context.Service<
  MatterBotCardService,
  Effect.Success<typeof make>
>()("t3/matter/bots/cards/MatterBotCardService") {}
export const layer = Layer.effect(MatterBotCardService, make);
