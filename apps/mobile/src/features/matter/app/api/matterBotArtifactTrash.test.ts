import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { botArtifacts } from "./matterBotArtifacts";
import { matterBotsRequest } from "./matterBots";

vi.mock("./matterBots", () => ({ matterBotsRequest: vi.fn() }));

const owner = { environmentId: EnvironmentId.make("host"), botId: "notes" };
const artifact = {
  id: "73094b4c-1df3-4637-a0dc-721f5c74937b",
  botId: owner.botId,
  title: "Trip",
  kind: "doc" as const,
  version: 4,
  createdAt: "2026-03-15T12:00:00Z",
  updatedAt: "2026-03-16T12:00:00Z",
};
const trashed = {
  ...artifact,
  trashId: "83c07fcb-f7c7-4799-bf23-1218f36f6ddd",
  trashedAt: "2026-03-17T12:00:00Z",
};
const base = "/api/mattr/native-bots/notes/artifacts";

it("only offers Trash on explicit host support, including for an empty library", async () => {
  const send = vi.mocked(matterBotsRequest).mockClear();
  send
    .mockResolvedValueOnce({ artifacts: [artifact] })
    .mockResolvedValueOnce({ artifacts: [], canTrash: true });
  await expect(botArtifacts.readLibrary(owner)).resolves.toEqual({
    artifacts: [artifact],
    canTrash: false,
  });
  await expect(botArtifacts.readLibrary(owner)).resolves.toEqual({ artifacts: [], canTrash: true });

  send.mockRejectedValueOnce({ status: 405 });
  await expect(botArtifacts.trash(owner, artifact)).rejects.toMatchObject({ status: 405 });
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenLastCalledWith(owner.environmentId, {
    method: "POST",
    path: `${base}/${artifact.id}/trash`,
    body: { expectedVersion: artifact.version },
  });
});

it("binds restore and permanent deletion to the selected occurrence, even after a second move", async () => {
  const send = vi.mocked(matterBotsRequest).mockClear();
  const again = { ...trashed, trashId: "feebfb97-ccd7-43fc-a07c-2d17cb2f5bf4" };
  send
    .mockResolvedValueOnce({ items: [trashed] })
    .mockResolvedValueOnce({ artifact })
    .mockResolvedValueOnce({ items: [again] })
    .mockRejectedValueOnce({ status: 404 });
  const [selected] = await botArtifacts.listTrash(owner);
  await expect(botArtifacts.restore(owner, selected!)).resolves.toEqual(artifact);
  await expect(botArtifacts.listTrash(owner)).resolves.toEqual([again]);
  await expect(botArtifacts.deletePermanently(owner, selected!)).rejects.toMatchObject({
    status: 404,
  });
  expect(send.mock.calls).toEqual([
    [owner.environmentId, { method: "GET", path: `${base}/trash/items` }],
    [
      owner.environmentId,
      {
        method: "POST",
        path: `${base}/${artifact.id}/restore`,
        body: { trashId: trashed.trashId },
      },
    ],
    [owner.environmentId, { method: "GET", path: `${base}/trash/items` }],
    [
      owner.environmentId,
      { method: "DELETE", path: `${base}/${artifact.id}/trash?trashId=${trashed.trashId}` },
    ],
  ]);
});

it("rejects another bot's Trash and a restore reply for another artifact or version", async () => {
  const send = vi.mocked(matterBotsRequest);
  send
    .mockResolvedValueOnce({ items: [{ ...trashed, botId: "other" }] })
    .mockResolvedValueOnce({ artifact: { ...artifact, id: trashed.trashId } })
    .mockResolvedValueOnce({ artifact: { ...artifact, version: 1 } });
  const invalid = { _tag: "ArtifactsUnavailable" };
  await expect(botArtifacts.listTrash(owner)).rejects.toMatchObject(invalid);
  await expect(botArtifacts.restore(owner, trashed)).rejects.toMatchObject(invalid);
  await expect(botArtifacts.restore(owner, trashed)).rejects.toMatchObject(invalid);
});
