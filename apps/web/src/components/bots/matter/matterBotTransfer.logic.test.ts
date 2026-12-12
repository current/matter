import {
  EnvironmentId,
  type MatterBotWithActivity,
  ProjectId,
  ProviderInstanceId,
  type ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { moveMatterBot } from "./matterBotTransfer.logic";

const bot: MatterBotWithActivity = {
  id: "source",
  name: "Scout",
  handle: "scout",
  rolePrompt: "Watch this project",
  enabled: true,
  activity: "idle",
  mainThreadId: ThreadId.make("original"),
  providerInstanceId: ProviderInstanceId.make("local"),
  model: "local",
  options: [],
  projectId: ProjectId.make("local"),
  avatar: { kind: "mascot", shape: 2, color: "blue" },
  createdAt: "2026-01-01",
  createdBy: "user",
  archivedAt: null,
  usageCap: 5,
  grants: { email: true, delegate: true, browser: true, messageBots: true, createBots: true },
};
const source = {
  id: EnvironmentId.make("mac"),
  config: { baseUrl: "https://mac.test", headers: {} },
};
const destination = {
  id: EnvironmentId.make("cloud"),
  config: { baseUrl: "https://cloud.test", headers: {} },
};
const file = { path: "MEMORY.md", sha256: "current" };
const item = {
  id: "doc",
  botId: bot.id,
  version: 3,
  title: "Report",
  kind: "doc",
  content: "text",
};
const regular = {
  threadId: bot.mainThreadId,
  botId: bot.id,
  projectId: bot.projectId,
  schedule: { type: "interval", everyMs: 900000 },
  title: "Brief",
  prompt: "Update Matter artifact doc. Brief me",
};
function hosts(fault?: "disconnect" | "busy" | "changed" | "collision" | "removed") {
  let enabled = true;
  let created: MatterBotWithActivity | undefined;
  let written = false;
  let report = false;
  const saveRoutine = vi.fn(async () => {});
  const move = () =>
    moveMatterBot({
      source,
      destination,
      bot,
      handle: bot.handle,
      projectId: ProjectId.make("remote"),
      selection: { instanceId: ProviderInstanceId.make("remote"), model: "remote" },
      routines: [
        regular,
        { ...regular, matterTrigger: { type: "gmail", email: "school@example.org" } },
        { ...regular, schedule: { type: "webhook" } },
      ] as ScheduledTask[],
      scratchId: null,
      onStaged: () => {},
      saveRoutine,
    });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const { origin, pathname, search } = new URL(String(url));
    const remote = origin === destination.config.baseUrl;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (pathname.endsWith("/memory")) {
      if (search) return Response.json({ file, content: "Remember" });
      if (remote && body) {
        if (fault === "disconnect") throw new Error("disconnected");
        expect(body).toEqual({ path: file.path, expectedSha256: "initial", content: "Remember" });
        written = true;
        return Response.json({ file });
      }
      const sha256 =
        remote && !written
          ? "initial"
          : !remote && written && fault === "changed"
            ? "new"
            : file.sha256;
      return Response.json({ files: [{ ...file, sha256 }] });
    }
    if (pathname.endsWith("/artifacts")) {
      if (!remote) return Response.json({ artifacts: [item] });
      if (!body)
        return Response.json({
          artifacts:
            report && fault !== "removed"
              ? [{ ...item, botId: "target", id: "copy", version: 1 }]
              : [],
        });
      expect(body).toEqual({ kind: item.kind, title: item.title, content: item.content });
      report = true;
      return Response.json({ artifact: { id: "copy" } });
    }
    if (pathname.endsWith("/doc")) return Response.json({ artifact: item });
    if (pathname.endsWith("/copy"))
      return Response.json({ artifact: { ...item, botId: "target", id: "copy", version: 1 } });
    if (remote) {
      if (body) {
        if (fault === "collision") return Response.json({ error: "conflict" }, { status: 409 });
        expect(init?.method).toBe("POST");
        created = { ...body, id: "target", mainThreadId: "other", activity: "offline" };
      }
      return Response.json({ bot: created });
    }
    if (body) {
      expect(written && report).toBe(true);
      expect(body).toEqual({ enabled: false });
      enabled = false;
    }
    return Response.json({
      bot: { ...bot, enabled, activity: fault === "busy" && written ? "working" : "idle" },
    });
  });
  return { fetch, move, saveRoutine, state: () => ({ enabled, created }) };
}

it("copies private work with fresh bot and project bindings, no permissions or live schedules", async () => {
  const h = hosts();
  using _fetch = h.fetch;
  await expect(h.move()).resolves.toBe("target");
  expect(h.state()).toMatchObject({
    enabled: false,
    created: { enabled: false, usageCap: 5, projectId: "remote", model: "remote" },
  });
  expect(Object.values(h.state().created!.grants).some(Boolean)).toBe(false);
  expect(h.saveRoutine).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      botId: "target",
      threadId: "other",
      projectId: "remote",
      enabled: false,
      runtimeMode: "approval-required",
      prompt: "Update Matter artifact copy. Brief me",
    }),
  );
});

it.each(["disconnect", "busy", "changed", "collision", "removed"] as const)(
  "does not pause the source or start a copy on %s",
  async (fault) => {
    const h = hosts(fault);
    using _fetch = h.fetch;
    await expect(h.move()).rejects.toThrow();
    expect(h.state().enabled).toBe(true);
    expect(h.state().created?.enabled).not.toBe(true);
  },
);
