import type { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  matterTriggerDraft,
  matterTriggerError,
  matterTriggerFromDraft,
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
});
