import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MatterBotWithActivity } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { expect, it, vi } from "vite-plus/test";

import { readLocalStorageValue, writeLocalStorageValue } from "../../../hooks/useLocalStorage";
import {
  moveMatterBot,
  routineOmission,
  transferAppNames,
  transferAppReview,
  TransferCheckpoint,
  transferMailboxes,
  transferPostingChannels,
} from "./matterBotTransfer.logic";
import {
  listMoveDocuments,
  selectDocument,
  type TransferDocuments,
} from "./matterBotTransferDocuments.logic";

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
  grants: {
    email: true,
    delegate: true,
    browser: true,
    desktopApps: true,
    messageBots: true,
    createBots: true,
  },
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
const copyId = "17be091d-d20a-4492-a5c3-f90116ad3810";
const item = {
  id: "dcce366a-300e-4373-aedf-f8e444e8ae56",
  botId: bot.id,
  version: 3,
  title: "Report",
  kind: "doc",
  content: "text",
  createdAt: "2026-01-01",
  updatedAt: "2026-01-02",
};
const regular = {
  id: "daily",
  enabled: true,
  threadId: bot.mainThreadId,
  botId: bot.id,
  projectId: bot.projectId,
  schedule: { type: "interval", everyMs: 900000 },
  title: "Brief",
  prompt: `Update Matter artifact ${item.id}. Brief me`,
};
function hosts(
  fault?:
    | "disconnect"
    | "busy"
    | "source-replaced"
    | "changed"
    | "collision"
    | "removed"
    | "missing"
    | "legacy"
    | "legacy-target"
    | "empty-legacy-target"
    | "changed-source-access"
    | "late-access"
    | "invalid-count"
    | "lost-artifact"
    | "lost-version"
    | "lost-upload"
    | "document-changed"
    | "document-conflict"
    | "document-race"
    | "document-corrupt"
    | "document-late-edit"
    | "document-unavailable"
    | "different-version"
    | "late-apps"
    | "unknown-apps"
    | "lost-routine"
    | "lost-pause"
    | "late-journal"
    | "edited"
    | "resumed"
    | "active-routine",
  includeHistory = false,
  original = bot,
  access?: { botReadOnly: boolean; botAccessVersion: number },
) {
  let enabled = true;
  let created: MatterBotWithActivity | undefined;
  let written = false;
  let journal = false;
  const entry = { path: "journal/2026-12-12.md", sha256: "new entry" };
  const originals = [
    { ...item, title: "First report", content: "week one", version: 1 },
    { ...item, title: "Second report", content: "week two", version: 2 },
    item,
  ];
  const revisions: Array<typeof item & { botReadOnly?: boolean; botAccessVersion?: number }> = [];
  let report = false;
  let checkpoint: TransferCheckpoint | undefined;
  let posts = 0;
  let artifactPosts = 0;
  let memoryWrites = 0;
  const saved = new Map<string, ScheduledTask>();
  const saveRoutine = vi.fn(async (input: ScheduledTaskUpsertInput) => {
    const stored = { ...input, lastRunStatus: "never" } as ScheduledTask;
    saved.set(input.id!, stored);
    if (fault === "lost-routine") throw new Error("lost reply");
    return stored;
  });
  const originalsOnDisk = new Map([
    ["Plan.txt", "abc"],
    ["Private.txt", "private"],
    ["Empty.md", ""],
  ]);
  const copies = new Map([["Other.txt", "keep"]]);
  const uploads: string[] = [];
  const documents = async () => {
    const list = await listMoveDocuments(source.config, bot.id);
    const selected = [];
    for (const file of list.files) {
      if (file.name !== "Private.txt")
        selected.push(await selectDocument(source.config, bot.id, file));
    }
    return selected;
  };
  const routines = [
    regular,
    { ...regular, matterTrigger: { type: "gmail", email: "school@example.org" } },
    { ...regular, schedule: { type: "webhook" } },
    { ...regular, schedule: { type: "once", runAt: "2026-12-30T00:00:00Z" } },
    { ...regular, threadId: "another" },
    { ...regular, projectId: "another" },
    { ...regular, prompt: "Update Matter artifact deleted. Brief me" },
  ] as ScheduledTask[];
  const move = (
    selected?: TransferDocuments,
    options: Pick<
      Parameters<typeof moveMatterBot>[0],
      "signal" | "onStep" | "onCheckpoint" | "creationSource"
    > = {},
  ) =>
    moveMatterBot({
      ...options,
      source,
      destination,
      bot: enabled ? original : { ...original, enabled, activity: "offline" },
      ...(checkpoint ? { resume: checkpoint } : {}),
      ...(selected ? { documents: selected } : {}),
      handle: bot.handle,
      projectId: ProjectId.make("remote"),
      selection: { instanceId: ProviderInstanceId.make("remote"), model: "remote" },
      routines,
      scratchId: null,
      includeHistory,
      onStaged: () => {},
      async onCheckpoint(next) {
        await options.onCheckpoint?.(next);
        checkpoint = next;
      },
      readDestinationRoutines: () =>
        [...saved.values()].map((task) =>
          fault === "active-routine" ? { ...task, enabled: true } : task,
        ),
      saveRoutine,
    });
  const computer = {
    controller: "bot",
    site: null,
    peers: [],
    egress: null,
    mode: "desktop",
    awake: false,
    appsOpen: false,
  };
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const { origin, pathname, search, searchParams } = new URL(String(url));
    const remote = origin === destination.config.baseUrl;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (pathname.endsWith("/scratchpad")) {
      return Response.json({ items: [] });
    }
    if (pathname.endsWith("/computer")) {
      if (!enabled || !original.grants.browser) return new Response(null, { status: 403 });
      expect(remote).toBe(false);
      expect(init?.method).toBe("GET");
      if (fault === "late-apps" && saved.size) computer.appsOpen = true;
      return Response.json(
        fault === "unknown-apps" ? { ...computer, appsOpen: undefined } : computer,
      );
    }
    if (pathname.endsWith("/computer/document-transfer")) {
      expect(remote).toBe(true);
      return Response.json({ available: fault !== "document-unavailable" });
    }
    if (
      pathname.startsWith(
        `/api/mattr/native-bots/${remote ? "target" : "source"}/computer/documents/move`,
      )
    ) {
      const disk = remote ? copies : originalsOnDisk;
      if (remote) {
        expect(created?.enabled).toBe(false);
        expect(Object.values(created!.grants).some(Boolean)).toBe(false);
        if (fault === "document-conflict") copies.set("Plan.txt", "xyz");
      }
      if (!body)
        return Response.json({
          files: Array.from(disk, ([name, text]) => ({
            name,
            bytes: text.length,
            updatedAt: "2026-12-12",
          })),
          truncated: !remote,
        });
      const name: string = body.name;
      if (pathname.endsWith("/download")) {
        if (!disk.has(name)) return new Response(null, { status: 404 });
        const changed =
          name === "Plan.txt" &&
          (remote
            ? fault === "document-corrupt"
            : (!enabled && fault === "document-late-edit") || fault === "document-changed");
        return Response.json({ name, data: btoa(changed ? "xyz" : disk.get(name)!) });
      }
      expect(remote && pathname.endsWith("/upload")).toBe(true);
      uploads.push(name);
      if (fault === "document-race") disk.set(name, "xyz");
      if (disk.has(name)) return new Response(null, { status: 409 });
      const contents = atob(body.data);
      disk.set(name, contents);
      if (fault === "lost-upload") throw new Error("lost reply");
      return Response.json({ name, bytes: contents.length });
    }
    if (pathname.endsWith("/memory")) {
      if (!remote && searchParams.get("path") === entry.path)
        return Response.json({ file: entry, content: "Later" });
      if (remote && body?.path === entry.path) {
        expect(body).toEqual({ path: entry.path, expectedSha256: null, content: "Later" });
        journal = true;
        return Response.json({ file: entry });
      }
      if (search)
        return Response.json({
          file,
          content: remote ? (fault === "edited" ? "my changes" : "# Memory\n") : "Remember",
        });
      if (remote && body) {
        memoryWrites++;
        if (fault === "disconnect") throw new Error("disconnected");
        expect(body).toEqual({ path: file.path, expectedSha256: "initial", content: "Remember" });
        written = true;
        return Response.json({ file });
      }
      const sha256 = remote
        ? fault === "edited"
          ? "my hash"
          : written
            ? file.sha256
            : "initial"
        : written && fault === "changed"
          ? "new"
          : file.sha256;
      const hasJournal = remote ? journal : !enabled && fault === "late-journal";
      return Response.json({ files: [{ ...file, sha256 }, ...(hasJournal ? [entry] : [])] });
    }
    if (remote && pathname.endsWith("/native-bots") && !body)
      return Response.json({ bots: fault === "empty-legacy-target" ? [] : [{ id: "existing" }] });
    if (pathname.endsWith("/artifacts") || pathname.endsWith("/artifacts/protected")) {
      if (!remote && fault === "missing") return new Response(null, { status: 404 });
      if (!remote && fault === "legacy") return Response.json({ bot });
      if (!remote && fault === "invalid-count")
        return Response.json({ artifacts: [{ ...item, version: Number.MAX_SAFE_INTEGER }] });
      if (!remote)
        return Response.json({ artifacts: [{ ...item, ...access }], canProtect: !!access });
      const canProtect = !!access && fault !== "legacy-target" && fault !== "empty-legacy-target";
      if (!body) {
        const latest = revisions.at(-1);
        return Response.json({
          canProtect,
          artifacts:
            report && fault !== "removed"
              ? [fault === "late-access" ? { ...latest, botAccessVersion: 2 } : latest]
              : [],
        });
      }
      const first = includeHistory ? originals[0]! : item;
      expect(pathname.endsWith("/protected")).toBe(access?.botReadOnly === true);
      expect(body).toEqual({ kind: first.kind, title: first.title, content: first.content });
      revisions.push({
        ...first,
        botId: "target",
        id: copyId,
        version: 1,
        ...(canProtect
          ? { botReadOnly: pathname.endsWith("/protected"), botAccessVersion: 0 }
          : {}),
      });
      report = true;
      artifactPosts++;
      if (fault === "lost-artifact") throw new Error("lost reply");
      return Response.json({ artifact: revisions[0] });
    }
    if (pathname.endsWith(`/${item.id}`)) {
      const revision = Number(searchParams.get("version"));
      return Response.json({
        artifact: {
          ...originals[revision - 1],
          ...access,
          ...(fault === "changed-source-access" ? { botAccessVersion: 5 } : {}),
        },
      });
    }
    if (pathname.endsWith(`/${copyId}`)) {
      if (body) {
        expect(init?.method).toBe("PUT");
        expect(body.expectedVersion).toEqual(revisions.length);
        expect(body.expectedAccessVersion).toBe(revisions.at(-1)?.botAccessVersion);
        const next = {
          ...revisions.at(-1)!,
          version: revisions.length + 1,
          title: body.title,
          content: body.content,
        };
        revisions.push(next);
        if (fault === "lost-version") throw new Error("response lost after saving");
        return Response.json({ artifact: next });
      }
      const version = Number(searchParams.get("version") ?? revisions.length);
      const record = revisions[version - 1];
      return Response.json({
        artifact:
          fault === "different-version" && version === 2
            ? { ...record, content: "changed" }
            : record,
      });
    }
    if (remote) {
      if (body) {
        if (fault === "collision") return Response.json({ error: "conflict" }, { status: 409 });
        posts++;
        expect(init?.method).toBe("POST");
        created = { ...body, id: "target", mainThreadId: "other", activity: "offline" };
      }
      return Response.json({
        bot: fault === "resumed" ? { ...created, enabled: true, activity: "idle" } : created,
      });
    }
    if (body) {
      expect(written && report).toBe(true);
      expect(body).toEqual({ enabled: false });
      enabled = false;
      if (fault === "lost-pause") throw new Error("lost reply");
    }
    return Response.json({
      bot: {
        ...original,
        id: fault === "source-replaced" && saved.size ? "another-bot" : original.id,
        enabled,
        activity: !enabled ? "offline" : fault === "busy" && written ? "working" : "idle",
      },
    });
  });
  return {
    fetch,
    computer,
    move,
    routines,
    documents,
    originalsOnDisk,
    copies,
    uploads,
    saveRoutine,
    saved,
    revisions,
    retry: (next?: typeof fault) => {
      fault = next;
      return move();
    },
    state: () => ({ enabled, created, posts, artifactPosts, memoryWrites, checkpoint, journal }),
  };
}

it("copies private work with fresh bot and project bindings, no permissions or live schedules", async () => {
  const h = hosts();
  using _fetch = h.fetch;
  await expect(h.move()).resolves.toBe("target");
  expect(h.fetch.mock.calls.some(([url]) => String(url).includes("/computer/"))).toBe(false);
  expect(h.state()).toMatchObject({
    enabled: false,
    created: { enabled: false, usageCap: 5, projectId: "remote", model: "remote" },
  });
  expect(Object.values(h.state().created!.grants).some(Boolean)).toBe(false);
  expect(h.revisions.map((revision) => revision.content)).toEqual(["text"]);
  expect(h.saveRoutine).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      botId: "target",
      threadId: "other",
      projectId: "remote",
      enabled: false,
      runtimeMode: "approval-required",
      creationSource: "web",
      prompt: `Update Matter artifact ${copyId}. Brief me`,
    }),
  );
});

it.each([0, 1])(
  "stops before the next write when saving a checkpoint with %i artifact mappings fails",
  async (count) => {
    const h = hosts(undefined, true);
    using _fetch = h.fetch;
    await expect(
      h.move(undefined, {
        async onCheckpoint(next) {
          if (next.artifacts.length === count) throw new Error("Checkpoint failed");
        },
      }),
    ).rejects.toThrow("Checkpoint failed");
    expect(h.state()).toMatchObject({ enabled: true, posts: 1, memoryWrites: count });
    expect(h.revisions).toHaveLength(count);
    expect(h.saveRoutine).not.toHaveBeenCalled();
    if (count === 1) {
      expect(h.state().checkpoint?.artifacts).toEqual([]);
      await expect(h.retry()).resolves.toBe("target");
      expect(h.state()).toMatchObject({ posts: 1, artifactPosts: 1, enabled: false });
      expect(h.revisions).toHaveLength(3);
    }
  },
);

it("does not write memory when interrupted during the source read", async () => {
  const h = hosts();
  using _fetch = h.fetch;
  const controller = new AbortController();
  const read = h.fetch.getMockImplementation()!;
  h.fetch.mockImplementation(async (url, init) => {
    const response = await read(url, init);
    if (String(url).includes("/source/memory?path=")) controller.abort();
    return response;
  });
  await expect(h.move(undefined, { signal: controller.signal })).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(h.state()).toMatchObject({ enabled: true, posts: 1, memoryWrites: 0, artifactPosts: 0 });
  expect(h.saveRoutine).not.toHaveBeenCalled();
});

it("leaves the original running on cancellation after verification and reuses the paused copy", async () => {
  const h = hosts(undefined, true, bot, { botReadOnly: true, botAccessVersion: 3 });
  using _fetch = h.fetch;
  const controller = new AbortController();
  Object.defineProperty(controller.signal, "throwIfAborted", { value: undefined });
  await expect(
    h.move(undefined, {
      signal: controller.signal,
      creationSource: "mobile",
      onStep(step) {
        if (step === "pause") controller.abort();
      },
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(h.state()).toMatchObject({ enabled: true, created: { enabled: false } });
  expect(h.saveRoutine).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ enabled: false, creationSource: "mobile" }),
  );
  await expect(h.retry()).resolves.toBe("target");
  expect(h.state()).toMatchObject({ posts: 1, artifactPosts: 1, enabled: false });
  expect(h.saveRoutine).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  "skips whole routines with saved or broken inputs even on retry (history: %s)",
  async (includeHistory) => {
    const h = hosts("lost-routine", includeHistory);
    using _fetch = h.fetch;
    const base = h.routines[0]!;
    const pinned = {
      ...base,
      id: ScheduledTaskId.make("pinned"),
      matterInputs: { revision: 1, files: [{ artifactId: item.id, version: 2 }] },
    };
    const disabled = { ...pinned, id: ScheduledTaskId.make("disabled"), enabled: false };
    const broken = {
      ...base,
      id: ScheduledTaskId.make("broken"),
      matterInputs: { revision: 1, files: [], invalid: true },
    };
    const cleared = {
      ...base,
      id: ScheduledTaskId.make("cleared"),
      matterInputs: { revision: 2, files: [] },
    };
    for (const task of [pinned, disabled, broken]) {
      expect(routineOmission(task, bot, true, undefined)).toBe("inputs");
    }
    expect(routineOmission(cleared, bot, true, undefined)).toBeNull();
    h.routines.push(pinned, disabled, broken, cleared);
    await expect(h.move()).rejects.toThrow();
    await expect(h.retry()).resolves.toBe("target");
    expect(h.saveRoutine.mock.calls.map(([input]) => input.id)).toEqual([
      "scheduled-task:move:target:daily",
      "scheduled-task:move:target:cleared",
    ]);
    expect(h.state()).toMatchObject({ posts: 1, enabled: false, created: { enabled: false } });
  },
);

it.each([
  "disconnect",
  "busy",
  "source-replaced",
  "changed",
  "collision",
  "removed",
  "missing",
  "legacy",
  "invalid-count",
] as const)("does not pause the source or enable the copy on %s", async (fault) => {
  const h = hosts(fault);
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  expect(h.state().enabled).toBe(true);
  expect(h.state().created?.enabled).not.toBe(true);
});

it("protects open apps even when the browser disconnected, then reuses the paused copy after sleep", async () => {
  const h = hosts("late-apps");
  using _fetch = h.fetch;
  h.computer.appsOpen = true;
  await expect(h.move()).rejects.toMatchObject({ reason: "apps" });
  expect(h.state()).toMatchObject({ enabled: true, posts: 0 });
  h.computer.appsOpen = false;
  await expect(h.move()).rejects.toMatchObject({ reason: "apps" });
  const checkpoint = h.state().checkpoint;
  expect(checkpoint?.targetId).toBe("target");
  expect(h.state().enabled).toBe(true);
  await expect(h.retry()).rejects.toMatchObject({ reason: "apps" });
  expect(h.state().checkpoint).toBe(checkpoint);
  h.computer.appsOpen = false;
  await expect(h.retry()).resolves.toBe("target");
  expect(h.state()).toMatchObject({ posts: 1, artifactPosts: 1, enabled: false });
});

it("requires verified app status and released control before staging a move", async () => {
  const h = hosts("unknown-apps");
  using _fetch = h.fetch;
  h.computer.awake = true;
  await expect(h.move()).rejects.toMatchObject({ reason: "unavailable" });
  h.computer.controller = "another-device";
  await expect(h.retry()).rejects.toMatchObject({ reason: "control" });
  expect(h.state()).toMatchObject({ enabled: true, posts: 0 });
  h.computer.controller = "bot";
  h.computer.mode = "browser";
  await expect(h.retry("unknown-apps")).resolves.toBe("target");
});

it("moves a bot without Computer access without asking for a desktop", async () => {
  const h = hosts(undefined, false, {
    ...bot,
    grants: { ...bot.grants, browser: false, desktopApps: false },
  });
  using _fetch = h.fetch;
  await expect(h.move()).resolves.toBe("target");
  expect(h.fetch.mock.calls.some(([url]) => String(url).endsWith("/computer"))).toBe(false);
});

it.each([false, true])(
  "resumes history after a lost revision response without repeating a write (protected: %s)",
  async (locked) => {
    const h = hosts(
      "lost-version",
      true,
      bot,
      locked ? { botReadOnly: true, botAccessVersion: 3 } : undefined,
    );
    using _fetch = h.fetch;
    await expect(h.move()).rejects.toThrow();
    expect(h.state().enabled).toBe(true);
    expect(h.revisions.length).toBe(2);
    expect(h.state().checkpoint?.history).toEqual([{ id: item.id, version: 3 }]);
    if (locked) {
      h.revisions[1]!.botAccessVersion = 2;
      await expect(h.retry()).rejects.toThrow();
      h.revisions[1]!.botAccessVersion = 0;
    }
    await expect(h.retry("different-version")).rejects.toThrow();
    expect(h.state().enabled).toBe(true);
    expect(h.revisions.length).toBe(2);
    await expect(h.retry()).resolves.toBe("target");
    expect(h.revisions.map(({ version, title, content }) => [version, title, content])).toEqual([
      [1, "First report", "week one"],
      [2, "Second report", "week two"],
      [3, "Report", "text"],
    ]);
    expect(h.state()).toMatchObject({ posts: 1, artifactPosts: 1, enabled: false });
    if (locked) {
      for (const revision of h.revisions)
        expect(revision).toMatchObject({ botReadOnly: true, botAccessVersion: 0 });
    }
  },
);

it("checks destination support before writing private work, including on a host with no bots", async () => {
  const h = hosts("legacy-target", false, bot, { botReadOnly: true, botAccessVersion: 1 });
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  expect(h.state().posts).toBe(0);
  await expect(h.retry("empty-legacy-target")).rejects.toThrow();
  expect(h.state()).toMatchObject({ enabled: true, posts: 1, memoryWrites: 0, artifactPosts: 0 });
});

it("allows a newly writable artifact to move to an older destination", async () => {
  const h = hosts("legacy-target", false, bot, { botReadOnly: false, botAccessVersion: 2 });
  using _fetch = h.fetch;
  await expect(h.move()).resolves.toBe("target");
  expect(h.state().artifactPosts).toBe(1);
});

it("checks current access even on a historical read and rechecks the copy before pausing", async () => {
  const h = hosts("changed-source-access", true, bot, { botReadOnly: true, botAccessVersion: 3 });
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  expect(h.state().artifactPosts).toBe(0);
  await expect(h.retry("late-access")).rejects.toThrow();
  expect(h.state()).toMatchObject({ enabled: true, artifactPosts: 1 });
});

it("binds a lost create to the reviewed source access and refuses a writable orphan on retry", async () => {
  const access = { botReadOnly: true, botAccessVersion: 1 };
  const h = hosts("lost-artifact", false, bot, access);
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  expect(h.state().checkpoint?.artifacts).toEqual([]);
  access.botAccessVersion = 3;
  await expect(h.retry()).rejects.toThrow();
  access.botAccessVersion = 1;
  h.revisions[0]!.botReadOnly = false;
  await expect(h.retry()).rejects.toThrow();
  expect(h.state()).toMatchObject({ enabled: true, posts: 1, artifactPosts: 1 });
  h.revisions[0]!.botReadOnly = true;
  await expect(h.retry()).resolves.toBe("target");
  expect(h.state().artifactPosts).toBe(1);
});

it.each(["disconnect", "lost-artifact", "lost-routine", "lost-pause"] as const)(
  "rechecks the same staged bot after %s without duplicating artifacts or schedules",
  async (fault) => {
    const h = hosts(fault);
    using _fetch = h.fetch;
    await expect(h.move()).rejects.toThrow();
    expect(h.state().enabled).toBe(fault !== "lost-pause");
    expect(h.state().checkpoint?.targetId).toBe("target");
    await expect(h.retry()).resolves.toBe("target");
    expect(h.state()).toMatchObject({
      enabled: false,
      posts: 1,
      artifactPosts: 1,
      created: { enabled: false },
    });
    expect(h.saved.size).toBe(1);
    expect(h.saveRoutine).toHaveBeenCalledTimes(1);
    expect([...h.saved.values()][0]).toMatchObject({
      enabled: false,
      prompt: `Update Matter artifact ${copyId}. Brief me`,
    });
  },
);

it.each(["edited", "resumed"] as const)("leaves a %s target alone on retry", async (fault) => {
  const h = hosts("disconnect");
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  await expect(h.retry(fault)).rejects.toThrow();
  expect(h.state()).toMatchObject({ enabled: true, posts: 1, memoryWrites: 1, artifactPosts: 0 });
});

it("withholds completion when the journal changes as the original pauses", async () => {
  const h = hosts("late-journal");
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  expect(h.state()).toMatchObject({
    enabled: false,
    created: { enabled: false },
    checkpoint: { targetId: "target" },
    journal: false,
  });
  await expect(h.retry("late-journal")).resolves.toBe("target");
  expect(h.state()).toMatchObject({ journal: true, posts: 1, artifactPosts: 1, enabled: false });
  expect(h.saveRoutine).toHaveBeenCalledTimes(1);
});

it("lists only this bot’s granted inboxes, excluding unbound and other bots’ accounts", () => {
  const grant = { botId: bot.id, mode: "read" };
  const account = { email: "work@example.org", connector: "Work", grants: [grant] };
  const state = {
    mcp: true,
    accounts: [
      account,
      { ...account, email: "session@example.org", botId: bot.id },
      { ...account, email: "other-session@example.org", botId: "other" },
      { ...account, email: "other@example.org", grants: [{ ...grant, botId: "other" }] },
      { ...account, email: "ungranted@example.org", grants: [] },
      { email: "legacy@example.org", grants: [grant] },
    ],
  };
  expect(transferMailboxes(state, bot.id)).toEqual(["work@example.org", "session@example.org"]);
  expect(transferMailboxes({ accounts: [account] }, bot.id)).toBeNull();
});

it("keeps only granted app names and posting permissions in the reconnect review", () => {
  const state = {
    perTool: true,
    servers: [{ name: "Other", summary: "private command", enabled: true }],
    connections: [{ server: "Work", tools: [], listError: "private details", updatedAt: "today" }],
  };
  expect(transferAppNames(state)).toEqual(["Work"]);
  expect(transferAppNames({ bot })).toBeNull();
  expect(
    transferPostingChannels({
      ...bot,
      grants: { ...bot.grants, slack: true, discord: false, telegram: true },
    }),
  ).toEqual(["Slack", "Telegram"]);
});

it("leaves matching app names to check and only flags missing or disabled apps on a known destination", () => {
  const apps = ["calendar", "drive", "sheets"];
  expect(
    transferAppReview(apps, { calendar: { enabled: true }, drive: { enabled: false } }),
  ).toEqual({
    check: ["calendar"],
    missing: ["drive", "sheets"],
  });
  expect(transferAppReview(apps, undefined)).toEqual({ check: apps, missing: [] });
});

it("can reopen a checkpoint without retaining content, grants or connection details", async () => {
  const h = hosts("lost-routine", false, bot, { botReadOnly: true, botAccessVersion: 1 });
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  const checkpoint = h.state().checkpoint!;
  const key = "move-test";
  writeLocalStorageValue(key, checkpoint, null, TransferCheckpoint);
  const saved = readLocalStorageValue(key, null, TransferCheckpoint);
  writeLocalStorageValue(key, null, null, TransferCheckpoint);
  expect(saved).toEqual(checkpoint);
  expect(JSON.stringify(saved)).not.toMatch(
    /headers|https|grants|Remember|Watch this|Brief|Report|school/,
  );
});

it("refuses to replace a routine someone enabled on the staged bot", async () => {
  const h = hosts("lost-routine");
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  await expect(h.retry("active-routine")).rejects.toThrow();
  expect(h.state().enabled).toBe(true);
  expect(h.saveRoutine).toHaveBeenCalledTimes(1);
});

it("does not accept a staged routine that gained saved inputs after a lost reply", async () => {
  const h = hosts("lost-routine");
  using _fetch = h.fetch;
  await expect(h.move()).rejects.toThrow();
  const saved = [...h.saved.values()][0]!;
  h.saved.set(saved.id, {
    ...saved,
    matterInputs: { revision: 1, files: [{ artifactId: copyId, version: 1 }] },
  });
  await expect(h.retry()).rejects.toThrow();
  expect(h.state().enabled).toBe(true);
  expect(h.saveRoutine).toHaveBeenCalledTimes(1);
});

it("recovers a lost Documents upload from saved hashes without overwriting or copying unselected files", async () => {
  const h = hosts("lost-upload");
  using _fetch = h.fetch;
  const selected = await h.documents();
  expect(selected[0]?.sha256).toBe(
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  await expect(h.move(selected)).rejects.toMatchObject({ reason: "destination" });
  expect(h.state().enabled).toBe(true);
  const key = "move-documents-test";
  writeLocalStorageValue(key, h.state().checkpoint!, null, TransferCheckpoint);
  const saved = readLocalStorageValue(key, null, TransferCheckpoint);
  writeLocalStorageValue(key, null, null, TransferCheckpoint);
  expect(saved?.documents).toEqual(selected);
  expect(JSON.stringify(saved)).not.toMatch(/Private.txt|YWJj|"data"/);
  await expect(h.move([])).rejects.toThrow();
  await expect(h.retry("document-changed")).rejects.toMatchObject({ reason: "source" });
  expect(h.state().enabled).toBe(true);
  await expect(h.retry()).resolves.toBe("target");
  expect(h.uploads).toEqual(["Plan.txt", "Empty.md"]);
  expect(Object.fromEntries(h.copies)).toEqual({
    "Plan.txt": "abc",
    "Empty.md": "",
    "Other.txt": "keep",
  });
  expect(h.originalsOnDisk.get("Plan.txt")).toBe("abc");
  expect(h.state()).toMatchObject({ posts: 1, enabled: false });
});

it.each([
  "document-unavailable",
  "document-conflict",
  "document-race",
  "document-corrupt",
  "document-late-edit",
] as const)("withholds completion on %s and leaves both copies intact", async (fault) => {
  const h = hosts(fault);
  using _fetch = h.fetch;
  await expect(h.move(await h.documents())).rejects.toMatchObject({
    reason:
      fault === "document-unavailable"
        ? "destination"
        : fault === "document-late-edit"
          ? "source"
          : "conflict",
  });
  expect(h.state().enabled).toBe(fault !== "document-late-edit");
  expect(h.originalsOnDisk.get("Plan.txt")).toBe("abc");
  if (fault === "document-unavailable") expect(h.state().created).toBeUndefined();
  if (fault === "document-conflict") {
    expect(h.uploads).toEqual([]);
    expect(h.copies.get("Plan.txt")).toBe("xyz");
  }
  if (fault === "document-race") {
    expect(h.uploads).toEqual(["Plan.txt"]);
    expect(h.copies.get("Plan.txt")).toBe("xyz");
  }
});

it("refuses a missing selection or a changed file before creating a paused bot", async () => {
  const h = hosts();
  using _fetch = h.fetch;
  const selected = await h.documents();
  h.originalsOnDisk.set("Plan.txt", "xyz");
  await expect(h.move(selected)).rejects.toMatchObject({ reason: "source", file: "Plan.txt" });
  h.originalsOnDisk.delete("Plan.txt");
  await expect(h.move(selected)).rejects.toMatchObject({ reason: "source", file: "Plan.txt" });
  expect(h.state()).toMatchObject({ enabled: true, posts: 0 });
});

it("transfers SQLite 3-file bots with populated USER.md, ARCHIVE.md, behavior settings, scratchpad, and routine inChat cleanly across resumes", async () => {
  const richBot: MatterBotWithActivity = {
    ...bot,
    description: "Monitors deploys",
    replyMode: "messages",
    dailyCheckIns: true,
  };
  let enabled = true;
  let created: MatterBotWithActivity | undefined;
  let checkpoint: TransferCheckpoint | undefined;
  let failOnce = true;
  const sourceMemory = new Map([
    ["IDENTITY.md", { sha256: "id-src", content: `# ${richBot.name}\n\n${richBot.rolePrompt}\n` }],
    ["MEMORY.md", { sha256: "mem-src", content: "Remember deploy window\n" }],
    ["USER.md", { sha256: "user-src", content: "Keep answers brief\n" }],
    [
      "ARCHIVE.md",
      { sha256: "arch-src", content: "Old incident (saved 2026-01-01, ends 2026-01-02)\n" },
    ],
  ]);
  const destMemory = new Map([
    ["IDENTITY.md", { sha256: "id-src", content: `# ${richBot.name}\n\n${richBot.rolePrompt}\n` }],
    ["MEMORY.md", { sha256: "mem-seed", content: "# Memory\n" }],
    ["USER.md", { sha256: "user-seed", content: "" }],
  ]);
  const sourceScratchpad = [
    {
      id: "sp-1",
      botId: richBot.id,
      title: "Follow up on build",
      notes: "Check staging",
      status: "open" as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  const destScratchpad: typeof sourceScratchpad = [];
  const savedRoutines = new Map<string, ScheduledTask>();
  const saveRoutine = vi.fn(async (input: ScheduledTaskUpsertInput) => {
    const stored = { ...input, lastRunStatus: "never" } as ScheduledTask;
    savedRoutines.set(input.id!, stored);
    return stored;
  });
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const { origin, pathname, searchParams } = new URL(String(url));
    const remote = origin === destination.config.baseUrl;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (pathname.endsWith("/computer")) {
      return Response.json({
        controller: "bot",
        site: null,
        peers: [],
        egress: null,
        mode: "desktop",
        awake: false,
        appsOpen: false,
      });
    }
    if (pathname.endsWith("/scratchpad")) {
      if (remote && body) {
        const added = {
          id: `sp-dst-${destScratchpad.length + 1}`,
          botId: "target",
          title: body.title,
          notes: body.notes ?? "",
          status: "open" as const,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        };
        destScratchpad.push(added);
        return Response.json({ item: added }, { status: 201 });
      }
      return Response.json({ items: remote ? destScratchpad : sourceScratchpad });
    }
    if (pathname.endsWith("/memory")) {
      const store = remote ? destMemory : sourceMemory;
      const reqPath = searchParams.get("path");
      if (reqPath) {
        const entry = store.get(reqPath)!;
        return Response.json({
          file: {
            path: reqPath,
            sha256: entry.sha256,
            bytes: entry.content.length,
            updatedAt: "2026-01-01",
          },
          content: entry.content,
        });
      }
      if (remote && body) {
        if (body.path === "ARCHIVE.md" && failOnce) {
          failOnce = false;
          throw new Error("mid-transfer disconnect");
        }
        const sourceEntry = sourceMemory.get(body.path)!;
        destMemory.set(body.path, { sha256: sourceEntry.sha256, content: body.content });
        return Response.json({
          file: {
            path: body.path,
            sha256: sourceEntry.sha256,
            bytes: body.content.length,
            updatedAt: "2026-01-01",
          },
        });
      }
      return Response.json({
        files: Array.from(store, ([p, entry]) => ({
          path: p,
          sha256: entry.sha256,
          bytes: entry.content.length,
          updatedAt: "2026-01-01",
        })),
      });
    }
    if (pathname.endsWith("/artifacts")) {
      return Response.json({ artifacts: [], canProtect: true });
    }
    if (remote) {
      if (body) created = { ...body, id: "target", mainThreadId: "other", activity: "offline" };
      return Response.json({ bot: created });
    }
    if (body) enabled = false;
    return Response.json({
      bot: { ...richBot, enabled, activity: enabled ? "idle" : "offline" },
    });
  });
  using _fetch = fetchSpy;
  const run = () =>
    moveMatterBot({
      source,
      destination,
      bot: enabled ? richBot : { ...richBot, enabled, activity: "offline" },
      ...(checkpoint ? { resume: checkpoint } : {}),
      handle: richBot.handle,
      projectId: ProjectId.make("remote"),
      selection: { instanceId: ProviderInstanceId.make("remote"), model: "remote" },
      routines: [
        {
          ...regular,
          prompt: "Check status",
          inChat: true,
          threadMode: "continue",
          sendMode: "queue",
        } as ScheduledTask,
      ],
      scratchId: null,
      onStaged: () => {},
      onCheckpoint: (next) => {
        checkpoint = next;
      },
      readDestinationRoutines: () => [...savedRoutines.values()],
      saveRoutine,
    });

  // First attempt disconnects after USER.md before ARCHIVE.md.
  await expect(run()).rejects.toThrow("mid-transfer disconnect");
  expect(destMemory.get("USER.md")?.content).toBe("Keep answers brief\n");
  // Resume finishes cleanly without duplicating scratchpad items or failing on populated USER.md.
  await expect(run()).resolves.toBe("target");
  expect(created).toMatchObject({
    description: "Monitors deploys",
    replyMode: "messages",
    dailyCheckIns: true,
  });
  expect(destMemory.get("ARCHIVE.md")?.content).toContain("Old incident");
  expect(destScratchpad).toHaveLength(1);
  expect(saveRoutine).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      inChat: true,
      threadMode: "continue",
      sendMode: "queue",
    }),
  );
});

it("allows legacy 2-file source transfers onto fresh 3-file SQLite destinations while refusing edited destination USER.md", async () => {
  let destUserContent = "";
  let enabled = true;
  let created: MatterBotWithActivity | undefined;
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const { origin, pathname, searchParams } = new URL(String(url));
    const remote = origin === destination.config.baseUrl;
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (pathname.endsWith("/computer")) {
      return Response.json({
        controller: "bot",
        site: null,
        peers: [],
        egress: null,
        mode: "desktop",
        awake: false,
        appsOpen: false,
      });
    }
    if (pathname.endsWith("/scratchpad")) return Response.json({ items: [] });
    if (pathname.endsWith("/artifacts")) return Response.json({ artifacts: [], canProtect: true });
    if (pathname.endsWith("/memory")) {
      const reqPath = searchParams.get("path");
      if (remote && reqPath === "USER.md") {
        return Response.json({
          file: {
            path: "USER.md",
            sha256: "user-seed",
            bytes: destUserContent.length,
            updatedAt: "2026-01-01",
          },
          content: destUserContent,
        });
      }
      if (reqPath === "MEMORY.md") {
        return Response.json({
          file: { path: "MEMORY.md", sha256: "mem-same", bytes: 9, updatedAt: "2026-01-01" },
          content: "# Memory\n",
        });
      }
      if (reqPath === "IDENTITY.md") {
        const content = `# ${bot.name}\n\n${bot.rolePrompt}\n`;
        return Response.json({
          file: {
            path: "IDENTITY.md",
            sha256: "id-same",
            bytes: content.length,
            updatedAt: "2026-01-01",
          },
          content,
        });
      }
      const baseFiles = [
        { path: "IDENTITY.md", sha256: "id-same", bytes: 1, updatedAt: "2026-01-01" },
        { path: "MEMORY.md", sha256: "mem-same", bytes: 9, updatedAt: "2026-01-01" },
      ];
      return Response.json({
        files: remote
          ? [
              ...baseFiles,
              {
                path: "USER.md",
                sha256: "user-seed",
                bytes: destUserContent.length,
                updatedAt: "2026-01-01",
              },
            ]
          : baseFiles,
      });
    }
    if (remote) {
      if (body) created = { ...body, id: "target", mainThreadId: "other", activity: "offline" };
      return Response.json({ bot: created });
    }
    if (body) enabled = false;
    return Response.json({
      bot: { ...bot, enabled, activity: enabled ? "idle" : "offline" },
    });
  });
  using _fetch = fetchSpy;
  const run = () =>
    moveMatterBot({
      source,
      destination,
      bot: enabled ? bot : { ...bot, enabled, activity: "offline" },
      handle: bot.handle,
      projectId: ProjectId.make("remote"),
      selection: { instanceId: ProviderInstanceId.make("remote"), model: "remote" },
      routines: [],
      scratchId: null,
      onStaged: () => {},
      saveRoutine: async () => {},
    });

  // Untouched empty USER.md on SQLite destination succeeds.
  await expect(run()).resolves.toBe("target");

  // Non-empty edited USER.md on destination is refused.
  enabled = true;
  destUserContent = "Manual destination edit";
  await expect(run()).rejects.toThrow();
});
