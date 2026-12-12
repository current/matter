import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { MATTER_DESKTOP_FILE_BYTES } from "@t3tools/contracts";
import { botDocuments } from "./matterBotDocuments";

const native = vi.hoisted(() => ({
  pick: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
  share: vi.fn(),
  remove: vi.fn(),
  send: vi.fn(),
}));

vi.mock("./matterBots", () => ({ matterBotsRequest: native.send }));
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
    readonly uri: string;
    readonly exists = true;
    readonly size = 1;
    readonly base64 = native.read;
    readonly write = native.write;
    constructor(source: Directory | string, name?: string) {
      this.uri = typeof source === "string" ? source : source.uri + "/" + name;
    }
    delete() {
      native.remove(this.uri);
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});

const host = EnvironmentId.make("selected");
const bot = "my/bot";
const file = { name: "report.pdf", bytes: 1, updatedAt: "2026-12-01T00:00:00Z" };
const picked = {
  name: file.name,
  uri: "file:///cache/DocumentPicker/00000000-0000-4000-8000-000000000000.pdf",
};

describe("bot computer documents", () => {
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
