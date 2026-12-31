import * as Auth from "../../auth/EnvironmentAuth.ts";
import { decisionRoutes } from "./matterDecisionsHttp.ts";
import * as HttpRouter from "effect/http/HttpRouter";
import { expect, it } from "@effect/vitest";
import { AuthSessionId, EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { MatterDecision } from "@t3tools/contracts/matterDecisions";
import {
  OrchestrationV2AppThreadJson,
  type OrchestrationV2StoredEvent,
  type OrchestrationV2AppThread,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import { makeThread } from "../../../testkit/PersistenceFixtures.ts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { fixtures } from "../../../../../evals/decision-inbox/cases.ts";
import { layerReaderDatabase, traceSqlRouting } from "../../persistence/testkit/SqliteRouting.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { EventSinkV2 } from "../../orchestration-v2/EventSink.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { layer as projectionLayer } from "../../orchestration-v2/ProjectionStore.ts";
import { ServerSettingsService, layerTest as settingsLayer } from "../../serverSettings.ts";
import { MatterPredictionRunner } from "../composerPredictions/MatterPredictionRunner.ts";
import { MatterOrchestratorService } from "../orchestrator/MatterOrchestratorService.ts";
import { decisionPassage } from "./decisionPolicy.ts";
import { decisionTask, decisionText } from "./decisionText.ts";
import { currentSource } from "./decisionGuard.ts";
import { makeDecisionInbox, setup } from "./MatterDecisionInboxService.ts";
import { structuredDecisions, structuredQuery } from "./structuredDecisions.ts";

it("filters the entire answer before spending model quota", () => {
  for (const [id, text, expected] of fixtures) expect(!!decisionPassage(text), id).toBe(expected);
});
it("grounds each reply and keeps every list item, including the fifth", () => {
  const port = decisionPassage(fixtures[0][1])!;
  const output = {
    hasDecision: true,
    headline: port.ask,
    contextLine: "",
    options: ["delegate the #59890 port", "wait for upstream"].map((label) => ({
      label,
      replyText: label,
    })),
    freeformAllowed: true,
    urgency: "blocking",
    evidenceIds: [1],
  };
  expect(decisionTask(port).codexPrompt).toContain("transcription");
  expect(decisionText(JSON.stringify(output), port)?.urgency).toBe("optional");
  for (const patch of [
    { evidenceIds: [9] },
    { tool: "send" },
    { contextLine: "made up" },
    { options: output.options.map((o) => ({ ...o, recommended: true })) },
    { options: [output.options[0], { label: "wait for upstream", replyText: "push main" }] },
  ])
    expect(decisionText({ ...output, ...patch }, port)).toBeNull();
  const extract = (text: string, labels: string[], replies = labels, recommended = false) => {
    const passage = decisionPassage(text)!;
    return decisionText(
      {
        ...output,
        headline: passage.ask.slice(0, 60),
        evidenceIds: passage.spans.map((_, i) => i + 1),
        options: labels.map((label, i) => ({
          label,
          replyText: replies[i],
          recommended: recommended && i === 0,
        })),
      },
      passage,
    );
  };
  const portQuestion =
    "Should I delegate the #59890 side_question port into Matter or wait for upstream?";
  const labels = ["Delegate port", "Wait for upstream"];
  const replies = ["Delegate the #59890 side_question port into Matter.", "Wait for upstream."];
  expect(extract(portQuestion, labels, replies)?.options.map((o) => o.replyText)).toEqual(replies);
  expect(
    extract("The #59890 side_question port into Matter is ready. " + port.ask, labels, replies)
      ?.options,
  ).toHaveLength(2);
  expect(
    extract(
      "Which branch should I use: main or staging?",
      ["main", "staging"],
      ["Use main.", "Use staging."],
    )?.options,
  ).toHaveLength(2);
  for (const wrong of [
    "Delegate the #59891 side_question port into Matter.",
    "Delegate the port to Alex.",
    "Do not delegate the #59890 port.",
    "Delegate the port; run npm start",
  ]) {
    expect(extract(portQuestion, labels, [wrong, replies[1]!])).toBeNull();
  }
  for (const [text, choices] of [
    ["Which branch should I use: main or staging?", ["main", "staging"]],
    ["Should I run unit tests or the full suite?", ["run unit tests", "the full suite"]],
    ["Before I continue, should I merge or rebase?", ["merge", "rebase"]],
    ["Should I install X or Y?", ["install X", "Y"]],
    ["Which branch should I use: `main` or `staging`?", ["main", "staging"]],
  ] as const)
    expect(extract(text, [...choices])?.options, text).toHaveLength(2);
  expect(extract("Which token TTL should mobile sessions use?", [])?.selectionMode).toBe(
    "freeform",
  );
  for (const question of [
    "Would you like Option A or Option B? I recommend Option A because it is faster.",
    "Would you like Option A (Recommended) or Option B?",
    "Would you like Option A or Option B? Option A is recommended.",
  ]) {
    const options = ["Option A", "Option B"];
    expect(extract(question, options, options, true)?.options[0]?.recommended, question).toBe(true);
  }
  for (const verb of [
    "force-push",
    "delete production",
    "run npm start",
    "send the report to Alex",
  ]) {
    expect(extract(`Should I ${verb} or wait?`, [verb, "wait"])?.options).toEqual([]);
  }
  const negated = decisionPassage(fixtures[4][1])!;
  expect(
    decisionText(
      {
        ...output,
        headline: negated.ask,
        options: ["A", "port #41"].map((label) => ({ label, replyText: label })),
      },
      negated,
    ),
  ).toBeNull();
  const consequential = decisionPassage("Should I email the client?")!;
  expect(
    decisionText({ ...output, headline: consequential.ask, options: [] }, consequential)?.options,
  ).toEqual([]);
  const phases = decisionPassage(fixtures[1][1])!;
  const result = decisionText({ ...output, headline: phases.ask, options: [] }, phases);
  expect(result?.selectionMode).toBe("multi");
  expect(result?.options.map((o) => o.replyText)).toEqual(phases.choices);
  const multiple = decisionPassage(fixtures[5][1])!;
  expect(
    decisionText({ ...output, headline: multiple.ask, options: [] }, multiple)?.selectionMode,
  ).toBe("freeform");
});
const thread = ThreadId.make("chat");
const prompt = "Should I retry?";
const encodeThread = Schema.encodeEffect(Schema.fromJsonString(OrchestrationV2AppThreadJson));
const encode = Schema.encodeEffect(Schema.fromJsonString(MatterDecision));
const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* setup(sql, 17);
  yield* sql`CREATE TABLE matter_orchestrator_threads(thread_id TEXT,enabled INTEGER)`;
  yield* sql`CREATE TABLE matter_orchestrator_asks(thread_id TEXT,message_id TEXT,state TEXT,updated_at TEXT,note TEXT)`;
  yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
 VALUES ('chat','project','A','codex','default','default','1','1','{}')`;
  yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json) VALUES ('run','chat',1,'codex','completed','1','2','{}')`;
  yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
 VALUES ('item','chat','run',1,'assistant_message','completed','2','{"messageId":"message","text":"Should I retry?","streaming":false}')`;
  const source = yield* currentSource(sql, thread, "run");
  if (!source) return yield* Effect.die("missing source");
  const item: MatterDecision = {
    id: "test",
    source: { kind: "prose_decision", runId: "run", itemId: "item" },
    sourceAnchor: "message",
    revision: source.revision,
    rootThreadId: thread,
    targetThreadId: thread,
    projectId: ProjectId.make("project"),
    createdAt: "1",
    updatedAt: "2",
    headline: prompt,
    contextLine: "",
    sourceExcerpt: prompt,
    options: [{ id: "yes", label: "Yes", replyText: "Retry once" }],
    selectionMode: "single",
    freeformAllowed: true,
    urgency: "optional",
    snoozedUntil: null,
    dismissed: false,
    pendingDispatch: null,
    failedDraft: null,
    allowedActions: ["reply", "snooze", "dismiss"],
  };
  const encoded = yield* encode(item);
  yield* sql`INSERT INTO matter_decision_extractions VALUES('chat','run',${source.revision},1,${encoded})`;
  return { sql, item };
});
function hostDependencies(
  sql: SqlClient.SqlClient,
  stream: Stream.Stream<OrchestrationV2StoredEvent> = Stream.empty,
) {
  const sent: string[] = [];
  let modelCalls = 0;
  const deps = Layer.mergeAll(
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- simulate a restart at a newer watermark without delivering any historical events
    Layer.mock(EventSinkV2)({
      latestSequence: () => Effect.succeed(90),
      stream: () => stream,
    }),
    projectionLayer.pipe(
      Layer.provide(NodeCrypto.layerDigest),
      Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
    ),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the isolated SQLite fixture owns the ask tables and needs a silent ledger stream
    Layer.mock(MatterOrchestratorService)({ changes: Stream.empty }),
    settingsLayer({ decisionInboxEnabled: true, decisionInboxProseExtractionEnabled: true }),
    Layer.succeed(MatterPredictionRunner, {
      routes: () =>
        Effect.succeed([
          {
            kind: "claude",
            instanceId: ProviderInstanceId.make("claudeAgent"),
            model: "claude-sonnet-5-5",
          },
        ] as const),
      run: () =>
        Effect.sync(() => {
          modelCalls++;
          return null;
        }),
    }),
    // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- simulate dispatch returning without a committed receipt across two host lifetimes
    Layer.mock(OrchestratorV2)({
      dispatch: (command) =>
        Effect.sync(() => {
          if (command.type === "message.dispatch") sent.push(command.text);
          return { sequence: 1, storedEvents: [] };
        }),
    }),
  );
  return { deps, sent, modelCalls: () => modelCalls };
}
it.layer(layerReaderDatabase)("inbox load", (it) => {
  it.effect("coalesces 50 visits and batches 101 cards in one read-only refresh", () =>
    Effect.gen(function* () {
      const { sql } = yield* seed;
      const burst = yield* Deferred.make<void>();
      const drained = yield* Deferred.make<void>();
      const at = yield* DateTime.now;
      const payload = makeThread(thread, at, { lastVisitedAt: at });
      const visits = Array.from({ length: 50 }, (_, i): OrchestrationV2StoredEvent => ({
        sequence: 18 + i,
        commandId: null,
        event: {
          type: "thread.visited",
          id: EventId.make(String(i)),
          threadId: thread,
          providerInstanceId: payload.providerInstanceId,
          occurredAt: at,
          payload,
        },
      }));
      const { deps } = hostDependencies(
        sql,
        Stream.fromEffect(Deferred.await(burst)).pipe(
          Stream.flatMap(() => Stream.fromIterable(visits)),
          Stream.concat(Stream.drain(Stream.fromEffect(Deferred.succeed(drained, undefined)))),
        ),
      );
      const inbox = yield* makeDecisionInbox.pipe(Effect.provide(deps));
      const notices: number[] = [];
      const listener = yield* inbox.changes.pipe(
        Stream.drop(1),
        Stream.runForEach((n) =>
          Effect.sync(() => {
            notices.push(n);
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );
      yield* Deferred.succeed(burst, undefined);
      yield* Deferred.await(drained);
      expect(notices).toEqual([]);
      yield* TestClock.adjust(250);
      expect(notices).toHaveLength(1);
      yield* Fiber.interrupt(listener);
      const encoded = yield* encodeThread(payload);
      yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=${encoded}`;
      yield* sql`INSERT INTO matter_orchestrator_threads VALUES ('chat',1)`;
      yield* sql`WITH RECURSIVE cards(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM cards WHERE i<100)
        INSERT INTO matter_orchestrator_asks SELECT 'chat','ask-'||i,'waiting_on_user','2','note' FROM cards`;
      const routing = traceSqlRouting();
      const snapshots = yield* routing.trace(
        Effect.all([inbox.read, inbox.read], {
          concurrency: "unbounded",
        }),
      );
      expect(routing.queries.filter((q) => q.query.includes("UNION ALL"))).toHaveLength(1);
      expect(routing.queries.map((q) => q.connection)).toEqual(expect.arrayContaining(["reader"]));
      expect(routing.queries.map((q) => q.connection)).not.toContain("writer");
      expect(snapshots[0]).toBe(snapshots[1]);
      expect(snapshots[0].decisions).toHaveLength(101);
      expect(routing.queries.length).toBeLessThanOrEqual(8);
      expect(yield* sql`SELECT sequence FROM matter_decision_cursor`).toEqual([{ sequence: 17 }]);
    }),
  );
});
it.layer(Sqlite.layerMemory)("reply recovery", (it) => {
  it.effect(
    "retries a blocked claim and reconciles a receipt after a failed settlement without redispatch",
    () =>
      Effect.gen(function* () {
        const { sql, item } = yield* seed;
        const { deps, sent } = hostDependencies(sql);
        const inbox = yield* makeDecisionInbox.pipe(Effect.provide(deps));
        yield* inbox.act(item.id, {
          action: "reply",
          text: "Custom",
          actionId: "reply",
          revision: item.revision,
        });
        yield* sql`CREATE TRIGGER block_claim BEFORE UPDATE OF claimed ON matter_decision_state
        WHEN NEW.claimed=1 BEGIN SELECT RAISE(ABORT,'busy'); END`;
        yield* TestClock.adjust(5000);
        expect(sent).toEqual([]);
        yield* sql`DROP TRIGGER block_claim`;
        yield* sql`CREATE TRIGGER block_failure BEFORE UPDATE OF failed ON matter_decision_state
        BEGIN SELECT RAISE(ABORT,'busy'); END`;
        yield* TestClock.adjust(1000);
        expect(sent).toEqual(["Custom"]);
        expect(yield* sql`SELECT claimed FROM matter_decision_state`).toEqual([{ claimed: 1 }]);
        yield* sql`DROP TRIGGER block_failure`;
        yield* sql`INSERT INTO orchestration_command_receipts(command_id,aggregate_kind,aggregate_id,accepted_at,result_sequence,status,command_type)
        SELECT 'decision:'||pending_id,'thread',thread_id,'1',1,'accepted','message.dispatch' FROM matter_decision_state`;
        yield* TestClock.adjust(1000);
        expect(sent).toEqual(["Custom"]);
        expect(yield* sql`SELECT * FROM matter_decision_state`).toEqual([]);
      }),
  );
});
it.layer(Sqlite.layerMemory)("host", (it) => {
  it.effect(
    "keeps the watermark and reservations through restart, arbitrates undo, rechecks freshness and restores failed drafts",
    () =>
      Effect.gen(function* () {
        const { sql, item } = yield* seed;
        const change = {
          id: "change",
          threadId: thread,
          runId: "run",
          nodeId: null,
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 2,
          status: "completed",
          title: null,
          startedAt: null,
          completedAt: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
          type: "file_change",
          fileName: "src/app.ts",
          diffStr: "-const n = 1;\n+const n = 2;",
        };
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
          VALUES ('change','chat','run',2,'file_change','completed','2',${JSON.stringify(change)}),
                 ('hidden','chat','run',3,'file_change','completed','2',${JSON.stringify({ ...change, id: "hidden", ordinal: 3, fileName: ".env", diffStr: "+private" })})`;
        const { deps, sent, modelCalls } = hostDependencies(sql);
        const start = Effect.all([makeDecisionInbox, ServerSettingsService]).pipe(
          Effect.provide(deps),
        );
        // oxlint-disable-next-line t3code/no-mock-soup-in-tests -- supply principals with narrow scopes to the real HTTP handlers without running an auth server
        const auth = Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: ({ headers }) =>
            !headers.authorization
              ? Effect.fail(new Auth.ServerAuthMissingCredentialError())
              : Effect.succeed({
                  sessionId: AuthSessionId.make("test"),
                  subject: "test",
                  method: "bearer-access-token" as const,
                  scopes:
                    headers.authorization === "reader"
                      ? ["orchestration:read"]
                      : ["orchestration:read", "orchestration:operate"],
                }),
        });
        const { handler, dispose } = HttpRouter.toWebHandler(
          decisionRoutes.pipe(
            Layer.provide(deps),
            Layer.provide(Layer.succeed(SqlClient.SqlClient, sql)),
            Layer.provideMerge(auth),
          ),
          { disableLogger: true },
        );
        yield* Effect.addFinalizer(() => Effect.promise(dispose));
        const request = (path: string, authorization: string, body?: string) =>
          Effect.promise(() =>
            handler(
              new Request("http://localhost/api/mattr/decisions" + path, {
                headers: { authorization, "content-type": "application/json" },
                ...(body ? { method: "POST", body } : {}),
              }),
            ),
          );
        expect((yield* request("/events", "")).status).toBe(401);
        expect((yield* request("/test/actions", "reader", "{}")).status).toBe(403);
        expect((yield* request("/test/actions", "operator", '{"action":"approve"}')).status).toBe(
          400,
        );
        const events = yield* request("/events", "reader");
        expect(events.headers.get("content-type")).toContain("text/event-stream");
        const reader = events.body!.getReader();
        const chunk = yield* Effect.promise(() => reader.read());
        expect(new TextDecoder().decode(chunk.value)).toMatch(/^data: [0-9]+/);
        yield* Effect.promise(() => reader.cancel());
        const response = yield* request("", "reader");
        expect(yield* Effect.promise(() => response.json())).toMatchObject({
          decisions: [
            {
              allowedActions: ["open"],
              visualCategory: "code",
              meta: { providerDriver: "codex" },
              diffSummary: {
                totalFiles: 1,
                totalAdditions: 1,
                totalDeletions: 1,
                files: [{ path: "src/app.ts", additions: 1, deletions: 1 }],
                previewPath: "src/app.ts",
                previewLines: ["-const n = 1;", "+const n = 2;"],
              },
            },
          ],
        });
        yield* Effect.promise(dispose);
        const reply = {
          action: "reply",
          optionIds: ["yes"],
          revision: item.revision,
          actionId: "1",
        } as const;
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* sql`INSERT INTO matter_decision_state(id,revision,until_ms) VALUES('expired','old',0)`;
            // Saved in a shape this version can't read: skipped, and every other card still loads.
            yield* sql`INSERT INTO matter_decision_extractions VALUES('chat','older','older',1,'{"kind":"retired"}')`;
            const [inbox, settings] = yield* start;
            expect(yield* sql`SELECT * FROM matter_decision_state`).toEqual([]);
            const changed = yield* inbox.changes.pipe(
              Stream.drop(1),
              Stream.runHead,
              Effect.forkScoped({ startImmediately: true }),
            );
            yield* settings.updateSettings({ decisionInboxEnabled: false });
            yield* Fiber.join(changed);
            expect((yield* inbox.read).decisions).toEqual([]);
            expect(yield* inbox.act(item.id, reply)).toBe(false);
            yield* settings.updateSettings({
              decisionInboxEnabled: true,
              decisionInboxProseExtractionEnabled: false,
            });
            expect((yield* inbox.read).decisions).toEqual([]);
            expect(yield* inbox.act(item.id, reply)).toBe(false);
            yield* settings.updateSettings({ decisionInboxProseExtractionEnabled: true });
            yield* inbox.act(item.id, {
              action: "snooze",
              revision: item.revision,
              actionId: "expire",
            });
            yield* TestClock.adjust("1 hour");
            expect(yield* sql`SELECT * FROM matter_decision_state`).toEqual([]);
            expect(yield* sql`SELECT sequence FROM matter_decision_cursor`).toEqual([
              { sequence: 17 },
            ]);
            for (const action of ["snooze", "unsnooze", "dismiss", "restore"] as const)
              expect(
                yield* inbox.act(item.id, { action, revision: item.revision, actionId: action }),
              ).toBe(true);
            expect(yield* inbox.act(item.id, reply)).toBe(true);
            expect(yield* inbox.act(item.id, { ...reply, actionId: "other" })).toBe(false);
            const pendingId = (yield* inbox.read).decisions[0]!.pendingDispatch!.id;
            expect(
              yield* inbox.act(item.id, {
                action: "undo",
                revision: item.revision,
                actionId: "2",
                pendingId,
              }),
            ).toBe(true);
            yield* TestClock.adjust("6 seconds");
            expect(sent).toEqual([]);
            expect(yield* inbox.act(item.id, { ...reply, actionId: "3" })).toBe(true);
          }),
        );
        const [inbox] = yield* start;
        yield* TestClock.adjust(4999);
        expect(sent).toEqual([]);
        yield* TestClock.adjust(1);
        expect(sent).toEqual(["Retry once"]);
        expect((yield* inbox.read).decisions[0]?.failedDraft).toBe("Retry once");
        for (const action of ["snooze", "unsnooze", "snooze"] as const) {
          expect(
            yield* inbox.act(item.id, { action, revision: item.revision, actionId: action }),
          ).toBe(true);
          if (action === "unsnooze")
            expect((yield* inbox.read).decisions[0]?.failedDraft).toBe("Retry once");
        }
        yield* TestClock.adjust("1 hour");
        expect((yield* inbox.read).decisions[0]?.failedDraft).toBe("Retry once");
        expect(yield* sql`SELECT until_ms FROM matter_decision_state`).toEqual([
          { until_ms: null },
        ]);
        expect(yield* inbox.act(item.id, { ...reply, actionId: "4" })).toBe(true);
        const pendingId = (yield* inbox.read).decisions[0]!.pendingDispatch!.id;
        expect(
          yield* inbox.act(item.id, {
            action: "send_now",
            revision: item.revision,
            actionId: "5",
            pendingId,
          }),
        ).toBe(true);
        yield* TestClock.adjust(1);
        expect(sent).toHaveLength(2);
        yield* inbox.act(item.id, { ...reply, actionId: "6" });
        yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='3' WHERE thread_id='chat'`;
        yield* TestClock.adjust(5000);
        expect(sent).toHaveLength(2);
        expect((yield* inbox.read).decisions).toEqual([]);
        expect(modelCalls()).toBe(0);
      }),
  );
});

it.layer(Sqlite.layerMemory)("structured query", (it) => {
  it.effect(
    "uses indexed item and run lookups across all six branches and ignores superseded failures",
    () =>
      Effect.gen(function* () {
        const { sql } = yield* seed;
        const plan = yield* sql<{ detail: string }>`EXPLAIN QUERY PLAN ${structuredQuery(sql)}`;
        const details = plan.map((row) => row.detail);
        expect(
          details.filter((line) =>
            /\bSCAN (?:i|r|later|x|orchestration_v2_projection_(?:turn_items|runs))\b/i.test(line),
          ),
        ).toEqual([]);
        yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
        VALUES ('approval','chat','node','approval','pending','1','{}'),('question','chat','node','user_input','pending','1','{}')`;
        yield* sql`UPDATE orchestration_v2_projection_runs SET status='waiting'`;
        yield* sql`INSERT INTO orchestration_v2_projection_plans VALUES ('plan','chat','run','node','proposed_plan','active','{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json) VALUES
        ('secret','chat','run',2,'secret_request','waiting','2','{}'),
        ('link','chat','run',3,'link_request','waiting','2','{}'),
        ('proposal','chat','run',4,'proposed_plan','completed','2','{"planId":"plan"}')`;
        yield* sql`INSERT INTO matter_orchestrator_threads VALUES ('chat',1)`;
        yield* sql`INSERT INTO matter_orchestrator_asks VALUES ('chat','ask','waiting_on_user','2','note')`;
        yield* sql`UPDATE orchestration_v2_projection_threads SET payload_json=json_object('pullRequests',json_array(json_object('number',42,'source','manual','snapshot',json_object('state','merged','mergedAt',datetime('now')))))`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
        VALUES ('failure','chat',2,'codex','failed','2','3','{"userMessageId":"failed"}')`;
        const fixture = makeThread(thread, yield* DateTime.now);
        const read = structuredDecisions(sql, () => Effect.succeed(new Map([[thread, fixture]])));
        expect((yield* read).map((d) => [d.source.kind, d.sourceAnchor]).sort()).toEqual([
          ["approval", "approval"],
          ["failed_run", "failed"],
          ["link_request", "link"],
          ["merge_settle", "42"],
          ["orchestrate_wait", "ask"],
          ["proposed_plan", "proposal"],
          ["secret_request", "secret"],
          ["user_input", "question"],
        ]);
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
        VALUES ('new','chat',3,'codex','completed','4','{}')`;
        expect((yield* read).map((d) => d.source.kind).sort()).toEqual([
          "approval",
          "merge_settle",
          "orchestrate_wait",
          "secret_request",
          "user_input",
        ]);
      }),
  );
});

it.layer(Sqlite.layerMemory)("structured user_input options", (it) => {
  it.effect(
    "strips (Recommended) from user_input option labels while preserving exact replyText",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE matter_orchestrator_threads(thread_id TEXT,enabled INTEGER)`;
        yield* sql`CREATE TABLE matter_orchestrator_asks(thread_id TEXT,message_id TEXT,state TEXT,updated_at TEXT,note TEXT)`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads(thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
 VALUES ('chat','project','A','codex','default','default','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z','{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs(run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
 VALUES ('run','chat',1,'codex','waiting','2026-01-01T00:00:00.000Z',NULL,'{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_nodes(node_id,thread_id,run_id,root_node_id,kind,status,payload_json)
 VALUES ('node','chat','run','node','provider_turn','running','{}')`;
        yield* sql`INSERT INTO orchestration_v2_projection_runtime_requests(runtime_request_id,thread_id,node_id,kind,status,created_at,payload_json)
 VALUES ('req-1','chat','node','user_input','pending','2026-01-01T00:00:00.000Z','{"responseCapability":{"type":"live"}}')`;
        const turnItemPayload = JSON.stringify({
          id: "item-1",
          threadId: "chat",
          nodeId: "node",
          runId: "run",
          providerThreadId: null,
          providerTurnId: null,
          nativeItemRef: null,
          parentItemId: null,
          ordinal: 1,
          status: "waiting",
          title: null,
          startedAt: "2026-01-01T00:00:00.000Z",
          completedAt: null,
          updatedAt: "2026-01-01T00:00:00.000Z",
          type: "user_input_request",
          requestId: "req-1",
          questions: [
            {
              id: "q-1",
              header: "Validation",
              question: "Which validation mode should we use?",
              options: [
                { label: "Strict schemas (Recommended)", description: "Validate every field" },
                { label: "(Recommended) Fast path", description: "Skip optional checks" },
                { label: "UI flexibility", description: "Allow extra fields" },
                {
                  label: "Balanced (recommended)",
                  value: "balanced_v1",
                  description: "Explicit provider value",
                },
              ],
            },
          ],
        });
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items(turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
 VALUES ('item-1','chat','run',1,'user_input_request','waiting','2026-01-01T00:00:00.000Z',${turnItemPayload})`;
        const stubThread = {
          id: thread,
          projectId: ProjectId.make("project"),
          deletedAt: null,
          archivedAt: null,
          settledOverride: null,
          lineage: { kind: "root", rootThreadId: thread },
        } as unknown as OrchestrationV2AppThread;
        const decisions = yield* structuredDecisions(sql, () =>
          Effect.succeed(new Map([[thread, stubThread]])),
        );
        expect(decisions).toHaveLength(1);
        expect(decisions[0]?.options).toEqual([
          {
            id: "0",
            label: "Strict schemas",
            replyText: "Strict schemas (Recommended)",
            recommended: true,
          },
          {
            id: "1",
            label: "Fast path",
            replyText: "(Recommended) Fast path",
            recommended: true,
          },
          {
            id: "2",
            label: "UI flexibility",
            replyText: "UI flexibility",
          },
          {
            id: "3",
            label: "Balanced",
            replyText: "balanced_v1",
            recommended: true,
          },
        ]);
      }),
  );
});
