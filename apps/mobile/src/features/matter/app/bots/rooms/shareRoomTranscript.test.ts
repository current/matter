import { expect, it, vi } from "vite-plus/test";

import { isForegroundHandoffActive } from "../../../../../lib/foreground-handoff";
import { shareRoomTranscript } from "./shareRoomTranscript";

const native = vi.hoisted(() => ({
  write: vi.fn<(bytes: Uint8Array) => Promise<void>>(),
  share: vi.fn<() => Promise<void>>(),
  remove: vi.fn(),
}));

vi.mock("../../../../../lib/uuid", () => ({ uuidv4: () => "test" }));
vi.mock("expo-sharing", () => ({ isAvailableAsync: async () => true, shareAsync: native.share }));
vi.mock("expo-file-system", () => ({
  Paths: { cache: "file:///cache" },
  Directory: class {
    exists = true;
    create() {}
    delete = native.remove;
  },
  File: class {
    uri = "file:///cache/test/room.md";
    size = 0;
    async write(bytes: Uint8Array) {
      await native.write(bytes);
      this.size = bytes.length;
    }
  },
}));

const transcript = { name: "room.md", markdown: "# 計画" };

it("retains the local copy through native dismissal and removes it on dismissal or failure", async () => {
  vi.clearAllMocks();
  native.share.mockImplementationOnce(async () => {
    expect(isForegroundHandoffActive()).toBe(true);
    expect(native.remove).not.toHaveBeenCalled();
  });
  await expect(shareRoomTranscript(transcript, () => true)).resolves.toBe(true);
  expect(native.remove).toHaveBeenCalledTimes(1);
  expect(isForegroundHandoffActive()).toBe(false);
  native.share.mockRejectedValueOnce(new Error("unavailable"));
  await expect(shareRoomTranscript(transcript, () => true)).rejects.toThrow("unavailable");
  expect(native.remove).toHaveBeenCalledTimes(2);
  expect(isForegroundHandoffActive()).toBe(false);
});

it("discards the copy if access changes during the write or the write fails", async () => {
  vi.clearAllMocks();
  let allowed = true;
  native.write.mockImplementationOnce(async () => {
    allowed = false;
  });
  await expect(shareRoomTranscript(transcript, () => allowed)).resolves.toBe(false);
  native.write.mockRejectedValueOnce(new Error("full"));
  await expect(shareRoomTranscript(transcript, () => true)).rejects.toThrow("full");
  expect(native.share).not.toHaveBeenCalled();
  expect(native.remove).toHaveBeenCalledTimes(2);
});
