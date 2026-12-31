import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { expect, it, vi } from "vite-plus/test";
import { readArtifactRecovery, saveReviewedArtifact } from "./matterBotArtifactsApi";

const config = { baseUrl: "https://host.test", headers: {} };
const artifact = {
  id: "241ed42c-58b8-4491-91d1-de832eea057e",
  botId: "scout",
  title: "Survey",
  kind: "doc",
  version: 3,
  content: "Saved elsewhere",
  createdAt: "2026-12-11T12:00:00Z",
  updatedAt: "2026-12-12T12:00:00Z",
} satisfies MatterBotArtifactDetail;
const item = config.baseUrl + "/api/mattr/native-bots/scout/artifacts/" + artifact.id;
const draft = { title: "  My survey ", content: "Draft\n" };

it("does not discard for stale or malformed reads and still loads an older host", async () => {
  const signal = new AbortController().signal;
  const known = { ...artifact, botAccessVersion: 3, botReadOnly: true };
  using fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request"));
  for (const response of [
    {},
    { artifact },
    { artifact: { ...known, version: 2 } },
    { artifact: { ...known, botAccessVersion: 1 } },
    { artifact: { ...known, botReadOnly: false } },
    { artifact: { ...known, botId: "other" } },
  ]) {
    fetch.mockResolvedValueOnce(Response.json(response));
    expect(await readArtifactRecovery(config, known, null, signal)).toBe("invalid");
  }
  fetch.mockResolvedValueOnce(Response.json({ artifact }));
  expect(await readArtifactRecovery(config, artifact, null, signal)).toEqual({ loaded: artifact });
});

it("pins both revisions on a conflict and verifies a lost response without replaying the write", async () => {
  const signal = new AbortController().signal;
  const first = { ...artifact, botAccessVersion: 0, botReadOnly: false };
  const second = { ...first, version: 4, botAccessVersion: 1, botReadOnly: true };
  const input = { title: draft.title.trim(), content: draft.content };
  const stored = { ...second, ...input, version: 5 };
  using fetch = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Unexpected request"))
    .mockResolvedValueOnce(Response.json({ artifact: first }))
    .mockResolvedValueOnce(Response.json({ error: "conflict" }, { status: 409 }))
    .mockResolvedValueOnce(Response.json({ artifact: second }))
    .mockRejectedValueOnce(new Error("Disconnected"))
    .mockResolvedValueOnce(Response.json({ artifact: stored }));
  const review = async () => {
    const answer = await readArtifactRecovery(config, { ...artifact, version: 2 }, draft, signal);
    if (typeof answer === "string" || "loaded" in answer) throw new Error("Expected a review");
    return answer;
  };
  const original = await review();
  await expect(saveReviewedArtifact(config, original, signal, () => true)).rejects.toMatchObject({
    status: 409,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  const next = await review();
  expect(await saveReviewedArtifact(config, next, signal, () => false)).toBeNull();
  expect(await saveReviewedArtifact(config, next, signal, () => true)).toEqual(stored);
  expect(
    fetch.mock.calls.map(([url, init]) => [
      url,
      init?.method,
      init?.body && JSON.parse(String(init.body)),
    ]),
  ).toEqual([
    [item, "GET", undefined],
    [item, "PUT", { ...input, expectedVersion: 3, expectedAccessVersion: 0 }],
    [item, "GET", undefined],
    [item, "PUT", { ...input, expectedVersion: 4, expectedAccessVersion: 1 }],
    [item + "?version=5", "GET", undefined],
  ]);
});
