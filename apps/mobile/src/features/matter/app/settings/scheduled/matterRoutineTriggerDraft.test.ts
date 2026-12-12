import type { ProjectId, ScheduledTask } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scheduleDraftForTask } from "../../../../settings/scheduledTaskDraft";
import {
  gmailBindingChanged,
  matterTriggerDraft,
  matterTriggerError,
  matterTriggerFromDraft,
  routineScheduleToSave,
  sameMatterTriggerDraft,
  watchIntervalMinutes,
} from "./matterRoutineTriggerDraft";

const project = "project-1" as ProjectId;
const blank = matterTriggerDraft(null);

describe("matterRoutineTriggerDraft", () => {
  it("saves a page watch with its extract, and refuses one without an address", () => {
    const watch = { ...blank, kind: "watch" as const, extractKind: "json" as const };
    expect(matterTriggerError({ ...watch, url: "example.com" }, "interval", "30", false)).not.toBe(
      null,
    );
    const ready = { ...watch, url: " https://example.com/a ", jsonPath: " data.price " };
    expect(matterTriggerError(ready, "interval", "30", false)).toBe(null);
    expect(matterTriggerError(ready, "interval", "5", false)).not.toBe(null);
    expect(matterTriggerFromDraft(ready, "interval", project)).toEqual({
      type: "watch",
      url: "https://example.com/a",
      extract: { kind: "json", path: "data.price" },
    });
  });

  it("starts with no event, and keeps email filters only for an email event", () => {
    expect(blank.events).toEqual([]);
    const email = {
      ...blank,
      kind: "event" as const,
      events: ["email.received" as const],
      projectOnly: true,
      emailFrom: " Billing ",
      emailSubject: "",
    };
    expect(matterTriggerFromDraft(email, "webhook", project)).toEqual({
      type: "event",
      events: ["email.received"],
      projectId: null,
      fromContains: "Billing",
    });
    expect(
      matterTriggerFromDraft({ ...email, events: ["bot.message"] }, "webhook", project),
    ).not.toHaveProperty("fromContains");
  });

  it("scopes an event to the project only when asked", () => {
    const event = { ...blank, kind: "event" as const, events: ["bot.message" as const] };
    expect(matterTriggerFromDraft(event, "webhook", project)).toEqual({
      type: "event",
      events: ["bot.message"],
      projectId: null,
    });
    expect(
      matterTriggerFromDraft({ ...event, projectOnly: true }, "webhook", project),
    ).toMatchObject({ projectId: project });
    expect(matterTriggerError({ ...event, events: [] }, "webhook", "", false)).not.toBe(null);
  });

  it("keeps a stored bearer token unless a new one is typed", () => {
    const webhook = { ...blank, bearer: true };
    expect(matterTriggerError(webhook, "webhook", "", false)).not.toBe(null);
    expect(matterTriggerError(webhook, "webhook", "", true)).toBe(null);
    expect(matterTriggerFromDraft(webhook, "webhook", project)).not.toHaveProperty("bearerSecret");
    expect(
      matterTriggerFromDraft({ ...webhook, bearerSecret: " s3 " }, "webhook", project),
    ).toMatchObject({ bearerSecret: "s3" });
    expect(matterTriggerFromDraft(blank, "interval", project)).toBe(null);
  });

  it("compares drafts regardless of event order, and lifts a short interval to the default", () => {
    const a = { ...blank, events: ["bot.message" as const, "thread.failed" as const] };
    const b = { ...blank, events: ["thread.failed" as const, "bot.message" as const] };
    expect(sameMatterTriggerDraft(a, b)).toBe(true);
    expect(watchIntervalMinutes("45")).toBe("45");
    expect(Number(watchIntervalMinutes("1"))).toBeGreaterThanOrEqual(15);
  });

  const signature = { header: "x-hub-signature-256", encoding: "hex" as const, prefix: "sha256=" };
  const filter = { path: "body.action", op: "equals" as const, value: "opened" };
  type Live = Pick<ScheduledTask, "schedule" | "matterTrigger">;

  it("keeps Gmail polling on edit and rejects a timer that would bypass its minimum", () => {
    const task: Live = {
      schedule: { type: "interval", everyMs: 60 * 60_000 },
      matterTrigger: { type: "gmail", email: "work@example.com" },
    };
    const draft = matterTriggerDraft(task);
    const schedule = scheduleDraftForTask(task);
    expect(matterTriggerFromDraft(draft, schedule.mode, project)).toEqual(task.matterTrigger);
    expect(routineScheduleToSave(draft.kind, schedule, task)).toEqual(task.schedule);
    const filtered = { type: "gmail" as const, email: "work@example.com", query: "invoice" };
    const saved = matterTriggerDraft({ matterTrigger: filtered });
    expect(matterTriggerFromDraft(saved, schedule.mode, project)).toEqual(filtered);
    expect(matterTriggerFromDraft({ ...saved, gmailQuery: " " }, schedule.mode, project)).toEqual({
      ...task.matterTrigger,
      query: "",
    });
    expect(
      matterTriggerError(
        { ...draft, gmailQuery: "from:example.com OR in:trash" },
        "interval",
        "15",
        false,
      ),
    ).not.toBeNull();
    expect(
      matterTriggerError({ ...draft, gmailQuery: "{日程 café}" }, "interval", "15", false),
    ).toBeNull();
    expect(matterTriggerError(draft, "interval", "15", false)).toBeNull();
    expect(matterTriggerError(draft, "interval", "14", false)).not.toBeNull();
    expect(matterTriggerError(draft, "fixed_time", "60", false)).not.toBeNull();
  });

  it("refuses stale edits when Gmail is added, removed or reassigned to another bot or account", () => {
    const task = {
      botId: "assistant",
      matterTrigger: { type: "gmail" as const, email: "work@example.com" },
    };
    const timer = { botId: task.botId };
    expect(gmailBindingChanged(task, task)).toBe(false);
    expect(
      gmailBindingChanged(task, {
        ...task,
        matterTrigger: { ...task.matterTrigger, query: "invoice" },
      }),
    ).toBe(true);
    expect(gmailBindingChanged(timer, task)).toBe(true);
    expect(gmailBindingChanged(task, timer)).toBe(true);
    expect(gmailBindingChanged(task, { ...task, botId: "another-bot" })).toBe(true);
    expect(
      gmailBindingChanged(task, {
        ...task,
        matterTrigger: { type: "gmail", email: "personal@example.com" },
      }),
    ).toBe(true);
  });

  const signedWebhook: Live = {
    schedule: { type: "webhook", signature, maxDeliveryAgeMinutes: 5, filters: [filter] },
    matterTrigger: {
      type: "webhook",
      bearer: false,
      hasBearerSecret: false,
      replayProtection: true,
      passPayload: true,
    },
  };
  // What choosing Event leaves of the draft: the hidden webhook settings, cleared.
  const cleared = {
    ...scheduleDraftForTask(signedWebhook),
    signature: null,
    maxDeliveryAgeMinutes: "",
    filters: [],
  };

  it("turns a signed webhook into an event with no signature and no filters", () => {
    expect(routineScheduleToSave("event", cleared, signedWebhook)).toEqual({
      type: "webhook",
      signature: null,
      maxDeliveryAgeMinutes: null,
      dedupe: {},
      filters: [],
    });
    // A filter added on another device while the editor was open: the draft never saw it, so
    // only an explicit empty list keeps the server from carrying it over.
    const opened = { ...signedWebhook, schedule: { type: "webhook" as const, signature } };
    const draft = { ...scheduleDraftForTask(opened), signature: null };
    expect(routineScheduleToSave("event", draft, signedWebhook)).toMatchObject({
      signature: null,
      filters: [],
    });
  });

  it("keeps the task's signature and stored filters when the kind does not change", () => {
    // A webhook saved as a webhook sends the signature the task has now, not the draft's.
    const stale = { ...scheduleDraftForTask(signedWebhook), signature: null };
    const kept = routineScheduleToSave("schedule", stale, signedWebhook);
    expect(kept).toMatchObject({ type: "webhook", signature });
    expect(kept).not.toHaveProperty("filters");
    // An event saved again leaves its stored filters to the server.
    const event: Live = {
      schedule: { type: "webhook", signature: null, filters: [filter] },
      matterTrigger: { type: "event", events: ["bot.message"], projectId: null },
    };
    const again = routineScheduleToSave("event", scheduleDraftForTask(event), event);
    expect(again).toMatchObject({ type: "webhook", signature: null });
    expect(again).not.toHaveProperty("filters");
    expect(routineScheduleToSave("watch", { ...cleared, mode: "interval" }, signedWebhook)).toEqual(
      { type: "interval", everyMs: 15 * 60_000 },
    );
  });
});
