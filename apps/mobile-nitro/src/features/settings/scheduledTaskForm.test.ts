import { describe, expect, it } from "@effect/vitest";
import {
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { mSource } from "gt-i18n";

import { editDraft } from "./scheduledTaskDraft.ts";
import {
  routineBindingChanged,
  routineContext,
  routineScheduleError,
  routineStatus,
  routineTriggerLines,
} from "./ScheduledTaskRoutine.ts";
import {
  DEFAULT_SCHEDULE,
  describeSchedule,
  scheduleDraftForTask,
  scheduleFromDraft,
} from "./scheduledTaskForm.ts";

describe("scheduleDraftForTask", () => {
  it("opens legacy sub-minute schedules at the writable minimum", () => {
    const draft = scheduleDraftForTask({ schedule: { type: "interval", everyMs: 30_000 } });
    expect(draft.intervalMinutes).toBe("1");
    expect(scheduleFromDraft(draft)).toEqual({ type: "interval", everyMs: 60_000 });
  });

  it("sends dedupe settings only when edited and rejects invalid windows", () => {
    const dedupe = {
      replayKey: "{{headers.delivery-id}}",
      coalesceKey: "{{body.id}}",
      coalesceWindowSeconds: 3600,
    };
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null, dedupe } });
    expect(scheduleFromDraft(draft)).toStrictEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
    });
    expect(
      scheduleFromDraft({
        ...draft,
        replayKey: " \n ",
        coalesceKey: " \t ",
        coalesceWindowSeconds: "",
      }),
    ).toStrictEqual({ type: "webhook", signature: null, maxDeliveryAgeMinutes: null, dedupe: {} });
    expect(
      scheduleFromDraft({
        ...draft,
        replayKey: `  ${dedupe.replayKey}  `,
        coalesceKey: `\t${dedupe.coalesceKey}\n`,
        coalesceWindowSeconds: "240",
      }),
    ).toMatchObject({ dedupe: { ...dedupe, coalesceWindowSeconds: 240 } });
    expect(
      scheduleFromDraft({ ...draft, replayKey: "", coalesceKey: "", coalesceWindowSeconds: "" }),
    ).toMatchObject({ dedupe: {} });
    for (const coalesceWindowSeconds of ["9", "3601", "1.5", "abc"]) {
      expect(scheduleFromDraft({ ...draft, coalesceWindowSeconds })).toBeNull();
    }
  });

  it("keeps a webhook signature on save without sending a secret", () => {
    const signature = {
      header: "x-hub-signature-256",
      encoding: "hex" as const,
      prefix: "sha256=",
    };
    const saved = scheduleFromDraft(
      scheduleDraftForTask({ schedule: { type: "webhook", signature } }),
    );
    expect(saved).toEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null });
    expect(saved?.type === "webhook" && saved.signature && "secret" in saved.signature).toBe(false);
  });

  it("round-trips webhook filters and refuses an invalid one", () => {
    const filters = [
      { path: "headers.x-github-event", op: "equals", value: "pull_request" },
      { path: "body.label.name", op: "in", value: ["needs review", "agent:fix"] },
    ] as const;
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null, filters } });
    // Untouched rows are left out, so the server keeps whatever is stored now.
    expect(scheduleFromDraft(draft)).not.toHaveProperty("filters");
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
    expect(scheduleFromDraft({ ...draft, filters: draft.filters.slice(1) })).toMatchObject({
      filters: filters.slice(1),
    });
    expect(
      scheduleFromDraft({ ...draft, filters: [{ id: "f1", path: "", op: "exists", value: "" }] }),
    ).toBeNull();
  });

  it("keeps untouched legacy filter paths when editing other fields, but rejects submitting them", () => {
    const draft = scheduleDraftForTask({
      schedule: {
        type: "webhook",
        signature: null,
        filters: [{ path: "body.action.", op: "exists" }],
      },
    });
    expect(scheduleFromDraft(draft)).not.toHaveProperty("filters");
    expect(scheduleFromDraft(draft, true)).toBeNull();
    expect(
      scheduleFromDraft({
        ...draft,
        filters: [...draft.filters, { id: "f2", path: "body.repo", op: "exists", value: "" }],
      }),
    ).toBeNull();
    expect(scheduleFromDraft({ ...draft, filters: [] })).toMatchObject({ filters: [] });
  });
});

describe("scheduleFromDraft", () => {
  it("rejects an empty day selection rather than silently scheduling every day", () => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, weekdays: [] })).toBeNull();
  });

  it.each([
    ["1.5", 90_000],
    ["2,5", 150_000],
    [" 2,5 ", 150_000],
    [String(60_001 / 60_000), 60_001],
  ])("preserves a valid %s minute interval when saving", (intervalMinutes, everyMs) => {
    expect(scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes })).toEqual({
      type: "interval",
      everyMs,
    });
  });

  it.each(["0,5", "2,5,0", "Infinity", "150119987580", ""])(
    "rejects invalid interval minutes: %s",
    (intervalMinutes) => {
      expect(
        scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "interval", intervalMinutes }),
      ).toBeNull();
    },
  );
});

it("rejects dedupe keys without valid request placeholders", () => {
  expect(
    scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "webhook", replayKey: "literal" }),
  ).toBeNull();
  expect(
    scheduleFromDraft({ ...DEFAULT_SCHEDULE, mode: "webhook", coalesceKey: "{{body.bad" }),
  ).toBeNull();
});

describe("routine edits without trigger controls", () => {
  const interval = { type: "interval", everyMs: 900_000 } as const;
  const webhook = { type: "webhook", signature: null } as const;
  const signed = {
    ...webhook,
    signature: { header: "x-signature", encoding: "hex", prefix: "" },
  } as const;
  const gmail = { type: "gmail", email: "work@example.test", query: "invoices" } as const;
  const watch = { type: "watch", url: "https://example.test", extract: { kind: "page" } } as const;
  const event = { type: "event", events: ["thread.failed"], projectId: null } as const;
  const guarded = {
    type: "webhook",
    bearer: true,
    hasBearerSecret: true,
    replayProtection: true,
    passPayload: false,
  } as const;
  const timer: ScheduledTask = {
    id: ScheduledTaskId.make("watch"),
    title: "Watch",
    prompt: "Tell me what changed",
    sendMode: "queue",
    botId: "lead",
    threadId: ThreadId.make("main"),
    threadMode: "continue",
    projectId: ProjectId.make("project"),
    schedule: interval,
    enabled: true,
    modelSelection: { instanceId: ProviderInstanceId.make("work"), model: "custom" },
    workspaceStrategy: { type: "root" },
    runtimeMode: "approval-required",
    interactionMode: "plan",
    createdBy: "user",
    creationSource: "web",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };

  it("keeps a missed slot separate from yesterday’s reply and confirms a new run", () => {
    const occurredAt = "2026-12-12T09:00:00Z";
    const startedAt = "2026-12-11T09:00:00Z";
    const nextRunAt = "2026-12-13T09:00:00Z";
    const date = (at: string) =>
      new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const failed = {
      ...timer,
      lastRunAt: startedAt,
      lastRunStatus: "failed",
      lastRunError: "Host unavailable",
      nextRunAt,
      matterWatch: {
        lastTurn: {
          messageId: MessageId.make("older"),
          threadId: ThreadId.make("main"),
          startedAt,
          status: "completed",
          runId: null,
        },
        checkedAt: null,
        changedAt: null,
        preview: null,
        failures: 0,
        error: null,
      },
    } as const;
    const status = routineStatus(
      {
        ...failed,
        matterIncident: {
          id: "miss",
          kind: "missed",
          occurredAt,
          observedAt: "2026-12-12T09:30:00Z",
          count: 1,
          recoveredAt: null,
        },
      },
      mSource,
    );
    expect(status?.warning).toContain(`Missed run · ${date(occurredAt)}`);
    expect(status?.activity).toContain(`Reply completed · ${date(startedAt)}`);
    expect(status?.next).toContain(date(nextRunAt));
    expect(status?.confirmRun).toBe(true);
    expect(routineStatus({ ...failed, nextRunAt: null }, mSource)).toMatchObject({
      warning: "Run failed\nHost unavailable",
      next: "No further run scheduled",
      confirmRun: true,
    });
    expect(routineStatus({ ...failed, botId: null }, mSource)).toBeNull();
  });

  it("a recovered check alone no longer warns, but cannot clear an uncertain turn", () => {
    const recoveredAt = "2026-12-12T10:00:00Z";
    const recovered = {
      ...timer,
      matterTrigger: gmail,
      nextRunAt: "2026-12-12T10:15:00Z",
      matterIncident: {
        id: "read",
        kind: "gmail_check_failed",
        occurredAt: "2026-12-12T09:00:00Z",
        observedAt: "2026-12-12T09:30:00Z",
        count: 2,
        recoveredAt,
      },
    } as const;
    const status = routineStatus(recovered, mSource);
    expect(status).toMatchObject({ confirmRun: false, warning: "" });
    expect(status?.activity).toContain("Gmail check failed");
    expect(status?.activity).toContain("Check recovered");
    expect(status?.next).toContain("Next check");
    const unresolved = routineStatus(
      {
        ...recovered,
        matterWatch: {
          checkedAt: recoveredAt,
          changedAt: null,
          preview: null,
          failures: 0,
          error: null,
          lastProblem: {
            startedAt: timer.createdAt,
            threadId: ThreadId.make("main"),
            messageId: MessageId.make("pending"),
            status: "stale",
            runId: null,
          },
        },
      },
      mSource,
    );
    expect(unresolved?.warning).toContain("Reply unconfirmed");
    expect(unresolved?.confirmRun).toBe(true);
  });

  it("distinguishes watch checks and inbox events from unconditional runs and public webhooks", () => {
    const page = {
      ...watch,
      url: "https://example.test:8443/prices?item=1",
      extract: { kind: "json", path: "item.price" },
    } as const;
    const mail = {
      ...event,
      events: ["email.received"],
      fromContains: "billing",
      subjectContains: "payment",
    } as const;
    const describe = (matterTrigger: NonNullable<ScheduledTask["matterTrigger"]>) =>
      describeSchedule(
        {
          matterTrigger,
          schedule: matterTrigger.type === "event" ? webhook : interval,
          nextRunAt: null,
        },
        undefined,
        mSource,
        "en",
      );
    expect(describe(page)).toBe("Watches example.test:8443 every 15 min");
    expect(describe(gmail)).toContain(gmail.email);
    expect(describe(mail)).toBe("An email arrives");
    expect(routineTriggerLines(page, mSource, undefined)).toContain("JSON Path · item.price");
    expect(routineTriggerLines(gmail, mSource, undefined)).toContain("Gmail filter · invoices");
    expect(
      routineTriggerLines(
        { ...mail, events: ["email.received", "bot.message"], projectId: ProjectId.make("other") },
        mSource,
        "Inbox project",
      ),
    ).toEqual([
      "A bot gets a message from another bot",
      "Project · Inbox project",
      "An email arrives",
      "From Contains · billing",
      "Subject Contains · payment",
    ]);
  });

  it("keeps compatible schedules and leaves the stored trigger and binding alone on rename", () => {
    for (const routine of [
      { ...timer, matterTrigger: gmail },
      { ...timer, matterTrigger: watch },
      { ...timer, schedule: webhook, matterTrigger: event },
      { ...timer, schedule: signed, matterTrigger: guarded },
    ]) {
      const draft = { ...editDraft(routine), title: "Renamed" };
      const schedule = scheduleFromDraft(draft.schedule);
      expect(schedule).toMatchObject(routine.schedule);
      expect(routineScheduleError(routine.matterTrigger, schedule)).toBeNull();
      expect(routineContext(routine)).toEqual({
        projectId: timer.projectId,
        modelSelection: timer.modelSelection,
        workspaceStrategy: timer.workspaceStrategy,
        runtimeMode: timer.runtimeMode,
        interactionMode: timer.interactionMode,
      });
    }
  });

  it("keeps watches on intervals of at least 15 minutes and events on unsigned webhooks", () => {
    for (const trigger of [watch, gmail]) {
      expect(routineScheduleError(trigger, interval)).toBeNull();
      expect(routineScheduleError(trigger, { ...interval, everyMs: 899_999 })).not.toBeNull();
      expect(routineScheduleError(trigger, webhook)).not.toBeNull();
    }
    expect(routineScheduleError(event, webhook)).toBeNull();
    expect(routineScheduleError(event, signed)).not.toBeNull();
    expect(routineScheduleError(event, interval)).not.toBeNull();
    expect(routineScheduleError(guarded, signed)).toBeNull();
    expect(routineScheduleError(guarded, webhook)).toBeNull();
    expect(routineScheduleError(guarded, interval)).not.toBeNull();
    expect(routineScheduleError(undefined, { type: "fixed_time", timeOfDay: "09:00" })).toBeNull();
  });

  it("rejects stale ownership and filter changes even when the timer still fits", () => {
    const opened = { ...timer, matterTrigger: gmail };
    expect(
      routineBindingChanged(opened, { ...opened, runCount: 1, matterTrigger: { ...gmail } }),
    ).toBe(false);
    expect(routineBindingChanged(opened, { ...opened, botId: "new" })).toBe(true);
    expect(routineBindingChanged(opened, { ...opened, enabled: false })).toBe(true);
    expect(routineBindingChanged(opened, { ...opened, runtimeMode: "auto" })).toBe(true);
    expect(
      routineBindingChanged(opened, {
        ...opened,
        modelSelection: { ...timer.modelSelection, instanceId: ProviderInstanceId.make("other") },
      }),
    ).toBe(true);
    expect(
      routineBindingChanged(opened, {
        ...opened,
        matterTrigger: { ...gmail, email: "other@example.test" },
      }),
    ).toBe(true);
    const mail = {
      ...timer,
      schedule: webhook,
      matterTrigger: { ...event, events: ["email.received"], subjectContains: "payment" },
    } as const;
    expect(
      routineBindingChanged(mail, {
        ...mail,
        matterTrigger: { ...mail.matterTrigger, subjectContains: "receipt" },
      }),
    ).toBe(true);
    expect(
      routineBindingChanged(opened, { ...opened, matterTrigger: { ...gmail, query: "bills" } }),
    ).toBe(true);
    expect(routineBindingChanged(opened, timer)).toBe(true);
    expect(routineBindingChanged(timer, opened)).toBe(true);
  });
});
