import { readOnly } from "@t3tools/shared/nodeSqliteClient";
import { CommandId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MatterDecision, type MatterDecisionAction } from "@t3tools/contracts/matterDecisions";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ProjectionStoreV2 } from "../../orchestration-v2/ProjectionStore.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { MatterPredictionRunner } from "../composerPredictions/MatterPredictionRunner.ts";
import { MatterOrchestratorService } from "../orchestrator/MatterOrchestratorService.ts";
import { ownedThreadIds, readPendingRequests, requestWaitingIn } from "../requestWaiting.ts";
import { currentSources, currentSource, decisionGuard, digest } from "./decisionGuard.ts";
import { decisionPassage, eligibleThread, finalAnswer } from "./decisionPolicy.ts";
import { decisionTask, decisionText } from "./decisionText.ts";
import { enrichDecisions } from "./decisionVisuals.ts";
import { card, structuredDecisions } from "./structuredDecisions.ts";

const version = 1;
const encode = Schema.encodeEffect(Schema.fromJsonString(MatterDecision));
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(MatterDecision));
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
interface State {
  id: string;
  revision: string;
  thread_id: string;
  run_id: string | null;
  until_ms: number | null;
  dismissed: number;
  pending_id: string | null;
  due: number | null;
  draft: string | null;
  failed: number;
  claimed: number;
  action_id: string;
}
export const setup = Effect.fn("DecisionInbox.setup")(function* (
  sql: SqlClient.SqlClient,
  watermark: number,
) {
  yield* sql`CREATE TABLE IF NOT EXISTS matter_decision_cursor(id INTEGER PRIMARY KEY,sequence INTEGER,day TEXT,calls INTEGER DEFAULT 0)`;
  yield* sql`INSERT OR IGNORE INTO matter_decision_cursor(id,sequence) VALUES(1,${watermark})`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_decision_extractions(thread_id TEXT,run_id TEXT,revision TEXT,version INTEGER,result TEXT,PRIMARY KEY(thread_id,run_id,revision,version))`;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_decision_state(id TEXT,revision TEXT,thread_id TEXT,run_id TEXT,until_ms INTEGER,dismissed INTEGER,pending_id TEXT,due INTEGER,draft TEXT,failed INTEGER DEFAULT 0,claimed INTEGER DEFAULT 0,action_id TEXT,PRIMARY KEY(id,revision))`;
});
function resolveReply(item: MatterDecision, action: MatterDecisionAction) {
  if (item.source.kind !== "prose_decision") return null;
  const ids = action.optionIds ?? [];
  if (!ids.length) return item.freeformAllowed && action.text?.trim() ? action.text : null;
  if (
    action.text !== undefined ||
    new Set(ids).size !== ids.length ||
    item.selectionMode === "freeform" ||
    (item.selectionMode === "single" && ids.length !== 1)
  )
    return null;
  const options = item.options.filter((o) => ids.includes(o.id));
  return options.length === ids.length ? options.map((o) => o.replyText).join("\n") : null;
}
function withState(item: MatterDecision, state: State | undefined, now: number): MatterDecision {
  if (!state) return item;
  if (state.pending_id && state.due !== null)
    return {
      ...item,
      pendingDispatch: { id: state.pending_id, sendAt: iso(state.due) },
      allowedActions: state.claimed || state.due <= now ? [] : ["undo", "send_now"],
    };
  if (state.dismissed && item.allowedActions.includes("dismiss"))
    return { ...item, dismissed: true, allowedActions: ["restore", "open"] };
  if (state.until_ms && state.until_ms > now)
    return { ...item, snoozedUntil: iso(state.until_ms), allowedActions: ["unsnooze", "open"] };
  return state.failed ? { ...item, failedDraft: state.draft } : item;
}

export const makeDecisionInbox = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSinkV2;
  const projections = yield* ProjectionStoreV2;
  const orchestrator = yield* OrchestratorV2;
  const ledger = yield* MatterOrchestratorService;
  const runner = yield* MatterPredictionRunner;
  const settings = yield* ServerSettingsService;
  const scope = yield* Effect.scope;
  const changed = yield* PubSub.sliding<number>(1);
  const slots = yield* Semaphore.make(2);
  const mutex = yield* Semaphore.make(1);
  let revision = yield* Clock.currentTimeMillis;
  const notify = Effect.suspend(() => PubSub.publish(changed, ++revision));
  yield* setup(sql, yield* sink.latestSequence());
  const find = (id: ThreadId) => projections.findThread(id).pipe(Effect.orElseSucceed(() => null));
  const enabled = settings.getSettings.pipe(
    Effect.map((s) => s.decisionInboxEnabled && s.decisionInboxProseExtractionEnabled),
    Effect.orElseSucceed(() => false),
  );
  const settingsChanges = yield* settings.subscribeChanges;
  const running = new Map<ThreadId, Set<Fiber.Fiber<unknown, unknown>>>();
  let proseEnabled = yield* enabled;
  let inboxEnabled = yield* settings.getSettings.pipe(
    Effect.map((s) => s.decisionInboxEnabled),
    Effect.orElseSucceed(() => false),
  );
  yield* settingsChanges.pipe(
    Stream.runForEach((next) => {
      const prose = next.decisionInboxEnabled && next.decisionInboxProseExtractionEnabled;
      if (next.decisionInboxEnabled === inboxEnabled && prose === proseEnabled) return Effect.void;
      inboxEnabled = next.decisionInboxEnabled;
      proseEnabled = prose;
      return Effect.gen(function* () {
        if (!prose) {
          for (const work of running.values()) {
            for (const fiber of work) yield* Fiber.interrupt(fiber);
          }
          yield* sql`DELETE FROM matter_decision_extractions WHERE version=0`.pipe(Effect.ignore);
        }
        yield* notify;
      });
    }),
    Effect.forkScoped,
  );
  const load = Effect.gen(function* () {
    const start = revision;
    if (!(yield* settings.getSettings).decisionInboxEnabled)
      return { revision: start, decisions: [] };
    const items = yield* structuredDecisions(sql);
    const blocked = new Set(
      items
        .filter(
          (item) =>
            item.source.kind !== "orchestrate_wait" &&
            item.source.kind !== "merge_settle" &&
            item.source.kind !== "failed_run",
        )
        .map((item) => item.rootThreadId),
    );
    const states =
      yield* sql<State>`SELECT * FROM matter_decision_state WHERE pending_id IS NOT NULL OR dismissed=1 OR until_ms IS NOT NULL OR failed=1`;
    const byId = new Map(states.map((s) => [s.id + s.revision, s]));
    const cached = (yield* enabled)
      ? yield* sql<{
          result: string;
        }>`SELECT result FROM matter_decision_extractions WHERE version=${version} AND result IS NOT NULL`
      : [];
    const prose = cached.flatMap((row) => Option.toArray(decode(row.result)));
    if (prose.length < cached.length)
      yield* Effect.logWarning("Skipped saved decisions this version can't read", {
        count: cached.length - prose.length,
      });
    const sources = yield* currentSources(
      sql,
      prose.flatMap((item) =>
        item.source.kind === "prose_decision" && !blocked.has(item.rootThreadId)
          ? [{ thread: item.targetThreadId, run: item.source.runId }]
          : [],
      ),
    );
    const revisions = new Set(sources.map((source) => source.revision));
    for (const item of prose) if (revisions.has(item.revision)) items.push(item);
    const now = yield* Clock.currentTimeMillis;
    return {
      revision: start,
      decisions: items.map((item) => withState(item, byId.get(item.id + item.revision), now)),
    };
  }).pipe(readOnly);
  const enriched = Effect.gen(function* () {
    const snapshot = yield* load;
    const decisions = yield* enrichDecisions(sql, snapshot.decisions);
    return { ...snapshot, decisions };
  }).pipe(readOnly);
  let flight: { revision: number; result: typeof enriched } | undefined;
  const read = Effect.gen(function* () {
    if (flight?.revision === revision) return yield* flight.result;
    const start = revision;
    const result = yield* Effect.cached(
      enriched.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (flight?.revision === start) flight = undefined;
          }),
        ),
      ),
    );
    flight = { revision: start, result };
    return yield* result;
  });
  const retryStorage = <A, E>(work: Effect.Effect<A, E>) =>
    // oxlint-disable-next-line t3code/no-unbounded-retry -- durable replies must resume after storage recovers, until host shutdown
    Effect.retry(work, Schedule.spaced("1 second"));
  const send = Effect.fn("DecisionInbox.send")(function* (pending: string) {
    const now = yield* Clock.currentTimeMillis;
    const [state] =
      yield* sql<State>`UPDATE matter_decision_state SET claimed=1 WHERE pending_id=${pending} AND due<=${now} AND claimed=0 RETURNING *`.pipe(
        retryStorage,
      );
    if (!state?.draft || !state.run_id) return;
    const threadId = ThreadId.make(state.thread_id);
    const commandId = CommandId.make("decision:" + pending);
    const guard = { runId: state.run_id, revision: state.revision, commandId };
    const accepted =
      sql`SELECT 1 FROM orchestration_command_receipts WHERE command_id=${commandId} AND aggregate_id=${threadId} AND status='accepted' AND command_type='message.dispatch'`.pipe(
        Effect.map((rows) => rows.length > 0),
      );
    const current = readOnly(currentSource(sql, threadId, guard.runId)).pipe(
      Effect.map((source) => source?.revision === guard.revision),
    );
    if (
      !(yield* accepted.pipe(retryStorage)) &&
      (yield* current.pipe(retryStorage)) &&
      (yield* enabled)
    ) {
      yield* orchestrator
        .dispatch({
          type: "message.dispatch",
          threadId,
          commandId,
          messageId: MessageId.make("decision-message:" + pending),
          text: state.draft,
          attachments: [],
          createdBy: "user",
          creationSource: "web",
          dispatchMode: { type: "start_immediately" },
          refuseWhileRequestPending: { clearedRemoteTaskIds: [] },
        })
        .pipe(Effect.provideService(decisionGuard, guard), Effect.option);
    }
    // The receipt, not a possibly interrupted RPC return, determines whether a retry is safe.
    yield* Effect.gen(function* () {
      if ((yield* accepted) || !(yield* current))
        yield* sql`DELETE FROM matter_decision_state WHERE pending_id=${pending}`;
      else
        yield* sql`UPDATE matter_decision_state SET failed=1,pending_id=NULL,due=NULL,claimed=0 WHERE pending_id=${pending}`;
    }).pipe(retryStorage);
    yield* notify;
  });
  const pruneSnoozes = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* sql`UPDATE matter_decision_state SET until_ms=NULL WHERE until_ms<=${now} AND draft IS NOT NULL`;
    yield* sql`DELETE FROM matter_decision_state WHERE until_ms<=${now} AND pending_id IS NULL AND draft IS NULL`;
  });
  yield* pruneSnoozes;
  const schedule = Effect.fn("DecisionInbox.schedule")(function* (
    at: number,
    pending: string | null,
  ) {
    yield* Effect.gen(function* () {
      let remaining = at - (yield* Clock.currentTimeMillis);
      while (remaining > 0) {
        yield* Effect.sleep(remaining);
        remaining = at - (yield* Clock.currentTimeMillis);
      }
      yield* pending ? send(pending) : pruneSnoozes.pipe(Effect.andThen(notify));
    }).pipe(Effect.forkIn(scope));
  });
  yield* sql`UPDATE matter_decision_state SET claimed=0 WHERE claimed=1`;
  for (const row of yield* sql<State>`SELECT * FROM matter_decision_state WHERE pending_id IS NOT NULL OR until_ms IS NOT NULL`.pipe(
    readOnly,
  )) {
    const at = row.due ?? row.until_ms;
    if (at !== null) yield* schedule(at, row.pending_id);
  }
  const act = Effect.fn("DecisionInbox.act")(function* (id: string, a: MatterDecisionAction) {
    const item = (yield* load).decisions.find((d) => d.id === id && d.revision === a.revision);
    if (!item || !item.allowedActions.includes(a.action)) return false;
    const previous =
      yield* sql`SELECT 1 FROM matter_decision_state WHERE id=${id} AND revision=${a.revision} AND action_id=${a.actionId}`.pipe(
        readOnly,
      );
    if (previous.length) return false;
    const now = yield* Clock.currentTimeMillis;
    if (item.pendingDispatch) {
      if (a.pendingId !== item.pendingDispatch.id) return false;
      const rows =
        a.action === "undo"
          ? yield* sql`UPDATE matter_decision_state SET draft=NULL,due=NULL,pending_id=NULL WHERE pending_id=${a.pendingId} AND claimed=0 AND due>${now} RETURNING id`
          : yield* sql`UPDATE matter_decision_state SET due=${now} WHERE pending_id=${a.pendingId} AND claimed=0 AND due>${now} RETURNING id`;
      if (!rows.length) return false;
      if (a.action === "send_now") yield* schedule(now, a.pendingId);
    } else {
      const draft = a.action === "reply" ? resolveReply(item, a) : null;
      if (a.action === "reply" && !draft) return false;
      const run = item.source.kind === "prose_decision" ? item.source.runId : null;
      const until = a.action === "snooze" ? now + 3600000 : null;
      const pending = draft ? digest(id, a.revision, a.actionId) : null;
      const due = pending ? now + 5000 : null;
      if (a.action === "snooze" || a.action === "unsnooze") {
        yield* sql`INSERT INTO matter_decision_state(id,revision,thread_id,run_id,until_ms,dismissed,action_id)
          VALUES(${id},${a.revision},${item.targetThreadId},${run},${until},0,${a.actionId})
          ON CONFLICT(id,revision) DO UPDATE SET until_ms=excluded.until_ms,action_id=excluded.action_id`;
      } else
        yield* sql`INSERT OR REPLACE INTO matter_decision_state(id,revision,thread_id,run_id,until_ms,dismissed,pending_id,due,draft,action_id)
 VALUES(${id},${a.revision},${item.targetThreadId},${run},${until},${a.action === "dismiss" ? 1 : 0},${pending},${due},${draft},${a.actionId})`;
      if (due || until) yield* schedule(due ?? until ?? 0, pending);
    }
    yield* notify;
    return true;
  }, mutex.withPermit);
  const extract = Effect.fn("DecisionInbox.extract")(function* (id: ThreadId, runId: RunId) {
    if (!(yield* enabled)) return;
    const thread = yield* find(id);
    if (!thread || !eligibleThread(thread)) return;
    const item = finalAnswer(
      yield* projections.getTurnItemTail(id, {
        runIds: [runId],
        types: ["assistant_message"],
        limit: 32,
      }),
    );
    if (!item) return;
    const original = yield* readOnly(currentSource(sql, id, runId));
    if (!original || original.item !== item.id || original.text !== item.text) return;
    const key = original.revision;
    const inserted =
      yield* sql`INSERT OR IGNORE INTO matter_decision_extractions VALUES(${id},${runId},${key},${version},NULL) RETURNING revision`;
    if (!inserted.length) return;
    yield* sql`UPDATE matter_decision_extractions SET result=NULL WHERE thread_id=${id} AND revision<>${key} AND result IS NOT NULL`;
    const passage = decisionPassage(item.text);
    if (!passage) return;
    const family = yield* Effect.flatten(projections.readShellSnapshot({ familyOf: id }));
    const requests = yield* readOnly(
      readPendingRequests(sql, [...ownedThreadIds(id, family.threads)]),
    );
    if (requestWaitingIn(id, family.threads, { requests })) return;
    const [route] = yield* runner.routes({ threadInstanceId: thread.providerInstanceId });
    if (!route || !(yield* enabled)) return;
    const day = iso(yield* Clock.currentTimeMillis).slice(0, 10);
    const budget =
      yield* sql`UPDATE matter_decision_cursor SET day=${day},calls=CASE WHEN day=${day} THEN calls+1 ELSE 1 END WHERE id=1 AND (day IS NOT ${day} OR calls<30) RETURNING calls`;
    if (!budget.length) return;
    const response = yield* runner
      .run({ route, threadId: id, task: decisionTask(passage) })
      .pipe(Effect.timeoutOption("10 seconds"));
    const result = decisionText(Option.getOrNull(response), passage);
    if (
      !result ||
      !(yield* enabled) ||
      (yield* readOnly(currentSource(sql, id, runId)))?.revision !== key
    )
      return;
    const decision = {
      ...card(
        thread,
        { kind: "prose_decision", runId, itemId: item.id },
        item.messageId,
        key,
        original.updated,
        result.headline,
      ),
      ...result,
      allowedActions: ["reply", "open", "dismiss", "snooze"],
    } satisfies MatterDecision;
    yield* sql`UPDATE matter_decision_extractions SET result=${yield* encode(decision)} WHERE thread_id=${id} AND run_id=${runId} AND revision=${key} AND version=${version}`;
    yield* notify;
  }, slots.withPermit);
  const enqueue = Effect.fn("DecisionInbox.enqueue")(function* (
    id: ThreadId,
    run: RunId,
    token: string,
  ) {
    const work = running.get(id) ?? new Set<Fiber.Fiber<unknown, unknown>>();
    running.set(id, work);
    const fiber = yield* Effect.sleep(350).pipe(
      Effect.andThen(extract(id, run)),
      Effect.ignore,
      Effect.andThen(
        sql`DELETE FROM matter_decision_extractions WHERE thread_id=${id} AND run_id=${run} AND revision=${token} AND version=0`,
      ),
      Effect.forkIn(scope),
    );
    work.add(fiber);
    fiber.addObserver(() => {
      work.delete(fiber);
      if (!work.size && running.get(id) === work) running.delete(id);
    });
  });
  if (!proseEnabled) yield* sql`DELETE FROM matter_decision_extractions WHERE version=0`;
  for (const work of yield* sql<{
    thread_id: string;
    run_id: string;
    revision: string;
  }>`SELECT * FROM matter_decision_extractions WHERE version=0`.pipe(readOnly))
    yield* enqueue(ThreadId.make(work.thread_id), RunId.make(work.run_id), work.revision);
  let scheduled = false;
  const notifySoon = Effect.suspend(() => {
    if (scheduled) return Effect.void;
    scheduled = true;
    return Effect.sleep(200).pipe(
      Effect.andThen(() => {
        scheduled = false;
        return notify;
      }),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });
  yield* (ledger.changes ?? Stream.empty).pipe(
    Stream.runForEach(() => notifySoon),
    Effect.forkScoped,
  );
  const follow = Effect.gen(function* () {
    const [cursor] = yield* sql<{
      sequence: number;
    }>`SELECT sequence FROM matter_decision_cursor WHERE id=1`.pipe(readOnly);
    let checkpointAt = (yield* Clock.currentTimeMillis) + 5000;
    yield* sink.stream({ afterSequence: cursor?.sequence ?? (yield* sink.latestSequence()) }).pipe(
      Stream.runForEach(({ event, sequence }) =>
        Effect.gen(function* () {
          const id = event.threadId;
          const run =
            event.type === "run.updated" && event.payload.status === "completed"
              ? event.payload.id
              : event.type === "turn-item.updated" &&
                  event.payload.type === "assistant_message" &&
                  !event.payload.streaming &&
                  event.payload.status === "completed"
                ? event.payload.runId
                : null;
          const invalidate =
            event.type === "run.created" ||
            event.type === "thread.archived" ||
            event.type === "thread.settled" ||
            event.type === "thread.deleted" ||
            (event.type === "message.updated" &&
              event.payload.role === "user" &&
              event.payload.createdBy === "user");
          if (
            !run &&
            !invalidate &&
            ![
              "runtime-request.updated",
              "plan.updated",
              "run.updated",
              "subagent.updated",
              "thread.visited",
              "thread.marked-unread",
              "thread.pull-request-synced",
              "thread.unarchived",
              "thread.unsettled",
            ].includes(event.type) &&
            !(
              event.type === "turn-item.updated" &&
              ["secret_request", "link_request", "user_input_request", "proposed_plan"].includes(
                event.payload.type,
              )
            )
          )
            return;
          if (invalidate) {
            for (const fiber of running.get(id) ?? [])
              yield* Fiber.interrupt(fiber).pipe(Effect.forkIn(scope));
          }
          const token = String(sequence);
          const candidate = run && (yield* enabled) ? run : null;
          const now = yield* Clock.currentTimeMillis;
          if (!invalidate && !candidate) {
            // A completion skipped while extraction is off must not replay after opt-in.
            if (run || now >= checkpointAt) {
              yield* sql`UPDATE matter_decision_cursor SET sequence=${sequence} WHERE id=1`;
              checkpointAt = now + 5000;
            }
            return yield* notifySoon;
          }
          yield* sql.withTransaction(
            Effect.gen(function* () {
              if (invalidate) {
                yield* sql`DELETE FROM matter_decision_extractions WHERE thread_id=${id}`;
                yield* sql`DELETE FROM matter_decision_state WHERE thread_id=${id} AND (run_id IS NOT NULL OR ${event.type === "thread.deleted" ? 1 : 0}=1)`;
              }
              if (
                event.type === "message.updated" &&
                event.payload.role === "user" &&
                event.payload.createdBy === "user"
              ) {
                // Retire only waits that predate this reply. The lead still owns the underlying asks.
                const at = DateTime.formatIso(event.payload.createdAt);
                const waits = yield* sql<{
                  message_id: string;
                  updated_at: string;
                  note: string | null;
                }>`SELECT message_id,updated_at,note FROM matter_orchestrator_asks WHERE thread_id=${id} AND state='waiting_on_user' AND updated_at<${at}`;
                for (const wait of waits) {
                  yield* sql`INSERT OR REPLACE INTO matter_decision_state(id,revision,thread_id,dismissed,action_id) VALUES(${digest(id, "orchestrate_wait", wait.message_id)},${digest(wait.message_id, wait.updated_at, wait.note ?? "")},${id},1,${event.payload.id})`;
                }
              }
              if (candidate)
                yield* sql`INSERT OR IGNORE INTO matter_decision_extractions VALUES(${id},${candidate},${token},0,NULL)`;
              yield* sql`UPDATE matter_decision_cursor SET sequence=${sequence} WHERE id=1`;
            }),
          );
          checkpointAt = now + 5000;
          if (candidate) yield* enqueue(id, candidate, token);
          yield* notifySoon;
        }),
      ),
    );
  });
  // oxlint-disable-next-line t3code/no-unbounded-retry -- resume the host follower at its durable cursor until shutdown
  yield* follow.pipe(Effect.retry(Schedule.spaced("5 seconds")), Effect.forkScoped);
  return {
    read,
    act,
    changes: Stream.concat(Stream.succeed(0), Stream.fromPubSub(changed)),
  };
});
