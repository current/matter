import {
  openingArrival,
  rememberSendingPane,
  scrollArrival,
  transcriptScrollRows,
  unreadRow,
} from "./chatScrollRows";
import {
  MessageId,
  NodeId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { buildThreadFeed } from "@t3tools/client-runtime/work-log/thread-feed";
import { chatArtifactsByRun } from "./chatArtifactRows";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  arrivedRowKeys,
  buildChatRows,
  buildChatTranscriptRows,
  lowRowHeight,
  openingFirstIndex,
  reactionMessageId,
  reuseChatRows,
  sentSpacing,
  type ChatPendingMessage,
  type ChatRowOptions,
} from "./chatTranscriptRows";

const threadId = ThreadId.make("thread");
const runId = RunId.make("run");

function base(id: string, second: number) {
  const at = DateTime.makeUnsafe(`2026-12-02T10:00:${String(second).padStart(2, "0")}.000Z`);
  return {
    id: TurnItemId.make(id),
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: second,
    status: "completed" as const,
    title: null,
    startedAt: at,
    completedAt: at,
    updatedAt: at,
  };
}

const user = (
  id: string,
  second: number,
): Extract<OrchestrationV2TurnItem, { type: "user_message" }> => ({
  ...base(id, second),
  type: "user_message",
  messageId: MessageId.make(`m-${id}`),
  createdBy: "user",
  creationSource: "mobile",
  inputIntent: "turn_start",
  text: `Prompt ${id}`,
  attachments: [],
});

const assistant = (
  id: string,
  second: number,
  streaming = false,
  text = `Answer ${id}`,
): Extract<OrchestrationV2TurnItem, { type: "assistant_message" }> => ({
  ...base(id, second),
  type: "assistant_message",
  messageId: MessageId.make(`m-${id}`),
  text,
  streaming,
});

const reasoning = (id: string, second: number, running = false): OrchestrationV2TurnItem => ({
  ...base(id, second),
  status: running ? "running" : "completed",
  type: "reasoning",
  text: "Thinking",
  streaming: false,
});

const command = (id: string, second: number): OrchestrationV2TurnItem => ({
  ...base(id, second),
  type: "command_execution",
  input: "vp check",
  output: "ok",
  exitCode: 0,
});

const entries = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
  items.map((item, position): OrchestrationV2ProjectedTurnItem => ({
    position,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  }));

const idle: ChatRowOptions = {
  hasCard: () => false,
  folds: new Map(),
  working: false,
};
const running: ChatRowOptions = { ...idle, working: true };

describe("buildChatRows", () => {
  it("targets saved local messages only, including file-only replies", () => {
    const rows = entries([
      user("u", 0),
      assistant("a", 1),
      {
        ...assistant("file", 2, false, ""),
        attachments: [
          { type: "image", id: "img", name: "map.png", mimeType: "image/png", sizeBytes: 12 },
        ],
      },
      assistant("stream", 3, true),
      { ...assistant("work", 4), phase: "commentary" },
      { ...assistant("nested", 5), parentItemId: TurnItemId.make("parent") },
      { ...user("automatic", 6), createdBy: "system" },
      {
        ...user("scheduled-task", 7),
        messageId: MessageId.make("scheduled-task-message:id:1:manual"),
      },
      command("command", 8),
    ]);
    expect(rows.map((row) => reactionMessageId(row, threadId))).toEqual([
      "m-u",
      "m-a",
      "m-file",
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(reactionMessageId({ ...rows[0]!, memoryUpkeep: true }, threadId)).toBeNull();
    expect(reactionMessageId({ ...rows[0]!, visibility: "inherited" }, threadId)).toBeNull();
    expect(reactionMessageId(rows[0]!, "different")).toBeNull();
  });

  it("groups consecutive outgoing bubbles across delivery and steering, but not across replies or pauses", () => {
    const first = user("u", 0);
    const follow = { ...user("s", 1), inputIntent: "steer" as const };
    const pending = {
      messageId: follow.messageId,
      text: follow.text,
      context: undefined,
      attachmentCount: 0,
      createdAtMs: DateTime.toEpochMillis(follow.updatedAt),
      acknowledged: false,
      queued: true,
    };
    for (const rows of [
      buildChatRows(entries([first]), [pending], running),
      buildChatRows(entries([first, follow]), [], running),
    ]) {
      for (const bot of [false, true]) {
        expect(sentSpacing(rows[0], bot).paddingBottom + sentSpacing(rows[1], bot).paddingTop).toBe(
          4,
        );
      }
    }
    const later = DateTime.add(follow.updatedAt, { minutes: 5 });
    for (const items of [
      [first, assistant("answer", 1), user("next", 2)],
      [first, { ...follow, startedAt: later, updatedAt: later, completedAt: later }],
      [first, { ...follow, createdBy: "agent" as const }],
    ]) {
      const rows = buildChatRows(entries(items), [], idle);
      expect(rows.at(-1)?.lead).toBeGreaterThan(0);
    }
  });

  it("spaces rows by what stands above them, never by what comes after", () => {
    const items = [user("one", 0), assistant("first", 1), user("two", 2), assistant("second", 3)];
    const leads = (count: number) =>
      buildChatRows(entries(items.slice(0, count)), [], running).map((row) => [row.key, row.lead]);
    const all = leads(items.length);
    for (let count = 1; count < items.length; count += 1) {
      expect(leads(count)).toEqual(all.slice(0, count));
    }
  });

  it("puts a steer's receipt only under the newest message", () => {
    const steer = (id: string, second: number): OrchestrationV2TurnItem => ({
      ...user(id, second),
      inputIntent: "steer",
    });
    const steers = (rows: ReturnType<typeof buildChatRows>) =>
      rows.flatMap((row) => (row.kind === "user" ? [row.steer] : []));
    const fellThrough: OrchestrationV2TurnItem = {
      ...user("late", 4),
      inputIntent: "queued_turn",
      steerUnread: true,
    };
    expect(
      steers(buildChatRows(entries([user("u", 0), steer("s1", 1), steer("s2", 2)]), [], running)),
    ).toEqual([null, "earlier", { kind: "delivered" }]);
    expect(steers(buildChatRows(entries([steer("s", 1), fellThrough]), [], idle))).toEqual([
      "earlier",
      { kind: "sent-next" },
    ]);
    expect(steers(buildChatRows(entries([fellThrough, user("u", 5)]), [], idle))).toEqual([
      null,
      null,
    ]);
  });

  it("leaves an answer to its question's row, unless it started a turn of its own", () => {
    const requestId = RuntimeRequestId.make("ask");
    const question: OrchestrationV2TurnItem = {
      ...base("q", 1),
      type: "user_input_request",
      requestId,
      questions: [],
      questionAnswer: { requestId, answers: { db: "Postgres" }, attachmentsByQuestionId: {} },
    };
    const answer = { ...user("a", 2), messageId: MessageId.make("async-answer:ask") };
    const shown = (item: OrchestrationV2TurnItem) =>
      buildChatRows(entries([user("u", 0), question, item, assistant("r", 3)]), [], {
        ...idle,
        hasCard: (type) => type === "user_input_request",
      }).map((row) => row.key);
    expect(shown(answer)).toEqual(["msg:m-u", "item:q", "item:r"]);
    expect(shown({ ...answer, runId: RunId.make("next") })).toContain("msg:async-answer:ask");
  });

  it("folds a settled turn's work into one line that spans the whole turn", () => {
    const rows = buildChatRows(
      entries([user("u", 0), reasoning("r", 1), command("c", 9), assistant("a", 10)]),
      [],
      idle,
    );
    expect(rows.map((row) => row.kind)).toEqual(["user", "work-group", "assistant"]);
    const group = rows[1]!;
    if (group.kind !== "work-group") throw new Error("expected a group");
    expect(group.group).toMatchObject({ key: "work:r", count: 2, live: false, open: false });
    expect(group.group).toMatchObject({ label: "worked", tally: { steps: 2 } });
    expect(group.group.endedAtMs - group.group.startedAtMs).toBe(10_000);
  });

  it("counts the time a group's approval waited on the reader apart from its work", () => {
    const asked: OrchestrationV2TurnItem = {
      ...base("ask", 3),
      type: "approval_request",
      requestId: RuntimeRequestId.make("ask"),
      requestKind: "command",
      prompt: "Deploy?",
      completedAt: base("ask", 8).startedAt,
    };
    const rows = buildChatRows(
      entries([user("u", 0), reasoning("r", 1), asked, command("c", 9), assistant("a", 10)]),
      [],
      idle,
    );
    expect(rows.flatMap((row) => (row.kind === "work-group" ? [row.group.waitedMs] : []))).toEqual([
      5_000,
    ]);
  });

  it("counts a running turn's settled steps on one folded line, and keeps a reader's fold", () => {
    const first = [user("u", 0), reasoning("r", 1, true)];
    // The status line already shows the step that runs.
    expect(buildChatRows(entries(first), [], running).map((row) => row.kind)).toEqual(["user"]);

    const items = entries([...first, command("c", 2)]);
    const working = buildChatRows(items, [], running);
    expect(working.map((row) => row.kind)).toEqual(["user", "work-group"]);
    expect(working.at(-1)).toMatchObject({ group: { live: true, tally: { steps: 1 } } });

    const opened = buildChatRows(items, [], { ...running, folds: new Map([["work:r", true]]) });
    expect(opened.map((row) => row.kind)).toEqual(["user", "work-group", "work", "work"]);
    expect(opened.at(-1)).toMatchObject({ kind: "work", last: true, groupKey: "work:r" });
  });

  it("keeps a working subagent's newest steps under the line that counts the rest", () => {
    const steps = ["c1", "c2", "c3", "c4"].map((id, index) => command(id, index + 1));
    const tail = { ...running, openTail: 2 };
    const rows = buildChatRows(entries([user("u", 0), ...steps]), [], tail);
    expect(rows.map((row) => row.key)).toEqual(["msg:m-u", "work:c1", "item:c3", "item:c4"]);
    expect(rows[1]).toMatchObject({ group: { open: false, tally: { steps: 2 } } });

    // With no more than those, no line stands over them; a finished turn folds them all.
    const few = entries([user("u", 0), ...steps.slice(0, 2)]);
    expect(buildChatRows(few, [], tail).map((row) => row.key)).toEqual([
      "msg:m-u",
      "item:c1",
      "item:c2",
    ]);
    expect(buildChatRows(few, [], { ...idle, openTail: 2 }).map((row) => row.key)).toEqual([
      "msg:m-u",
      "work:c1",
    ]);

    // The reader's unfold grows the older steps in; the next step joins as any live row does.
    const opened = buildChatRows(entries([user("u", 0), ...steps]), [], {
      ...tail,
      folds: new Map([["work:c1", true]]),
    });
    expect([...arrivedRowKeys(rows, opened, new Set(), Number.MAX_SAFE_INTEGER)]).toEqual([
      "item:c1",
      "item:c2",
    ]);
  });

  it("leaves a settled turn's answer, and folds the replies before it with their steps", () => {
    const turn = [
      user("u", 0),
      reasoning("r1", 1),
      assistant("a1", 2, false, "Looking at the build now."),
      { ...command("c1", 3), status: "failed" as const },
      assistant("a2", 4, false, "The build passes."),
    ];
    const idleRows = buildChatTranscriptRows(entries(turn), [], idle);
    expect(idleRows.rows.map((row) => row.key)).toEqual(["msg:m-u", "work:r1", "item:a2"]);
    expect(idleRows.folded).toEqual(new Map([["m-a1", "work:r1"]]));

    const opened = buildChatRows(entries(turn), [], {
      ...idle,
      folds: new Map([["work:r1", true]]),
    });
    expect(opened.map((row) => [row.kind, row.key])).toEqual([
      ["user", "msg:m-u"],
      ["work-group", "work:r1"],
      ["work", "item:r1"],
      ["assistant", "item:a1"],
      ["work", "item:c1"],
      ["assistant", "item:a2"],
    ]);

    // While it runs, each reply stands with the steps around it, and a new message settles it.
    expect(buildChatRows(entries(turn), [], running).map((row) => row.key)).toEqual([
      "msg:m-u",
      "work:r1",
      "item:a1",
      "work:c1",
      "item:a2",
    ]);
    // Ended with no room above to take the fold, its steps stay as they ran until a new message.
    const held = { ...idle, holdsSteps: true };
    const heldRows = buildChatRows(entries(turn), [], held);
    expect(heldRows.map((row) => row.key)).toEqual([
      "msg:m-u",
      "work:r1",
      "item:a1",
      "work:c1",
      "item:a2",
    ]);
    expect(heldRows.at(-1)).toMatchObject({ final: true });
    const sent = {
      messageId: "m-sent",
      text: "Next",
      context: undefined,
      attachmentCount: 0,
      createdAtMs: 5_000,
      acknowledged: false,
      queued: false,
    };
    expect(buildChatRows(entries(turn), [sent], held).map((row) => row.key)).toEqual([
      "msg:m-u",
      "work:r1",
      "item:a2",
      "msg:m-sent",
    ]);

    const next = { ...user("next", 5), runId: RunId.make("next") };
    expect(buildChatRows(entries([...turn, next]), [], running).map((row) => row.key)).toEqual([
      "msg:m-u",
      "work:r1",
      "item:a2",
      "msg:m-next",
    ]);
  });

  it("folds a wake into the turn that launched its subagent, and counts what it reports", () => {
    const child = ThreadId.make("child");
    const wake = { runId: RunId.make("wake") };
    const launched: OrchestrationV2TurnItem = {
      ...base("s", 2),
      type: "subagent",
      subagentId: NodeId.make("task"),
      origin: "app_owned",
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      childThreadId: child,
      prompt: "Review it",
      result: null,
    };
    const finished: OrchestrationV2TurnItem = {
      ...base("n", 20),
      ...wake,
      type: "notification",
      source: { kind: "subagent", childThreadId: child },
      outcome: "failed",
      summary: "Review failed",
    };
    const options: ChatRowOptions = {
      ...idle,
      hasCard: (type) => type === "subagent" || type === "notification",
    };
    const rows = buildChatRows(
      entries([
        user("u", 0),
        reasoning("r", 1),
        launched,
        assistant("a1", 3, false, "Waiting for the review."),
        finished,
        { ...assistant("a2", 24, false, "The review failed."), ...wake },
      ]),
      [],
      options,
    );
    expect(rows.map((row) => row.key)).toEqual(["msg:m-u", "work:r", "item:a2"]);
    expect(rows[1]).toMatchObject({
      group: { waitedMs: 17_000, tally: { agentsFailed: 1, agentsFinished: 0 } },
    });
    // A notice with nothing to fold beside it keeps its own row, in place of an empty gap.
    expect(
      buildChatRows(
        entries([user("u", 0), assistant("a1", 3), finished, { ...assistant("a2", 24), ...wake }]),
        [],
        options,
      ).map((row) => row.key),
    ).toEqual(["msg:m-u", "item:a1", "item:n", "item:a2"]);
  });

  it("times the work after a steer apart, and says who stopped a turn once another starts", () => {
    const steer = { ...user("s", 10), inputIntent: "steer" as const };
    const stopped: OrchestrationV2TurnItem = {
      ...base("stop", 20),
      type: "run_interrupt_result",
      message: "Stopped",
    };
    const labels = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
      buildChatRows(entries(items), [], idle).flatMap((row) =>
        row.kind === "work-group" ? [row.group.label] : [],
      );
    const turn = [user("u", 0), reasoning("r", 1), steer, command("c", 12)];
    expect(labels([...turn, assistant("a", 14)])).toEqual(["worked", "continued"]);
    expect(labels([...turn, stopped])).toEqual([undefined, undefined]);
    expect(labels([...turn, stopped, { ...user("u2", 30), runId: RunId.make("2") }])).toEqual([
      "stopped",
      "continued",
    ]);
  });

  it("folds a group once a reply follows it, and every group as the turn ends", () => {
    const steps = [user("u", 0), reasoning("r1", 1), assistant("a1", 2), command("c2", 3)];
    const groups = (items: ReadonlyArray<OrchestrationV2TurnItem>, options: ChatRowOptions) =>
      buildChatRows(entries(items), [], options).flatMap((row) =>
        row.kind === "work-group" ? [[row.key, row.group.open] as const] : [],
      );
    expect(groups(steps, running)).toEqual([
      ["work:r1", false],
      ["work:c2", false],
    ]);
    expect(groups([...steps, assistant("a2", 4, true)], running)).toEqual([
      ["work:r1", false],
      ["work:c2", false],
    ]);
    expect(groups(steps, idle)).toEqual([["work:r1", false]]);
  });

  it("keeps the trailing group live between steps while the thread works", () => {
    const items = entries([user("u", 0), reasoning("r", 1), command("c", 2)]);
    const [, between] = buildChatRows(items, [], running);
    expect(between).toMatchObject({ kind: "work-group", group: { live: true } });
    const [, done] = buildChatRows(items, [], idle);
    expect(done).toMatchObject({ kind: "work-group", group: { live: false } });
  });

  it("marks only each finished turn's last reply final", () => {
    const rows = buildChatRows(
      entries([
        user("u1", 0),
        assistant("a1", 1),
        command("c1", 2),
        {
          ...assistant("file", 3, false, ""),
          attachments: [
            {
              type: "file",
              id: "report",
              name: "report.pdf",
              mimeType: "application/pdf",
              sizeBytes: 2048,
            },
          ],
        },
        assistant("a2", 4),
        user("u2", 5),
        assistant("a3", 6, true),
      ]),
      [],
      running,
    );
    const finals = rows.flatMap((row) =>
      row.kind === "assistant" ? [[row.item.id, row.final] as const] : [],
    );
    expect(finals).toEqual([
      ["file", false],
      ["a2", true],
      ["a3", false],
    ]);
  });

  it("draws an outbox message once, under the key its delivered row keeps", () => {
    const pending: ChatPendingMessage[] = [
      {
        messageId: "m-u",
        text: "Prompt u",
        context: undefined,
        attachmentCount: 0,
        createdAtMs: 0,
        acknowledged: false,
        queued: false,
      },
      {
        messageId: "m-next",
        text: "Next",
        context: undefined,
        attachmentCount: 1,
        createdAtMs: 1,
        acknowledged: false,
        queued: false,
      },
    ];
    const rows = buildChatRows(entries([user("u", 0), assistant("a", 1)]), pending, idle);
    expect(rows.map((row) => row.key)).toEqual(["msg:m-u", "item:a", "msg:m-next"]);
    expect(rows.at(-1)?.kind).toBe("pending");
  });

  it("with work details hidden, leaves out the headers a reply or the status line unfolds", () => {
    const hide = { ...idle, hideWork: true };
    const build = (items: ReadonlyArray<OrchestrationV2TurnItem>, options: ChatRowOptions) =>
      buildChatTranscriptRows(entries(items), [], options);
    const turn = [user("u", 0), reasoning("r", 1), assistant("a", 2), command("c", 3)];

    // A turn with a reply hides all its work, before and after the reply, and the reply owns it.
    const finished = build(turn, hide);
    expect(finished.rows.map((row) => row.key)).toEqual(["msg:m-u", "item:a"]);
    expect(finished.rows[1]).toMatchObject({ groups: [{ key: "work:r", count: 2 }] });
    expect([...finished.hidden]).toEqual(["work:r"]);

    // While the turn runs, each reply owns the work that led to it, not its earlier work.
    const two = build(
      [
        user("u", 0),
        reasoning("r1", 1),
        assistant("a1", 2),
        reasoning("r2", 3),
        assistant("a2", 4),
      ],
      { ...hide, working: true },
    );
    expect(
      two.rows.map((row) => (row.kind === "assistant" ? row.groups.map((g) => g.key) : [])),
    ).toEqual([[], ["work:r1"], ["work:r2"]]);

    // A turn with no reply keeps its header, so its work stays reachable.
    const silent = build([user("u", 0), reasoning("r", 1)], hide);
    expect(silent.rows.map((row) => row.kind)).toEqual(["user", "work-group"]);

    // An unfolded group shows with its header, so the reply or the header can fold it again.
    const opened = build(turn, { ...hide, folds: new Map([["work:r", true]]) });
    expect(opened.rows.map((row) => row.kind)).toEqual([
      "user",
      "work-group",
      "work",
      "assistant",
      "work",
    ]);

    // The live group starts folded with no header: the status line stands in for it.
    const live = build(turn, { ...hide, working: true });
    expect(live.rows.map((row) => row.key)).toEqual(["msg:m-u", "item:a"]);
    expect(live.live).toMatchObject({ key: "work:c", open: false });
  });

  it("grows a hidden group's header in with its steps", () => {
    const items = entries([user("u", 0), reasoning("r", 1), assistant("a", 2)]);
    const hide = { ...idle, hideWork: true };
    const folded = buildChatTranscriptRows(items, [], hide);
    const unfolded = buildChatRows(items, [], { ...hide, folds: new Map([["work:r", true]]) });
    const reopened = Date.parse("2026-12-02T11:00:00.000Z");
    expect([...arrivedRowKeys(folded.rows, unfolded, new Set(), reopened, folded.hidden)]).toEqual([
      "work:r",
      "item:r",
    ]);
  });

  it("shows runless reminders alone and between hidden steps without promoting other notices", () => {
    const notice = {
      ...base("matter-reminder-1", 3),
      runId: null,
      type: "system_notice",
      level: "info",
      message: "**Call** José 🔔\n[Notes](https://example.org)",
    } as const;
    const reminder = { ...notice, reminderDueAt: "2026-12-02T09:00:00.000Z" };
    const options: ChatRowOptions = {
      ...idle,
      hideWork: true,
      hasCard: (type) => type === "system_notice",
    };
    for (const reminderDueAt of ["2027-02-29T00:00:00.000Z", "2027-03-14T02:30:00"]) {
      expect(buildChatRows(entries([{ ...reminder, reminderDueAt }]), [], options)).toEqual([]);
    }
    expect(buildChatRows(entries([reminder]), [], options)).toMatchObject([
      { kind: "card", entry: { item: reminder } },
    ]);
    const rows = buildChatRows(
      entries([
        user("u", 0),
        command("c", 1),
        { ...notice, id: TurnItemId.make("ordinary") },
        reasoning("r", 2),
        reminder,
        assistant("a", 4),
      ]),
      [],
      options,
    );
    expect(rows.map((row) => row.key)).toEqual(["msg:m-u", "item:matter-reminder-1", "item:a"]);
    expect(rows.at(-1)).toMatchObject({ final: true, groups: [{ key: "work:c", count: 2 }] });
    expect(buildChatRows(entries([notice, { ...reminder, runId }]), [], options)).toEqual([]);
  });

  it("draws a registered card in place of the message row", () => {
    const rows = buildChatRows(entries([user("u", 0), assistant("a", 1)]), [], {
      ...idle,
      hasCard: (type) => type === "assistant_message",
    });
    expect(rows.map((row) => row.kind)).toEqual(["user", "card"]);
  });
});

describe("reuseChatRows", () => {
  const items = entries([user("u", 0), reasoning("r", 1), command("c", 2), assistant("a", 3)]);
  const waiting: ChatPendingMessage = {
    messageId: "m-next",
    text: "Next",
    context: undefined,
    attachmentCount: 0,
    createdAtMs: 0,
    acknowledged: false,
    queued: false,
  };

  it("hands back the same array when a render changes no row", () => {
    const first = buildChatRows(items, [waiting], idle);
    const again = buildChatRows(items, [{ ...waiting }], idle);
    expect(again).not.toBe(first);
    expect(reuseChatRows(first, again)).toBe(first);
  });

  it("keeps the rows that held still when one changes", () => {
    const first = buildChatRows(items, [], idle);
    const opened = reuseChatRows(
      first,
      buildChatRows(items, [], { ...idle, folds: new Map([["work:r", true]]) }),
    );
    expect(opened).not.toBe(first);
    expect(opened[0]).toBe(first[0]);
    expect(opened[1]).not.toBe(first[1]);
    expect(opened.at(-1)).toBe(first.at(-1));
  });
});

describe("arrivedRowKeys", () => {
  // A few seconds after the newest row: everything arrives live.
  const live = Date.parse("2026-12-02T10:00:05.000Z");
  const first = buildChatRows(entries([user("u", 0), assistant("a", 1)]), [], idle);
  const later = buildChatRows(
    entries([user("u", 0), assistant("a", 1), user("u2", 2), assistant("a2", 3)]),
    [],
    idle,
  );

  it("counts nothing from the first load", () => {
    expect(arrivedRowKeys([], first, new Set(), live).size).toBe(0);
  });

  it("marks rows that come in at the end, and keeps them marked", () => {
    const arrived = arrivedRowKeys(first, later, new Set(), live);
    expect([...arrived]).toEqual(["msg:m-u2", "item:a2"]);
    expect(arrivedRowKeys(later, later, arrived, live)).toBe(arrived);
  });

  it("marks a row that comes in between rows already shown", () => {
    const between = buildChatRows(
      entries([user("u", 0), user("u1", 1), assistant("a", 2)]),
      [],
      idle,
    );
    expect([...arrivedRowKeys(first, between, new Set(), live)]).toEqual(["msg:m-u1"]);
  });

  it("forgets what arrived when another chat's rows replace them", () => {
    const other = buildChatRows(entries([user("o", 0), assistant("oa", 1)]), [], idle);
    const arrived = arrivedRowKeys(first, later, new Set(), live);
    expect(arrivedRowKeys(later, other, arrived, live).size).toBe(0);
  });

  it("marks a message sent into an empty chat, but not one the chat opened with", () => {
    const sent = buildChatRows(
      [],
      [
        {
          messageId: "m-first",
          text: "First",
          context: undefined,
          attachmentCount: 0,
          createdAtMs: 0,
          acknowledged: false,
          queued: false,
        },
      ],
      idle,
    );
    expect([...arrivedRowKeys([], sent, new Set(), live)]).toEqual(["msg:m-first"]);
    expect(arrivedRowKeys(sent, sent, new Set(), live).size).toBe(0);
  });

  it("leaves history paged in above at rest", () => {
    const paged = buildChatRows(
      entries([user("u0", 0), assistant("a0", 0), user("u", 1), assistant("a", 2)]),
      [],
      idle,
    );
    expect(arrivedRowKeys(first, paged, new Set(), live).size).toBe(0);
  });

  it("draws rows a sync brings in place, but still grows a message the reader sends", () => {
    const reopened = Date.parse("2026-12-02T11:00:00.000Z");
    expect(arrivedRowKeys(first, later, new Set(), reopened).size).toBe(0);
    const sent = buildChatRows(
      entries([user("u", 0), assistant("a", 1)]),
      [
        {
          messageId: "m-next",
          text: "Next",
          context: undefined,
          attachmentCount: 0,
          createdAtMs: 0,
          acknowledged: false,
          queued: false,
        },
      ],
      idle,
    );
    expect([...arrivedRowKeys(first, sent, new Set(), reopened)]).toEqual(["msg:m-next"]);
  });

  it("grows the steps of a group the reader unfolds, however old they are", () => {
    const items = entries([user("u", 0), reasoning("r", 1), command("c", 2), assistant("a", 3)]);
    const folded = buildChatRows(items, [], idle);
    const unfolded = buildChatRows(items, [], { ...idle, folds: new Map([["work:r", true]]) });
    const reopened = Date.parse("2026-12-02T11:00:00.000Z");
    expect([...arrivedRowKeys(folded, unfolded, new Set(), reopened)]).toEqual([
      "item:r",
      "item:c",
    ]);
  });

  it("draws steps a sync adds to an open group in place", () => {
    const open = { ...running, folds: new Map([["work:r", true]]) };
    const before = buildChatRows(entries([user("u", 0), reasoning("r", 1, true)]), [], open);
    const after = buildChatRows(
      entries([user("u", 0), reasoning("r", 1), command("c", 2)]),
      [],
      open,
    );
    const reopened = Date.parse("2026-12-02T11:00:00.000Z");
    expect(arrivedRowKeys(before, after, new Set(), reopened).size).toBe(0);
    expect([...arrivedRowKeys(before, after, new Set(), live)]).toEqual(["item:c"]);
  });
});

describe("openingFirstIndex", () => {
  const talk = (turns: number) =>
    buildChatRows(
      entries(
        Array.from({ length: turns }, (_, turn) => [
          user(`u${turn}`, turn * 2),
          assistant(`a${turn}`, turn * 2 + 1),
        ]).flat(),
      ),
      [],
      idle,
    );

  it("opens on the newest rows that fill the page", () => {
    const rows = talk(25);
    const first = openingFirstIndex(rows, 300, 370, 40);
    expect(first).toBeGreaterThan(0);
    const guessed = (from: number) =>
      rows.slice(from).reduce((sum, row) => sum + lowRowHeight(row, 370), 0);
    expect(guessed(first)).toBeGreaterThanOrEqual(300);
    expect(guessed(first + 1)).toBeLessThan(300);
  });

  it("takes every row of a chat shorter than the page", () => {
    expect(openingFirstIndex(talk(2), 874, 370, 40)).toBe(0);
  });

  it("stops at the limit however short the rows are", () => {
    const rows = talk(25);
    expect(openingFirstIndex(rows, 100_000, 370, 40)).toBe(rows.length - 40);
  });

  it("guesses a long message taller in a narrow column", () => {
    const long = buildChatRows(
      entries([user("u", 0), assistant("a", 1, false, "word ".repeat(400))]),
      [],
      idle,
    );
    expect(openingFirstIndex(long, 874, 160, 40)).toBe(1);
    expect(openingFirstIndex(long, 874, 2000, 40)).toBe(0);
  });
});

describe("bot chats", () => {
  const cardTool = (id: string, second: number): OrchestrationV2TurnItem => ({
    ...base(id, second),
    type: "dynamic_tool",
    toolName: "mcp__t3-code__matter_bot_show",
    status: "completed",
    input: {},
    output: { matterCard: { cardId: "mbc_abcdefghijkl", kind: "table", revision: 1 } },
  });
  const bot: ChatRowOptions = {
    ...idle,
    hasCard: (type) => type === "dynamic_tool",
    bot: { phaseOf: (item) => (item.type === "command_execution" ? "running" : "thinking") },
  };

  it("folds each run to an activity line and keeps bot cards as rows", () => {
    const rows = buildChatRows(
      entries([
        user("u", 0),
        reasoning("r", 1),
        command("c", 2),
        cardTool("card", 3),
        command("c2", 4),
        assistant("a", 5),
      ]),
      [],
      bot,
    );
    expect(rows.map((row) => row.kind)).toEqual([
      "user",
      "work-group",
      "card",
      "work-group",
      "assistant",
    ]);
    const line = rows[1]!;
    expect(line.kind === "work-group" && line.group).toMatchObject({
      open: false,
      activity: "running:1",
      failed: 0,
    });
  });

  it("hides the live run's line while folded, and leads each run of replies with the bot", () => {
    const built = buildChatTranscriptRows(
      entries([user("u", 0), assistant("a", 1), assistant("b", 2), command("c", 3)]),
      [],
      { ...bot, working: true },
    );
    expect(built.rows.map((row) => row.kind)).toEqual(["user", "assistant", "assistant"]);
    expect(built.rows.map((row) => (row.kind === "assistant" ? row.botLead : null))).toEqual([
      null,
      true,
      false,
    ]);
    expect(built.live?.key).toBe("work:c");
    expect(built.hidden.has("work:c")).toBe(true);
  });

  it("starts new direct reply groups after cards and time dividers", () => {
    const later = DateTime.makeUnsafe("2026-12-02T10:20:03.000Z");
    const rows = buildChatRows(
      entries([
        assistant("first", 0),
        assistant("second", 1),
        cardTool("card", 2),
        assistant("third", 3),
        { ...assistant("fourth", 4), startedAt: later, updatedAt: later, completedAt: later },
      ]),
      [],
      { ...bot, bot: { direct: true, phaseOf: () => null } },
    );
    expect(rows.map((row) => row.timeDividerMs !== undefined)).toEqual([
      true,
      false,
      false,
      false,
      true,
    ]);
    expect(rows[0]).toMatchObject({ botLead: true, botLast: false });
    expect(rows[1]).toMatchObject({ botLead: false, botLast: true });
    expect(rows[3]).toMatchObject({ afterCard: true, botLead: true, botLast: true });
    expect(rows[4]).toMatchObject({ botLead: true, botLast: true });
  });

  it("keeps direct bot work off the timeline until the reader reveals it from a reply", () => {
    const turn = entries([
      user("u", 0),
      command("c", 1),
      cardTool("card", 2),
      assistant("a", 3),
      reasoning("r", 4, true),
    ]);
    const options = { ...bot, hideWork: true, working: true };
    const built = buildChatTranscriptRows(turn, [], options);
    expect(built.rows.map((row) => row.kind)).toEqual(["user", "card", "assistant"]);
    const reply = built.rows[2];
    expect(reply?.kind === "assistant" && reply.groups.map((group) => group.key)).toEqual([
      "work:c",
      "work:r",
    ]);
    const revealed = buildChatRows(turn, [], { ...options, folds: new Map([["work:c", true]]) });
    expect(revealed.map((row) => row.kind)).toEqual([
      "user",
      "work-group",
      "work",
      "card",
      "assistant",
    ]);
  });

  it("hides direct bot work before the first reply without losing a standalone failure", () => {
    const options = { ...bot, hideWork: true };
    const start = entries([user("u", 0), reasoning("r", 1, true)]);
    expect(buildChatRows(start, [], { ...options, working: true }).map((row) => row.kind)).toEqual([
      "user",
    ]);
    const failed = entries([user("u", 0), { ...command("c", 1), status: "failed" }]);
    expect(buildChatRows(failed, [], options).map((row) => row.kind)).toEqual([
      "user",
      "work-group",
    ]);
  });

  it("leaves coding chats as they were", () => {
    const rows = buildChatRows(entries([user("u", 0), cardTool("card", 1)]), [], {
      ...idle,
      hasCard: (type) => type === "dynamic_tool",
    });
    expect(rows.map((row) => row.kind)).toEqual(["user", "work-group"]);
  });

  it("defers completed work behind a closed group, keeps reuseChatRows stable, and animates loaded steps in", () => {
    const deferredAnchor: OrchestrationV2TurnItem = {
      ...reasoning("r1", 1),
      deferredWork: { cursor: "work-cursor", itemCount: 12, lastOrdinal: 12, deferredTurn: true },
    };
    const cold = entries([user("u", 0), deferredAnchor, assistant("a", 45)]);

    const closed = buildChatRows(cold, [], idle);
    expect(closed.map((row) => row.kind)).toEqual(["user", "work-group", "assistant"]);
    const groupRow = closed[1]!;
    if (groupRow.kind !== "work-group") throw new Error("expected a group");
    expect(groupRow.group).toMatchObject({
      key: "work:r1",
      count: 12,
      live: false,
      open: false,
      deferredWorkItemIds: ["r1"],
    });
    expect(groupRow.group.endedAtMs - groupRow.group.startedAtMs).toBe(45_000);

    // Identical rebuilds reuse the previous row array, including deferredWorkItemIds.
    expect(reuseChatRows(closed, buildChatRows(cold, [], idle))).toBe(closed);
    const hiddenClosed = buildChatRows(cold, [], { ...idle, hideWork: true });
    expect(reuseChatRows(hiddenClosed, buildChatRows(cold, [], { ...idle, hideWork: true }))).toBe(
      hiddenClosed,
    );

    // While expanded and still deferred, no raw anchor work row emits before history loads.
    const loading = buildChatRows(cold, [], { ...idle, folds: new Map([["work:r1", true]]) });
    expect(loading.map((row) => row.kind)).toEqual(["user", "work-group", "assistant"]);
    expect(loading[1]).toMatchObject({
      kind: "work-group",
      group: { open: true, deferredWorkItemIds: ["r1"] },
    });

    // Once deferredWork clears and steps splice in, all steps arrive as unfolded rows.
    const loaded = buildChatRows(
      entries([user("u", 0), reasoning("r1", 1), command("c2", 10), assistant("a", 45)]),
      [],
      { ...idle, folds: new Map([["work:r1", true]]) },
    );
    expect(loaded.map((row) => row.kind)).toEqual([
      "user",
      "work-group",
      "work",
      "work",
      "assistant",
    ]);
    const reopened = Date.parse("2026-12-02T11:00:00.000Z");
    expect([...arrivedRowKeys(loading, loaded, new Set(), reopened)]).toEqual([
      "item:r1",
      "item:c2",
    ]);
  });

  it("keeps earlier deferred work in a running turn closed apart from live trailing steps", () => {
    const earlierAnchor: OrchestrationV2TurnItem = {
      ...command("c1", 1),
      deferredWork: { cursor: "earlier-cursor", itemCount: 150, lastOrdinal: 150 },
    };
    const liveStep: OrchestrationV2TurnItem = { ...command("c151", 51), status: "running" };
    const built = buildChatTranscriptRows(
      entries([user("u", 0), earlierAnchor, liveStep]),
      [],
      running,
    );
    expect(built.rows.map((row) => row.kind)).toEqual(["user", "work-group"]);
    expect(built.rows[1]).toMatchObject({
      kind: "work-group",
      group: {
        key: "work:c1",
        count: 150,
        earlier: true,
        live: false,
        open: false,
        deferredWorkItemIds: ["c1"],
      },
    });
    expect(built.live).toMatchObject({ key: "work:c151", count: 1, live: true, open: false });

    // After expanding earlier work while still running, workAnchorId keeps its steps in the earlier group.
    const expandedEntries = [
      ...entries([user("u", 0)]),
      { ...entries([command("c1", 1)])[0]!, workAnchorId: "c1" },
      { ...entries([command("c2", 2)])[0]!, workAnchorId: "c1" },
      ...entries([liveStep]),
    ];
    const expanded = buildChatRows(expandedEntries, [], {
      ...running,
      folds: new Map([["work:c1", true]]),
    });
    expect(expanded.map((row) => [row.kind, row.key])).toEqual([
      ["user", "msg:m-u"],
      ["work-group", "work:c1"],
      ["work", "item:c1"],
      ["work", "item:c2"],
    ]);
  });

  it("omits partial bot activity phases while a bot work group is still deferred", () => {
    const deferredCommand: OrchestrationV2TurnItem = {
      ...command("c1", 1),
      deferredWork: { cursor: "bot-cursor", itemCount: 9, lastOrdinal: 9 },
    };
    const rows = buildChatRows(
      entries([user("u", 0), deferredCommand, assistant("a", 20)]),
      [],
      bot,
    );
    expect(rows[1]).toMatchObject({
      kind: "work-group",
      group: {
        key: "work:c1",
        count: 9,
        activity: "",
        open: false,
        deferredWorkItemIds: ["c1"],
      },
    });
  });
});

it("keeps completed local artifact writes outside folded work and preserves their saved revision", () => {
  const artifact = {
    id: "73094b4c-1df3-4637-a0dc-721f5c74937b",
    threadId,
    kind: "doc",
    title: "Trip",
    version: 2,
  };
  const tool = (id: string, toolName: string): OrchestrationV2TurnItem => ({
    ...base(id, 1),
    type: "dynamic_tool",
    toolName,
    input: {},
    output: { artifact },
  });
  const local = entries([
    tool("create", "mcp__t3-code__matter_artifact_create"),
    tool("read", "matter_artifact_read"),
    tool("update", "matter_artifact_update"),
    { ...tool("failed", "matter_artifact_create"), status: "failed" },
    assistant("a", 3),
  ]);
  expect(chatArtifactsByRun(buildThreadFeed(local), threadId).get(runId)).toEqual([
    { key: "create", revision: artifact },
    { key: "update", revision: artifact },
  ]);
  const options = { ...idle, hideWork: true, artifactThreadId: threadId };
  expect(buildChatRows(local, [], options).filter((row) => row.kind === "card")).toMatchObject([
    { key: "item:create", artifact },
    { key: "item:update", artifact },
  ]);
  expect(
    buildChatRows(local, [], { ...options, artifactThreadId: "other" }).some(
      (row) => row.kind === "card",
    ),
  ).toBe(false);
  expect(
    buildChatRows(local, [], { ...options, bot: { phaseOf: () => null } }).some(
      (row) => row.kind === "card",
    ),
  ).toBe(false);
});

it("turns completed mid-turn matter_bot_message_user tool calls into grouped assistant bubbles", () => {
  const sent: OrchestrationV2TurnItem = {
    ...base("sent-1", 1),
    type: "dynamic_tool",
    toolName: "mcp__t3-code__matter_bot_message_user",
    input: { message: "I'll check Gmail for the three newest messages." },
    output: { sentMessage: "I'll check Gmail for the three newest messages." },
  };
  const rows = buildChatRows(entries([user("u-1", 0), sent, assistant("a-1", 2)]), [], {
    ...idle,
    hideWork: true,
    bot: { direct: true, phaseOf: () => null },
  });
  const replies = rows.filter((row) => row.kind === "assistant");
  expect(replies).toHaveLength(2);
  expect(replies[0]).toMatchObject({
    kind: "assistant",
    botLead: true,
    botLast: false,
    item: { text: "I'll check Gmail for the three newest messages." },
  });
  expect(replies[1]).toMatchObject({
    kind: "assistant",
    botLead: false,
    botLast: true,
    item: { text: "Answer a-1" },
  });
});

it("suppresses steer receipts and stray pre-steer work rows in direct 1:1 bot chats", () => {
  const steer: OrchestrationV2TurnItem = {
    ...user("s-1", 2),
    inputIntent: "steer",
  };
  const liveOptions: ChatRowOptions = {
    ...idle,
    working: true,
    hideWork: true,
    bot: {
      direct: true,
      phaseOf: (item) => (item.type === "command_execution" ? "running" : null),
    },
  };
  const liveRows = buildChatRows(
    entries([
      user("u-1", 0),
      command("c-1", 1),
      steer,
      { ...command("c-2", 3), status: "running" },
    ]),
    [],
    liveOptions,
  );
  expect(liveRows.map((row) => row.kind)).toEqual(["user", "user"]);
  expect(liveRows.map((row) => (row.kind === "user" ? row.steer : null))).toEqual([null, null]);

  const finishedRows = buildChatRows(
    entries([user("u-1", 0), command("c-1", 1), steer, command("c-2", 3), assistant("a-1", 4)]),
    [],
    { ...liveOptions, working: false },
  );
  expect(finishedRows.map((row) => row.kind)).toEqual(["user", "user", "assistant"]);
  expect(finishedRows[2]).toMatchObject({
    kind: "assistant",
    groups: [{ key: "work:c-1" }, { key: "work:c-2" }],
  });
});

describe("native scroll events", () => {
  const rows = (items: OrchestrationV2TurnItem[], queued: string[] = []) =>
    transcriptScrollRows(buildChatRows(entries(items), [], running), queued, false);
  it("lifts a local echo once, distinguishes a failure and ignores delivery and older history", () => {
    const item = user("local", 1);
    const start = rows([]);
    const sent = transcriptScrollRows(
      buildChatRows(
        [],
        [
          {
            messageId: item.messageId,
            text: item.text,
            context: undefined,
            attachmentCount: 0,
            createdAtMs: 0,
            acknowledged: false,
            queued: false,
          },
        ],
        running,
      ),
      [],
      false,
    );
    const delivered = rows([item]);
    expect(scrollArrival(null, sent, false)).toBe("open");
    expect(scrollArrival(start, sent, false)).toBe("send");
    expect(scrollArrival(sent, start, false)).toBe("failed");
    expect(scrollArrival(sent, delivered, false)).toBe("layout");
    expect(scrollArrival(delivered, rows([user("old", 0), item]), false)).toBe("layout");
    expect(scrollArrival(start, delivered, false)).toBe("remote");
  });
  it("takes a prompt that joins with older rows above the reply for history, not a new message", () => {
    const asked = [user("asked", 1), assistant("said", 2)];
    const opened = rows([assistant("said", 2)]);
    expect(opened.user).toBeNull();
    expect(scrollArrival(opened, rows(asked), false)).toBe("layout");
    expect(scrollArrival(opened, rows([...asked, user("next", 3)]), false)).toBe("remote");
    // A lone row of steps takes a new key as older steps join it.
    const steps = rows([command("late", 9)]);
    expect(scrollArrival(steps, rows([...asked, command("early", 3)]), false)).toBe("layout");
  });
  it("lifts a shared outbox row only in its sending pane", () => {
    const before = rows([]);
    const after = rows([user("split", 1)]);
    rememberSendingPane("m-split", "page:thread");
    expect(scrollArrival(before, { ...after, local: true }, false, "pushed:thread")).toBe("layout");
    expect(scrollArrival(before, after, false, "page:thread")).toBe("send");
    expect(scrollArrival(after, after, false, "page:thread")).toBe("layout");
  });
  it("reads the rows of a first sync against what the chat opened with, whatever came before", () => {
    const saved = rows([user("ask", 1), assistant("said", 2)]);
    const synced = rows([user("ask", 1), assistant("said", 2), user("newer", 3), command("c", 4)]);
    const cold = { opening: true, opened: null, holds: false };
    const once = openingArrival({ ...cold, last: null }, synced);
    const after = openingArrival({ ...cold, last: saved }, synced);
    expect(once).toMatchObject({ event: "layout", again: false });
    expect(after).toMatchObject({ event: "layout", again: true, opening: true });
    expect(openingArrival({ ...cold, opening: false, last: saved }, synced).event).toBe("remote");
    const warm = { opening: true, opened: saved, last: synced };
    expect(openingArrival({ ...warm, holds: false }, synced)).toMatchObject({
      event: "unread",
      target: "msg:m-newer",
    });
    expect(openingArrival({ ...warm, holds: true }, synced).event).toBe("restore");
    const sent = { ...synced, user: "msg:sent", local: true };
    expect(openingArrival({ ...cold, last: synced }, sent)).toMatchObject({
      event: "send",
      again: false,
      opening: false,
    });
  });
  it("lets go of a message that waited in the chat once the server queues it", () => {
    const start = rows([user("ask", 1)]);
    const waiting = { ...start, user: "msg:m-sent", local: true };
    expect(scrollArrival(start, waiting, false)).toBe("send");
    expect(scrollArrival(waiting, { ...start, queued: ["msg:m-sent"] }, false)).toBe("withdrawn");
  });
  it("chooses the first queued prompt in a combined run and ignores queue reordering", () => {
    const start = rows([]);
    const queued = rows([], ["msg:m-a", "msg:m-b"]);
    const next = rows([
      { ...user("a", 1), inputIntent: "queued_turn" },
      { ...user("b", 2), inputIntent: "queued_turn" },
    ]);
    expect(scrollArrival(start, queued, false)).toBe("queue");
    expect(scrollArrival(queued, rows([], ["msg:m-b", "msg:m-a"]), false)).toBe("layout");
    expect(next.user).toBe("msg:m-a");
    expect(scrollArrival(queued, next, false)).toBe("dequeue");
  });
  it("routes labelled work, possible answers and final prose and restores unread growth", () => {
    const prompt = user("local", 1);
    const message = assistant("reply", 2, true);
    const prose = rows([prompt, message]);
    expect(prose.kind).toBe("prose");
    expect(rows([prompt, { ...message, phase: "commentary" }]).kind).toBe("work");
    expect(rows([prompt, { ...message, phase: "final_answer" }]).kind).toBe("answer");
    expect(
      scrollArrival(prose, rows([prompt, { ...message, text: message.text + "!" }]), true),
    ).toBe("unread");
  });
  it("reopens at a new prompt, else at the newest answer not read to its end", () => {
    const prompt = user("ask", 1);
    const read = assistant("read", 2);
    const before = rows([prompt, read]);
    const second = assistant("second", 4);
    const reopen = (items: OrchestrationV2TurnItem[]) => {
      const next = rows(items);
      return [scrollArrival(before, next, true), unreadRow(before, next)];
    };
    expect(reopen([prompt, read])).toEqual(["restore", null]);
    expect(reopen([prompt, { ...read, text: read.text + "!" }])).toEqual(["unread", before.answer]);
    expect(reopen([prompt, read, command("c", 3), second, assistant("third", 5)])).toEqual([
      "unread",
      rows([prompt, assistant("third", 5)]).answer,
    ]);
    const older = [user("older", 0), assistant("older-reply", 0)];
    expect(reopen([...older, prompt, read, command("c", 3)])).toEqual(["layout", null]);
    expect(reopen([...older, assistant("only", 5)])).toEqual(["latest", "end"]);
    expect(reopen([prompt, read, command("c", 3)])).toEqual(["layout", null]);
    expect(reopen([prompt, read, user("more", 3), second])).toEqual(["unread", "msg:m-more"]);
  });
});
