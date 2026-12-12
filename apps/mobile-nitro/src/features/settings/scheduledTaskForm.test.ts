import { describe, expect, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type ScheduledTask,
} from "@t3tools/contracts";
import { mFallback } from "gt-i18n";

import { editDraft } from "./scheduledTaskDraft.ts";
import {
  routineBindingChanged,
  routineContext,
  routineScheduleError,
  routineTriggerLines,
} from "./ScheduledTaskRoutine.ts";
import {
  DEFAULT_SCHEDULE,
  describeSchedule,
  scheduleDraftForTask,
  scheduleFromDraft,
  toggleWeekday,
} from "./scheduledTaskForm.ts";

describe("scheduleDraftForTask", () => {
  it("opens legacy sub-minute schedules at the writable minimum", () => {
    const draft = scheduleDraftForTask({ schedule: { type: "interval", everyMs: 30_000 } });
    expect(draft.intervalMinutes).toBe("1");
    expect(scheduleFromDraft(draft)).toEqual({ type: "interval", everyMs: 60_000 });
  });

  it("round-trips dedupe settings and rejects invalid windows", () => {
    const dedupe = {
      replayKey: "{{headers.delivery-id}}",
      coalesceKey: "{{body.id}}",
      coalesceWindowSeconds: 3600,
    };
    const draft = scheduleDraftForTask({ schedule: { type: "webhook", signature: null, dedupe } });
    expect(scheduleFromDraft(draft)).toMatchObject({ dedupe });
    expect(
      scheduleFromDraft({
        ...draft,
        replayKey: " \n ",
        coalesceKey: " \t ",
        coalesceWindowSeconds: "",
      }),
    ).toMatchObject({ dedupe: {} });
    expect(
      scheduleFromDraft({
        ...draft,
        replayKey: `  ${dedupe.replayKey}  `,
        coalesceKey: `\t${dedupe.coalesceKey}\n`,
      }),
    ).toMatchObject({ dedupe });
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
    expect(saved).toEqual({ type: "webhook", signature, maxDeliveryAgeMinutes: null, dedupe: {} });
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

describe("describeSchedule", () => {
  it("names interval and webhook schedules", () => {
    const describe = (schedule: Parameters<typeof describeSchedule>[0]["schedule"]) =>
      describeSchedule({ schedule, nextRunAt: null }, undefined, mFallback, "en");
    expect(describe({ type: "interval", everyMs: 7_200_000 })).toBe("Every 2 hours");
    expect(describe({ type: "interval", everyMs: 5_400_000 })).toBe("Every 1 hour 30 minutes");
    expect(describe({ type: "interval", everyMs: 60_000 })).toBe("Every minute");
    expect(describe({ type: "webhook", signature: null })).toBe("On webhook");
  });
});

describe("toggleWeekday", () => {
  it("adds in order and removes", () => {
    expect(toggleWeekday([1, 5], 3)).toEqual([1, 3, 5]);
    expect(toggleWeekday([1, 3, 5], 3)).toEqual([1, 5]);
  });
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
        mFallback,
        "en",
      );
    expect(describe(page)).toBe("Watches example.test:8443 every 15 min");
    expect(describe(gmail)).toContain(gmail.email);
    expect(describe(mail)).toBe("An email arrives");
    expect(routineTriggerLines(page, mFallback, undefined)).toContain("JSON Path · item.price");
    expect(routineTriggerLines(gmail, mFallback, undefined)).toContain("Gmail filter · invoices");
    expect(
      routineTriggerLines(
        { ...mail, events: ["email.received", "bot.message"], projectId: ProjectId.make("other") },
        mFallback,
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
