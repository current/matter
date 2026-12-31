import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Hex from "effect/encoding/Hex";
import { expect, it, vi } from "vite-plus/test";

import { matterBotsRequest } from "./matterBots";
import { transferAdapters, verifyMoveHost, type MoveHost } from "./matterBotTransfer";

vi.mock("./matterBots", () => ({
  matterBotsRequest: vi.fn(),
  isMatterBotsRequestError: () => false,
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm: string, content: string) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
    return Hex.encode(new Uint8Array(digest));
  },
}));

function setup() {
  const operation = new AbortController();
  const host: MoveHost = {
    environmentId: EnvironmentId.make("destination"),
    baseUrl: "https://destination.test",
    signal: operation.signal,
    current: () => true,
  };
  return { host, operation, send: vi.mocked(matterBotsRequest).mockReset() };
}

const { bots, artifacts } = transferAdapters;
const id = "7bad24b4-9440-4d11-b886-f76dbbd81354";
const other = "cfbd4171-2e39-4a3a-8071-c03be1ec4a2d";
const now = "2026-03-15T12:00:00Z";
const abcSha256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const profile = {
  name: "Scout",
  handle: "scout",
  rolePrompt: "Watch this project",
  avatar: { kind: "mascot", shape: 2, color: "blue" },
  providerInstanceId: ProviderInstanceId.make("local"),
  model: "local",
  options: [],
  projectId: null,
  enabled: false,
  usageCap: null,
  grants: { delegate: false, createBots: false, browser: false, messageBots: false },
} as const;
const bot = {
  ...profile,
  id,
  mainThreadId: matterBotMainThreadId(id),
  activity: "offline",
  createdAt: now,
  createdBy: "user",
  archivedAt: null,
};
const draft = { title: "Report", kind: "doc", content: "Private", botReadOnly: true } as const;
const artifact = {
  ...draft,
  botId: id,
  id: other,
  version: 1,
  botAccessVersion: 0,
  createdAt: now,
  updatedAt: now,
};

it("requires an operator's matching environment even with no bots on the host", async () => {
  const { host, send } = setup();
  send
    .mockResolvedValueOnce({ health: [] })
    .mockResolvedValueOnce({ health: [], restore: { environmentId: "elsewhere", bots: [] } })
    .mockResolvedValueOnce({
      health: [],
      restore: { environmentId: host.environmentId, bots: [] },
    });
  await expect(verifyMoveHost(host)).rejects.toThrow();
  await expect(verifyMoveHost(host)).rejects.toThrow();
  await expect(verifyMoveHost(host)).resolves.toBeUndefined();
});

it("rejects a different bot, a noncanonical Main, and unexpected grants on the staged bot", async () => {
  const { host, send } = setup();
  send
    .mockResolvedValueOnce({ bot })
    .mockResolvedValueOnce({ bot: { ...bot, mainThreadId: matterBotMainThreadId(other) } })
    .mockResolvedValueOnce({ bot: { ...bot, grants: { ...bot.grants, email: true } } })
    .mockResolvedValueOnce({ bot });
  await expect(bots.get(host, other)).rejects.toThrow();
  await expect(bots.get(host, id)).rejects.toThrow();
  await expect(bots.create(host, profile)).rejects.toThrow();
  await expect(bots.create(host, profile)).resolves.toEqual(bot);
});

it("confirms Main on the selected host even when a bot looks idle", async () => {
  const { host, send } = setup();
  const live = { bot: { ...bot, enabled: true, activity: "idle", topicsSupported: true } };
  const topics = { environmentId: host.environmentId, mainThreadId: bot.mainThreadId, topics: [] };
  send
    .mockResolvedValueOnce(live)
    .mockResolvedValueOnce({ ...topics, mainThreadId: null })
    .mockResolvedValueOnce(live)
    .mockResolvedValueOnce({ ...topics, environmentId: "elsewhere" })
    .mockResolvedValueOnce(live)
    .mockResolvedValueOnce(topics);
  await expect(bots.get(host, id)).rejects.toThrow();
  await expect(bots.get(host, id)).rejects.toThrow();
  await expect(bots.get(host, id)).resolves.toEqual(live.bot);
});

it("stops on malformed libraries and never accepts a downgraded protected revision", async () => {
  const { host, send } = setup();
  const unlocked = { ...artifact, botReadOnly: false };
  send
    .mockResolvedValueOnce({ bot })
    .mockResolvedValueOnce({ artifacts: [], canProtect: "true" })
    .mockResolvedValueOnce({ artifact: unlocked })
    .mockResolvedValueOnce({ artifact: { ...unlocked, version: 2 } });
  await expect(artifacts.library(host, id, host.signal)).rejects.toThrow();
  await expect(artifacts.library(host, id, host.signal)).rejects.toThrow();
  await expect(artifacts.create(host, id, draft)).rejects.toThrow();
  expect(send.mock.calls[2]?.[1].path).toBe(`/api/mattr/native-bots/${id}/artifacts/protected`);
  await expect(artifacts.update(host, id, artifact, draft, 0)).rejects.toThrow();
  expect(send.mock.calls[3]?.[1].body).toMatchObject({
    expectedVersion: 1,
    expectedAccessVersion: 0,
  });
});

it("checks memory bytes against the advertised digest before forwarding them", async () => {
  const { host, send } = setup();
  const file = {
    path: "MEMORY.md",
    bytes: 3,
    updatedAt: now,
    sha256: abcSha256,
  };
  send
    .mockResolvedValueOnce({ file, content: "bad" })
    .mockResolvedValueOnce({ file, content: "abc" });
  await expect(bots.readMemory(host, id, file.path)).rejects.toThrow();
  await expect(bots.readMemory(host, id, file.path)).resolves.toEqual({ file, content: "abc" });
});

it("rejects a document receipt for the wrong file even if the readback matches", async () => {
  const { host, send } = setup();
  const source = {
    ...host,
    environmentId: EnvironmentId.make("source"),
    baseUrl: "https://source.test",
  };
  const file = { name: "Report.md", data: "YWJj" };
  send
    .mockResolvedValueOnce({ files: [], truncated: false })
    .mockResolvedValueOnce(file)
    .mockResolvedValueOnce({ name: "Other.md", bytes: 3 })
    .mockResolvedValueOnce(file);
  await expect(
    transferAdapters.documents.transferDocuments(
      source,
      host,
      id,
      other,
      [{ name: file.name, bytes: 3, sha256: abcSha256 }],
      "copy",
    ),
  ).rejects.toMatchObject({ reason: "destination", file: file.name });
  expect(send).toHaveBeenCalledTimes(3);
});

it("rejects a late response after either host changes and blocks subsequent writes", async () => {
  const { host, send } = setup();
  let current = true;
  const guarded = { ...host, current: () => current };
  send.mockResolvedValueOnce({ bot });
  const reading = bots.get(guarded, id);
  current = false;
  await expect(reading).rejects.toThrow();
  await expect(bots.update(guarded, id, { enabled: false })).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});

it("forwards cancellation from either signal and discards replies even if transport ignores it", async () => {
  const { host, operation, send } = setup();
  const one = new AbortController();
  const two = new AbortController();
  send.mockResolvedValue({ bot });
  const first = bots.get(host, id, one.signal);
  one.abort();
  expect(send.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  await expect(first).rejects.toThrow();
  const second = bots.get(host, id, two.signal);
  operation.abort();
  expect(send.mock.calls[1]?.[1].signal?.aborted).toBe(true);
  await expect(second).rejects.toThrow();
  await expect(bots.create(host, profile)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(2);
});
