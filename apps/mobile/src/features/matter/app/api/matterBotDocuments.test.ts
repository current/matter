import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_DESKTOP_FILE_BYTES,
  matterBotMainThreadId,
  matterBotTopicThreadId,
} from "@t3tools/contracts/matterNativeBots";
import { documentArchiveBytes } from "@t3tools/shared/matterDocumentArchive";
import { describe, expect, it, vi } from "vite-plus/test";

import { isForegroundHandoffActive } from "../../../../lib/foreground-handoff";
import { abortComposerDraftOperations } from "../../../../state/composerDraftOperations";
import type { BotConversationFile } from "../bots/botConversationFiles";
import {
  addBotArtifactFeedbackToDraft,
  addBotDocumentToDraft,
  pickBotDraftFiles,
} from "../bots/botDocumentDraft";
import { botDocuments } from "./matterBotDocuments";

const native = vi.hoisted(() => ({
  archive: vi.fn<typeof import("./matterBots").matterBotsDownload>(),
  authorize: vi.fn(),
  download: vi.fn(),
  copy: vi.fn(),
  append: vi.fn(),
  feedback: vi.fn(),
  pick: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  share: vi.fn(),
  remove: vi.fn(),
  send: vi.fn(),
}));

vi.mock("../../../../state/assets", () => ({ refreshAssetUrl: native.authorize }));
vi.mock("../../../../state/queued-run-edit", () => ({ getQueuedRunEdit: () => null }));
vi.mock("../../../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: () => ({ text: "keep this", attachments: [] }),
  waitForComposerDraftsLoaded: async () => {},
  appendComposerDraftAttachments: native.append,
  appendComposerDraftText: native.feedback,
}));
vi.mock("./matterBots", () => ({
  matterBotsRequest: native.send,
  matterBotsDownload: native.archive,
}));
vi.mock("../../../../lib/uuid", () => ({ uuidv4: () => "unique" }));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: native.pick }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: native.share }));
vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;
    readonly exists = true;
    constructor(root: { uri: string }, name: string) {
      this.uri = root.uri + "/" + name;
    }
    create() {}
    delete() {
      native.remove(this.uri);
    }
  }
  class File {
    static downloadFileAsync = native.download;
    readonly copy = native.copy;
    readonly uri: string;
    readonly exists = true;
    size = 1;
    readonly base64 = native.read;
    write(data: string | Uint8Array, options?: unknown) {
      if (typeof data !== "string") this.size = data.byteLength;
      return native.write(data, options);
    }
    constructor(source: Directory | string, name?: string) {
      this.uri = typeof source === "string" ? source : source.uri + "/" + name;
    }
    delete() {
      native.remove(this.uri);
    }
  }
  return {
    Directory,
    FileMode: {},
    File,
    Paths: { cache: { uri: "file:///cache" }, document: { uri: "file:///documents" } },
  };
});

const host = EnvironmentId.make("selected");
const bot = "my/bot";
const main = { environmentId: host, threadId: matterBotMainThreadId(bot) };
const topic = { environmentId: host, threadId: matterBotTopicThreadId("notes") };
const file = { name: "report.pdf", bytes: 1, updatedAt: "2026-12-01T00:00:00Z" };
const reviewed = [
  { ...file, revision: "a".repeat(64) },
  { ...file, name: "notes.txt", revision: "b".repeat(64) },
];
const picked = {
  name: file.name,
  uri: "file:///cache/DocumentPicker/00000000-0000-4000-8000-000000000000.pdf",
};

const computer = { desktopApps: true, controller: "bot", egress: null, peers: [], site: null };
const source: BotConversationFile = {
  key: "attachment:upload",
  name: file.name,
  location: "",
  sizeBytes: 1,
  at: 1,
  mimeType: "application/pdf",
  source: "upload",
  ...main,
  resource: {
    _tag: "attachment",
    attachmentId: "upload",
    fileName: file.name,
    mimeType: "application/pdf",
    disposition: "attachment",
  },
};

describe("bot computer documents", () => {
  it("shares only the reviewed ZIP and releases the temporary file after the native sheet closes", async () => {
    vi.clearAllMocks();
    const bytes = documentArchiveBytes(reviewed, [Uint8Array.of(1), Uint8Array.of(2)]);
    const { signal } = new AbortController();
    native.archive.mockImplementationOnce(async (_host, request) =>
      request.read(
        new Response(Uint8Array.from(bytes), { headers: { "content-type": "application/zip" } }),
        signal,
      ),
    );
    native.share.mockImplementationOnce(async () => {
      expect(isForegroundHandoffActive()).toBe(true);
      expect(native.remove).not.toHaveBeenCalled();
    });
    await botDocuments.shareArchive(host, bot, reviewed, signal, () => true);
    expect(native.archive).toHaveBeenCalledExactlyOnceWith(
      host,
      expect.objectContaining({
        path: "/api/mattr/native-bots/my%2Fbot/computer/documents/archive",
        postJson: { files: reviewed },
        accept: "application/zip",
        signal,
      }),
    );
    expect(native.write).toHaveBeenCalledWith(bytes, undefined);
    expect(native.share).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^file:\/\/\/cache\/matter-document-unique\/[^/]+\.zip$/),
      expect.anything(),
    );
    expect(native.remove).toHaveBeenCalledExactlyOnceWith("file:///cache/matter-document-unique");
    expect(isForegroundHandoffActive()).toBe(false);
    expect(native.send).not.toHaveBeenCalled();
  });

  it("never falls back to individual downloads for stale selections, conflicts or invalid ZIPs", async () => {
    vi.clearAllMocks();
    const { signal } = new AbortController();
    await botDocuments.shareArchive(host, bot, [file], signal, () => true);
    await botDocuments.shareArchive(host, bot, reviewed, signal, () => false);
    expect(native.archive).not.toHaveBeenCalled();
    const conflict = { status: 409 };
    native.archive
      .mockRejectedValueOnce(conflict)
      .mockImplementationOnce(async (_host, request) =>
        request.read(
          new Response("incomplete", { headers: { "content-type": "application/zip" } }),
          signal,
        ),
      );
    const share = () => botDocuments.shareArchive(host, bot, reviewed, signal, () => true);
    await expect(share()).rejects.toBe(conflict);
    await expect(share()).rejects.toThrow();
    expect(native.send).not.toHaveBeenCalled();
    expect(native.write).not.toHaveBeenCalled();
    expect(native.share).not.toHaveBeenCalled();
  });

  it("drops a ZIP on cancellation or loss of access during the write and cleans up on share failure", async () => {
    vi.clearAllMocks();
    const bytes = documentArchiveBytes(reviewed, [Uint8Array.of(1), Uint8Array.of(2)]);
    const controller = new AbortController();
    let allowed = true;
    const share = (signal: AbortSignal) =>
      botDocuments.shareArchive(host, bot, reviewed, signal, () => allowed);
    native.archive
      .mockResolvedValueOnce(bytes)
      .mockResolvedValueOnce(bytes)
      .mockResolvedValueOnce(bytes);
    native.write
      .mockImplementationOnce(() => controller.abort())
      .mockImplementationOnce(() => {
        allowed = false;
      });
    await share(controller.signal);
    await share(new AbortController().signal);
    expect(native.share).not.toHaveBeenCalled();
    expect(native.remove).toHaveBeenCalledTimes(2);
    allowed = true;
    native.share.mockRejectedValueOnce(new Error("share failed"));
    await expect(share(new AbortController().signal)).rejects.toThrow("share failed");
    expect(native.remove).toHaveBeenCalledTimes(3);
    expect(isForegroundHandoffActive()).toBe(false);
  });

  it("rejects cross-machine, oversized and invalid chat files before fetching any bytes", async () => {
    vi.clearAllMocks();
    const copy = (changes: Partial<BotConversationFile>) =>
      botDocuments.copyFromChat(
        main,
        bot,
        { ...source, ...changes },
        new AbortController().signal,
        () => true,
      );
    await expect(copy({ environmentId: EnvironmentId.make("other") })).resolves.toBe("changed");
    await expect(copy({ threadId: topic.threadId })).resolves.toBe("changed");
    await expect(
      copy({
        resource: {
          _tag: "media-file",
          hostOnly: true,
          path: "/report.pdf",
          threadId: topic.threadId,
          disposition: "attachment",
        },
      }),
    ).resolves.toBe("changed");
    await expect(copy({ sizeBytes: MATTER_DESKTOP_FILE_BYTES + 1 })).resolves.toBe("large");
    await expect(copy({ name: "../report.pdf" })).resolves.toBe("unsupported");
    await expect(copy({ name: "券".repeat(80) + ".txt" })).resolves.toBe("unsupported");
    expect(native.send).not.toHaveBeenCalled();
    native.send
      .mockResolvedValueOnce({ ...computer, desktopApps: false })
      .mockResolvedValueOnce({ ...computer, controller: "another-device" });
    await expect(copy({})).resolves.toBe("unavailable");
    await expect(copy({})).resolves.toBe("controlled");
    expect(native.authorize).not.toHaveBeenCalled();
  });

  it("drops a late chat copy when access changes, and only accepts the selected host’s receipt", async () => {
    vi.clearAllMocks();
    let allowed = true;
    const { signal } = new AbortController();
    const copy = () => botDocuments.copyFromChat(main, bot, source, signal, () => allowed);
    native.send.mockResolvedValueOnce(computer);
    native.authorize.mockResolvedValueOnce("signed");
    native.read.mockImplementationOnce(async () => {
      allowed = false;
      return "YQ==";
    });
    await expect(copy()).resolves.toBe("changed");
    expect(native.send).toHaveBeenCalledTimes(1);
    expect(native.remove).toHaveBeenCalledWith("file:///cache/matter-document-unique");
    allowed = true;
    native.send
      .mockResolvedValueOnce(computer)
      .mockResolvedValueOnce({ name: "wrong.pdf", bytes: 1 });
    native.authorize.mockResolvedValueOnce("signed");
    native.read.mockResolvedValueOnce("YQ==");
    await expect(copy()).rejects.toThrow("Invalid upload receipt");
    native.send
      .mockResolvedValueOnce(computer)
      .mockResolvedValueOnce({ name: file.name, bytes: 1 });
    native.authorize.mockResolvedValueOnce("signed");
    native.read.mockResolvedValueOnce("YQ==");
    await expect(copy()).resolves.toBe("uploaded");
    expect(native.authorize).toHaveBeenLastCalledWith(host, source.resource, signal);
    expect(native.send).toHaveBeenLastCalledWith(
      host,
      expect.objectContaining({
        path: "/api/mattr/native-bots/my%2Fbot/computer/documents/upload",
        body: { name: file.name, data: "YQ==" },
      }),
    );
  });

  it("stops unknown-size workspace files at the desktop limit before encoding them", async () => {
    vi.clearAllMocks();
    native.send.mockResolvedValueOnce(computer);
    native.authorize.mockResolvedValueOnce("signed");
    native.download.mockImplementationOnce(async (_url, _file, options) => {
      options.onProgress({ bytesWritten: MATTER_DESKTOP_FILE_BYTES + 1, totalBytes: -1 });
      if (options.signal.aborted) throw new Error("cancelled");
    });
    await expect(
      botDocuments.copyFromChat(
        topic,
        bot,
        {
          ...source,
          ...topic,
          sizeBytes: 0,
          source: "linked",
          resource: {
            _tag: "media-file",
            hostOnly: true,
            path: "/reports/report.pdf",
            threadId: topic.threadId,
            disposition: "attachment",
          },
        },
        new AbortController().signal,
        () => true,
      ),
    ).resolves.toBe("large");
    expect(native.read).not.toHaveBeenCalled();
    expect(native.send).toHaveBeenCalledTimes(1);
  });

  it("appends at the end of the scoped draft and drops a copy if the draft was discarded", async () => {
    vi.clearAllMocks();
    const key = "selected:matter-topic-notes";
    const add = () =>
      addBotDocumentToDraft(topic, bot, file, 1024, new AbortController().signal, () => true);
    const reply = { name: file.name, data: "YQ==" };
    native.send.mockResolvedValueOnce(reply).mockResolvedValueOnce(reply);
    native.copy.mockImplementationOnce(async () => abortComposerDraftOperations(key));
    await expect(add()).resolves.toBe("cancelled");
    expect(native.append).not.toHaveBeenCalled();
    const fileUri = "file:///documents/t3-composer-attachments/unique-report.pdf";
    expect(native.remove).toHaveBeenCalledWith(fileUri);
    native.append.mockReturnValueOnce(0);
    await expect(add()).resolves.toBe("added");
    expect(native.append).toHaveBeenCalledExactlyOnceWith(
      key,
      [expect.objectContaining({ fileUri, name: file.name })],
      expect.objectContaining({ insertion: { text: "keep this", start: 9, end: 9 } }),
    );
    expect(native.share).not.toHaveBeenCalled();
    expect(native.send.mock.calls.map(([, request]) => request.path)).toEqual([
      "/api/mattr/native-bots/my%2Fbot/computer/documents/download",
      "/api/mattr/native-bots/my%2Fbot/computer/documents/download",
    ]);
  });

  it("adds a picker selection only to the opening topic, discarding copies if the bot pauses", async () => {
    vi.clearAllMocks();
    const chosen = {
      canceled: false,
      assets: [{ ...picked, mimeType: "application/pdf", size: 1 }],
    };
    native.pick.mockResolvedValueOnce(chosen).mockResolvedValueOnce(chosen);
    let enabled = true;
    const pick = () => pickBotDraftFiles(topic, 1024, () => enabled);
    native.copy.mockImplementationOnce(async () => {
      enabled = false;
    });
    await expect(pick()).resolves.toBeUndefined();
    expect(native.append).not.toHaveBeenCalled();
    expect(native.remove).toHaveBeenCalledWith(
      "file:///documents/t3-composer-attachments/unique-report.pdf",
    );
    enabled = true;
    native.append.mockReturnValueOnce(0);
    await expect(pick()).resolves.toBe("added");
    expect(native.append).toHaveBeenCalledExactlyOnceWith(
      "selected:matter-topic-notes",
      [expect.objectContaining({ name: file.name })],
      expect.objectContaining({ insertion: { text: "keep this", start: 9, end: 9 } }),
    );
    expect(native.send).not.toHaveBeenCalled();
  });

  it("keeps revision feedback in the topic draft and drops late feedback after discard or pause", async () => {
    vi.clearAllMocks();
    const artifact = { id: "guide", version: 4 };
    const key = "selected:matter-topic-notes";
    const add = (enabled = true) =>
      addBotArtifactFeedbackToDraft(topic, artifact, "Shorten it.", () => enabled);
    const discarded = add();
    abortComposerDraftOperations(key);
    await expect(discarded).resolves.toBe("cancelled");
    await expect(add(false)).resolves.toBe("cancelled");
    await expect(add()).resolves.toBe("added");
    expect(native.feedback).toHaveBeenCalledExactlyOnceWith(
      key,
      expect.stringMatching(/^\n\n.*guide[\s\S]*expectedVersion 4[\s\S]*Shorten it\.$/),
    );
  });

  it("sends the selected file once and drops the picker copy when its name is taken", async () => {
    vi.clearAllMocks();
    native.pick.mockResolvedValueOnce({ canceled: false, assets: [picked] });
    native.read.mockResolvedValueOnce("YQ==");
    const conflict = { status: 409 };
    native.send.mockRejectedValueOnce(conflict);
    await expect(botDocuments.upload(host, bot, new AbortController().signal)).rejects.toBe(
      conflict,
    );
    expect(native.send).toHaveBeenCalledExactlyOnceWith(
      host,
      expect.objectContaining({
        method: "POST",
        path: "/api/mattr/native-bots/my%2Fbot/computer/documents/upload",
        body: { name: picked.name, data: "YQ==" },
      }),
    );
    expect(native.remove).toHaveBeenCalledWith(picked.uri);
  });

  it("discards a pick when control is revoked during the read", async () => {
    vi.clearAllMocks();
    const controller = new AbortController();
    native.pick.mockResolvedValueOnce({ canceled: false, assets: [picked] });
    native.read.mockImplementationOnce(async () => {
      controller.abort();
      return "YQ==";
    });
    await botDocuments.upload(host, bot, controller.signal);
    expect(native.send).not.toHaveBeenCalled();
    expect(native.remove).toHaveBeenCalledWith(picked.uri);
  });

  it("rejects unsupported and oversized picks before reading and never removes an original", async () => {
    vi.clearAllMocks();
    const { signal } = new AbortController();
    native.pick.mockResolvedValueOnce({
      canceled: false,
      assets: [{ name: "report.html", uri: "file:///original.html" }],
    });
    await expect(botDocuments.upload(host, bot, signal)).resolves.toBe("unsupported");
    native.pick.mockResolvedValueOnce({
      canceled: false,
      assets: [{ ...picked, size: MATTER_DESKTOP_FILE_BYTES + 1 }],
    });
    await expect(botDocuments.upload(host, bot, signal)).resolves.toBe("large");
    expect(native.read).not.toHaveBeenCalled();
    expect(native.send).not.toHaveBeenCalled();
    expect(native.remove.mock.calls).toEqual([[picked.uri]]);
  });

  it("never shares a substituted or larger file, or a reply after dismissal", async () => {
    vi.clearAllMocks();
    const controller = new AbortController();
    native.send
      .mockResolvedValueOnce({ name: "other.pdf", data: "YQ==" })
      .mockResolvedValueOnce({ name: file.name, data: "YWJj" })
      .mockImplementationOnce(async () => {
        controller.abort();
        return { name: file.name, data: "YQ==" };
      });
    const download = () => botDocuments.download(host, bot, file, controller.signal);
    await expect(download()).resolves.toBe("changed");
    await expect(download()).resolves.toBe("changed");
    await expect(download()).resolves.toBeUndefined();
    expect(native.write).not.toHaveBeenCalled();
    expect(native.share).not.toHaveBeenCalled();
  });

  it("keeps a private copy until sharing finishes and removes it on failure", async () => {
    vi.clearAllMocks();
    native.send.mockResolvedValueOnce({ name: file.name, data: "YQ==" });
    native.share.mockImplementationOnce(async () => {
      expect(native.remove).not.toHaveBeenCalled();
      throw new Error("share failed");
    });
    await expect(
      botDocuments.download(host, bot, file, new AbortController().signal),
    ).rejects.toThrow("share failed");
    expect(native.send).toHaveBeenCalledWith(
      host,
      expect.objectContaining({
        path: "/api/mattr/native-bots/my%2Fbot/computer/documents/download",
        body: { name: file.name },
      }),
    );
    expect(native.share).toHaveBeenCalledWith(
      "file:///cache/matter-document-unique/report.pdf",
      expect.anything(),
    );
    expect(native.remove).toHaveBeenCalledWith("file:///cache/matter-document-unique");
  });
});
