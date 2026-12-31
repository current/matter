import {
  EnvironmentId,
  MessageId,
  ProjectId,
  RunId,
  ScheduledTaskId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  MATTER_DESKTOP_FILE_BYTES,
  matterBotMainThreadId,
  matterBotTopicThreadId,
} from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import { documentArchiveBytes } from "@t3tools/shared/matterDocumentArchive";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { makeThreadFixture } from "../../../test-fixtures";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { attachDocumentToDraft } from "./matterDocumentDraft";
import {
  botDocumentThread,
  copyDocument,
  documentBytes,
  documentSource,
  downloadDocumentArchive,
  ownsBotDocuments,
  readDocumentSource,
} from "./matterBotDocuments.logic";
import { artifactCardsByRun } from "./MatterArtifactTurnCards";
import {
  botArtifactOrigin,
  botFileFormat,
  matchesBotFileFilter,
  matterBotArtifactFiles,
  matterBotFiles,
} from "./matterBotFiles.logic";

vi.mock("../../matterDesign/lib/downloadBlob", () => ({ downloadBlob: vi.fn() }));

const threadId = ThreadId.make("bot");
const other = ThreadId.make("parent");
const ref = { environmentId: EnvironmentId.make("remote"), threadId };

function row(
  position: number,
  item: Partial<OrchestrationV2ProjectedTurnItem["item"]>,
): OrchestrationV2ProjectedTurnItem {
  const id = TurnItemId.make("item-" + position);
  return {
    position,
    visibility: "local",
    sourceItemId: id,
    sourceThreadId: threadId,
    item: {
      id,
      threadId,
      status: "completed",
      updatedAt: DateTime.makeUnsafe(position * 1000),
      ...item,
    } as OrchestrationV2ProjectedTurnItem["item"],
  };
}

const upload = {
  type: "file",
  id: "upload",
  name: "report.pdf",
  sizeBytes: 300,
  mimeType: "application/pdf",
};

it("accepts only the bot's own visible files and pins remote media to its host", () => {
  const inherited = row(1, { type: "user_message", attachments: [upload] });
  const files = matterBotFiles(
    ref,
    [
      { ...inherited, visibility: "inherited", sourceThreadId: other },
      row(2, { type: "assistant_message", threadId: other, text: "[other](/tmp/other.zip)" }),
      row(3, {
        type: "command_execution",
        input: "cat /tmp/raw.txt",
        output: "[result](/tmp/output.png)",
      }),
      row(4, {
        type: "assistant_message",
        text: [
          "[web](https://example.org/report.pdf) [network](//example.org/file.jpg)",
          "[share](file://example.org/share/plan.png) [escape](%2e%2e/hidden.txt)",
          "[script](javascript:alert(1)) [inline](data:image/png;base64,AA)",
          "`[example](/tmp/example.txt)` /tmp/path.txt",
          "![image](</tmp/Final%20draft.png>)",
          "[notes][report] [saved](sandbox:/mnt/data/export.csv)",
          "[duplicate](file:///tmp/Final%20draft.png)",
          "",
          "[report]: ./out/notes%20v2.md",
          "[unused]: /tmp/unused.docx",
        ].join("\n"),
      }),
    ],
    "/repo",
    [],
  );
  expect(files).toMatchObject([
    {
      name: "Final draft.png",
      source: "linked",
      asset: {
        environmentId: ref.environmentId,
        resource: { _tag: "media-file", path: "/tmp/Final draft.png", threadId, hostOnly: true },
      },
    },
    {
      name: "notes v2.md",
      asset: {
        resource: { path: "/repo/out/notes v2.md", disposition: "attachment", hostOnly: true },
      },
    },
    {
      name: "export.csv",
      asset: { resource: { path: "/mnt/data/export.csv", threadId, hostOnly: true } },
    },
  ]);
});

it("matches each saved revision to its own local reply, excluding inherited runs and other bots", () => {
  const artifact = {
    id: "241ed42c-58b8-4491-91d1-de832eea057e",
    botId: "scout",
    kind: "react",
    title: "Renamed in another chat",
    version: 3,
    createdAt: "2026-12-11T09:00:00Z",
    updatedAt: "2026-12-12T09:00:00Z",
    turns: [
      { runId: "one", version: 1, title: "Map", excerpt: "" },
      { runId: "two", version: 2, title: "Trail map", excerpt: "" },
      { runId: "other", version: 3, title: "Renamed in another chat", excerpt: "" },
    ],
  } as const;
  const cards = artifactCardsByRun([artifact, { ...artifact, botId: "another", id: "unrelated" }]);
  const reply = (
    i: number,
    runId: string,
    extra: Partial<
      Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "assistant_message" }>
    > = {},
  ) =>
    row(i, {
      type: "assistant_message",
      parentItemId: null,
      streaming: false,
      messageId: MessageId.make("reply-" + i),
      runId: RunId.make(runId),
      ...extra,
    });
  const entries = matterBotArtifactFiles(
    ref,
    artifact.botId,
    [
      reply(1, "one"),
      reply(2, "one"),
      reply(3, "two"),
      { ...reply(4, "other"), visibility: "inherited" },
      { ...reply(5, "other"), sourceThreadId: other },
      reply(6, "other", { threadId: other }),
      reply(7, "two", { delivery: "async" }),
      reply(8, "two", { parentItemId: TurnItemId.make("child") }),
      reply(9, "two", { streaming: true }),
    ],
    cards,
  );
  expect(entries).toMatchObject([
    { name: "Map", version: 1, messageId: "reply-2", artifact },
    { name: "Trail map", version: 2, messageId: "reply-3", artifact },
  ]);
  expect(entries.filter((entry) => matchesBotFileFilter(entry, "bot", "react"))).toEqual(entries);
  expect(entries.filter((entry) => matchesBotFileFilter(entry, "uploads", "all"))).toEqual([]);
  expect(entries.filter((entry) => matchesBotFileFilter(entry, "all", "file:REACT"))).toEqual([]);
});

it("returns to Files only within the chat and host session that opened the artifact", () => {
  const topic = { ...ref, threadId: matterBotTopicThreadId("review") };
  const panel = { ...topic, sessionId: "original" };
  expect(botArtifactOrigin(panel, topic, "original")).toBe("files");
  expect(botArtifactOrigin(panel, ref, "original")).toBeNull();
  expect(
    botArtifactOrigin(panel, { ...topic, environmentId: EnvironmentId.make("local") }, "original"),
  ).toBeNull();
  expect(botArtifactOrigin(panel, topic, "reconnected")).toBeNull();
  expect(botArtifactOrigin(panel, null, "original")).toBeNull();
  expect(botArtifactOrigin("chat", topic, "original")).toBe("chat");
});

it("filters replies by format independently of source and saved artifact kind", () => {
  const csv = { ...upload, name: "Wetland log v1.CSV", mimeType: "application/vnd.ms-excel" };
  const files = matterBotFiles(
    ref,
    [
      row(0, {
        type: "user_message",
        scheduledTaskId: ScheduledTaskId.make("morning"),
        attachments: [{ ...csv, id: "pinned", name: "Survey v1.csv" }],
      }),
      row(1, { type: "user_message", attachments: [csv] }),
      row(2, {
        type: "assistant_message",
        text: "",
        attachments: [
          { ...csv, id: "reply", name: "Wetland log v1.csv" },
          {
            ...upload,
            id: "docx",
            name: "Wetland log v1.docx",
            mimeType: "application/octet-stream",
          },
          { ...upload, id: "doc", name: "Wetland log.doc", mimeType: "application/msword" },
        ],
      }),
    ],
    "/repo",
    [],
  );
  const doc = {
    name: "Wetland log",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  };
  expect(new Set(files.map(botFileFormat))).toEqual(new Set(["CSV", "DOCX", "DOC"]));
  expect(botFileFormat(doc)).toBe("DOCX");
  expect(botFileFormat({ name: "download", mimeType: "text/csv; charset=utf-8" })).toBe("CSV");
  expect(files.filter((file) => matchesBotFileFilter(file, "bot", "file:CSV"))).toMatchObject([
    { source: "attachment", name: "Wetland log v1.csv" },
    { source: "routine", name: "Survey v1.csv" },
  ]);
  expect(files.filter((file) => matchesBotFileFilter(file, "uploads", "file:CSV"))).toMatchObject([
    { source: "upload" },
  ]);
  expect(files.filter((file) => matchesBotFileFilter(file, "all", "file:DOCX"))).toMatchObject([
    { name: "Wetland log v1.docx" },
  ]);
  expect(files.filter((file) => matchesBotFileFilter(file, "all", "doc"))).toEqual([]);
});

it("keeps uploads and replies distinct from same-named workspace files, retiring moved and deleted paths", () => {
  const files = matterBotFiles(
    ref,
    [
      row(1, { type: "user_message", attachments: [upload] }),
      row(2, {
        type: "file_change",
        changes: [
          { operation: "add", path: "out/report.pdf" },
          { operation: "add", path: "draft.txt" },
          { operation: "update", path: "/tmp/unrelated.txt" },
        ],
      }),
      row(3, {
        type: "assistant_message",
        text: "[report](./out/report.pdf#L10) [old](draft.txt)",
        attachments: [{ ...upload, id: "reply" }],
      }),
      row(4, {
        type: "file_change",
        changes: [
          { operation: "delete", path: "draft.txt" },
          { operation: "move", oldPath: "out/report.pdf", path: "final/report.pdf" },
        ],
      }),
      row(5, { type: "file_change", status: "failed", fileName: "failed.txt" }),
    ],
    "/repo",
    [],
  );
  expect(files).toMatchObject([
    { name: "report.pdf", asset: { resource: { path: "/repo/final/report.pdf" } } },
    { name: "report.pdf", source: "attachment", asset: { attachmentId: "reply" } },
    { name: "report.pdf", source: "upload", asset: { attachmentId: "upload" } },
  ]);
});

it("only offers Documents for the enabled bot's own project and direct chats with both grants", () => {
  const id = "editor";
  const projectId = ProjectId.make("expected");
  const mainThreadId = matterBotMainThreadId(id);
  const target = { ...ref, threadId: mainThreadId };
  const grants = {
    delegate: false,
    createBots: false,
    browser: true,
    desktopApps: true,
    messageBots: false,
  };
  const bot = { id, mainThreadId, projectId, enabled: true, archivedAt: null, grants };
  const main = makeThreadFixture({ environmentId: ref.environmentId, id: mainThreadId, projectId });
  expect(botDocumentThread(target, undefined, target)).toEqual(target);
  expect(ownsBotDocuments(bot, id, target, main, main)).toBe(true);
  const topic = { ...ref, threadId: matterBotTopicThreadId("review") };
  const chat = makeThreadFixture({
    environmentId: ref.environmentId,
    id: topic.threadId,
    projectId,
    lineage: main.lineage,
  });
  const owner = { ...bot, topicsSupported: true };
  expect(ownsBotDocuments(owner, id, topic, chat, main)).toBe(true);
  expect(ownsBotDocuments(bot, id, topic, chat, main)).toBe(false);
  expect(ownsBotDocuments(owner, id, topic, chat, null)).toBe(false);
  expect(ownsBotDocuments(owner, id, topic, main, main)).toBe(false);
  const moved = { ...chat, projectId: ProjectId.make("moved") };
  expect(ownsBotDocuments({ ...owner, projectId: null }, id, topic, moved, main)).toBe(false);
  const unrelated = makeThreadFixture({
    environmentId: ref.environmentId,
    id: topic.threadId,
    projectId,
  });
  expect(ownsBotDocuments(owner, id, topic, unrelated, main)).toBe(false);
  for (const change of [
    { id: "another" },
    { projectId: ProjectId.make("moved") },
    { enabled: false },
    { archivedAt: "2026-12-12" },
    { mainThreadId: other },
    { grants: { ...grants, browser: false } },
    { grants: { ...grants, desktopApps: false } },
  ])
    expect(ownsBotDocuments({ ...owner, ...change }, id, topic, chat, main)).toBe(false);
});

it("keeps Documents reads pinned to the chat and host and never upgrades filesystem access", () => {
  const files = matterBotFiles(
    ref,
    [
      row(1, { type: "user_message", attachments: [upload] }),
      row(2, { type: "assistant_message", text: "[file](/tmp/report.pdf)" }),
    ],
    "/repo",
    [],
  );
  const hostFile = files[0]!;
  const attachment = files[1]!;
  expect(documentSource(hostFile, ref, true)).toMatchObject({
    hostOnly: true,
    disposition: "attachment",
    threadId,
  });
  expect(documentSource(hostFile, ref, false)).toBeNull();
  expect(documentSource(attachment, ref, false)).toMatchObject({
    attachmentId: "upload",
    disposition: "attachment",
  });
  for (const file of files) {
    expect(
      documentSource(file, { ...ref, environmentId: EnvironmentId.make("local") }, true),
    ).toBeNull();
    expect(documentSource(file, { ...ref, threadId: other }, true)).toBeNull();
    expect(
      documentSource({ ...file, sizeBytes: MATTER_DESKTOP_FILE_BYTES + 1 }, ref, true),
    ).toBeNull();
    for (const name of ["../bad.pdf", "open.sh", "界".repeat(80) + ".txt"]) {
      expect(documentSource({ ...file, name }, ref, true)).toBeNull();
    }
  }
});

it("bounds unknown-size streams and checks the selected document before staging bytes", async () => {
  const bytes = new Uint8Array([0, 127, 128, 255]);
  const file = { name: "scan.pdf", bytes: bytes.length, updatedAt: "2026-12-12" };
  const transfer = {
    name: file.name,
    ...(await readDocumentSource(new Response(bytes), file.bytes)),
  };
  expect(documentBytes(file, transfer)).toEqual(bytes);
  expect(() => documentBytes(file, { ...transfer, name: "other.pdf" })).toThrow();
  expect(() => documentBytes({ ...file, bytes: 3 }, transfer)).toThrow();
  await expect(readDocumentSource(new Response(bytes), 5)).rejects.toThrow();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(MATTER_DESKTOP_FILE_BYTES));
      controller.enqueue(bytes);
      controller.close();
    },
  });
  await expect(readDocumentSource(new Response(body))).rejects.toThrow(RangeError);
});

function archiveFixture() {
  const config = { baseUrl: "https://host.example", headers: { authorization: "Bearer fixture" } };
  const path = "/api/mattr/native-bots/editor/computer";
  const files = ["plan.txt", "notes.md"].map((name, index) => ({
    name,
    bytes: 2,
    updatedAt: "2026-12-12T12:00:00.000Z",
    revision: String(index).repeat(64),
  }));
  const bytes = new Uint8Array(
    documentArchiveBytes(files, [new Uint8Array([0, 255]), new Uint8Array([1, 2])]),
  );
  const response = () => new Response(bytes, { headers: { "Content-Type": "application/zip" } });
  const target = { config, path, validate: vi.fn(async () => true) };
  const owner = new AbortController();
  const start = (selected = files) =>
    downloadDocumentArchive(target, "bot", selected, owner.signal);
  return {
    target,
    start,
    owner,
    files,
    bytes,
    response,
    download: vi.mocked(downloadBlob).mockClear(),
  };
}

it("downloads one verified ZIP from the reviewed host and suppresses handoff after a control, access or session change", async () => {
  const { target, start, owner, files, bytes, response, download } = archiveFixture();
  const computer = target.config.baseUrl + target.path;
  let controller = "you";
  using _fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (url === computer && init?.method === "GET")
      return Response.json({
        mode: "desktop",
        desktopApps: true,
        site: null,
        egress: null,
        peers: [],
        controller,
      });
    expect(url).toBe(computer + "/documents/archive");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      target.config.headers.authorization,
    );
    expect(JSON.parse(String(init?.body))).toEqual({ files });
    return response();
  });
  expect(await start()).toBe("access");
  controller = "bot";
  target.validate.mockResolvedValueOnce(false);
  expect(await start()).toBe("access");
  target.validate.mockImplementationOnce(async () => {
    owner.abort();
    return true;
  });
  await expect(start()).rejects.toThrow();
  expect(download).not.toHaveBeenCalled();
  expect(await downloadDocumentArchive(target, "bot", files, new AbortController().signal)).toBe(
    "started",
  );
  expect(download).toHaveBeenCalledOnce();
  const [blob, name] = download.mock.calls[0]!;
  expect(name).toMatch(/\.zip$/);
  expect(blob.type).toBe("application/zip");
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
});

it("never retries changed documents, falls back to single files or hands off a partial ZIP", async () => {
  const { start, files, bytes, response, download } = archiveFixture();
  using fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  expect(await start([files[0]!, { ...files[0]!, name: "PLAN.TXT" }])).toBe("invalid");
  expect(fetch).not.toHaveBeenCalled();
  fetch.mockResolvedValueOnce(new Response(null, { status: 409 }));
  expect(await start()).toBe("changed");
  fetch.mockResolvedValueOnce(new Response(null, { status: 413 }));
  expect(await start()).toBe("limit");
  fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await start()).toBe("access");
  const otherHost = response();
  Object.defineProperty(otherHost, "url", { value: "https://other.example/documents/archive" });
  fetch.mockResolvedValueOnce(otherHost);
  await expect(start()).rejects.toThrow();
  fetch.mockResolvedValueOnce(
    new Response(bytes.slice(0, -1), { headers: { "Content-Type": "application/zip" } }),
  );
  await expect(start()).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(5);
  expect(download).not.toHaveBeenCalled();
});

it("appends only to the selected host and topic draft, preserving text and earlier attachments", async () => {
  const main = { ...ref, threadId: matterBotMainThreadId("draft") };
  const topic = { ...ref, threadId: matterBotTopicThreadId("review") };
  const local = { ...topic, environmentId: EnvironmentId.make("local") };
  const target = botDocumentThread(main, topic.threadId, topic)!;
  expect(target).toEqual(topic);
  expect(botDocumentThread(main, topic.threadId, null)).toBeNull();
  expect(botDocumentThread(main, topic.threadId, main)).toBeNull();
  expect(botDocumentThread(main, topic.threadId, local)).toBeNull();
  expect(botDocumentThread(main, matterBotTopicThreadId("new"), topic)).toBeNull();
  expect(botDocumentThread(main, undefined, topic)).toBeNull();
  const store = useComposerDraftStore.getState();
  store.setPrompt(topic, "Still editing");
  const original = new Uint8Array([65, 66]);
  expect(attachDocumentToDraft(topic, "existing.txt", original, 2)).toBe("added");
  expect(attachDocumentToDraft(target, "notes.txt", original, 1)).toBe("limit");
  expect(attachDocumentToDraft(target, "notes.txt", original, 2)).toBe("added");
  expect(attachDocumentToDraft(target, "notes.txt", new Uint8Array([1, 2]), 2)).toBe("duplicate");
  const draft = store.getComposerDraft(topic);
  expect(draft?.prompt).toBe("Still editing");
  expect(draft?.files.map((file) => file.name)).toEqual(["existing.txt", "notes.txt"]);
  expect(await draft?.files[1]?.file?.text()).toBe("AB");
  expect(store.getComposerDraft(main)).toBeNull();
  expect(store.getComposerDraft(local)).toBeNull();
  store.clearComposerContent(topic);
});

it("copies only the selected bytes on the same host, rechecks access and never retries a conflict", async () => {
  const file = matterBotFiles(
    ref,
    [row(1, { type: "assistant_message", text: "[plan](/tmp/plan.txt)" })],
    "/repo",
    [],
  )[0]!;
  const baseUrl = "https://host.example";
  const path = "/api/mattr/native-bots/editor/computer";
  const signal = new AbortController().signal;
  const source = baseUrl + "/asset";
  let allowed = false;
  const target = {
    config: { baseUrl, headers: {} },
    path,
    thread: ref,
    validate: async (_signal: AbortSignal, filesystem = false) => allowed && filesystem,
  };
  const copy = (url = source) => copyDocument(target, file, true, async () => url, signal);
  const documents = new Map<string, string>();
  let uploads = 0;
  using fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (url === source) return new Response(new Uint8Array([0, 255, 128]));
    expect(url).toBe(baseUrl + path + "/documents/upload");
    expect(init?.method).toBe("POST");
    uploads++;
    const body = JSON.parse(String(init?.body)) as { name: string; data: string };
    if (documents.has(body.name)) return Response.json({ error: "conflict" }, { status: 409 });
    documents.set(body.name, body.data);
    return Response.json({ name: body.name, bytes: 3 }, { status: 201 });
  });
  expect(await copy("https://another.example/asset")).toBe("source");
  expect(fetch).not.toHaveBeenCalled();
  expect(await copy()).toBe("access");
  expect(uploads).toBe(0);
  allowed = true;
  expect(await copy()).toBe("copied");
  expect(documents.get("plan.txt")).toBe("AP+A");
  documents.set("plan.txt", "edited");
  await expect(copy()).rejects.toMatchObject({ status: 409 });
  expect(uploads).toBe(2);
  expect(documents.get("plan.txt")).toBe("edited");
});
