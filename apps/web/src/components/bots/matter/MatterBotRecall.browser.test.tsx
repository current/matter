import type { MatterBotMemoryFile, MatterBotRecallHit } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { MatterApiError } from "../../../addons/matterApi";
import { render } from "../../../../test/render";
import { MatterBotRecall } from "./MatterBotRecall";
import { MatterBotSharedMemory } from "./MatterBotSharedMemory";
import { matterBotsApi } from "./matterBotsApi";

it("withdraws Forget when the query changes and retries a failed search without retyping", async () => {
  const first: MatterBotRecallHit = {
    source: "MEMORY.md",
    part: 0,
    version: "1",
    scope: "shared",
    link: "/memory",
    snippet: "release freeze",
  };
  const build = Promise.withResolvers<MatterBotRecallHit[]>();
  const opened: unknown[] = [];
  using search = vi
    .spyOn(matterBotsApi, "recall")
    .mockResolvedValueOnce([first])
    .mockReturnValueOnce(build.promise)
    .mockResolvedValueOnce([{ ...first, snippet: "build failed" }]);
  await using screen = await render(
    <MatterBotRecall
      config={{ baseUrl: "", headers: {} }}
      botId="scout"
      onOpenFile={async (path, line, scope) => {
        opened.push([path, line, scope]);
      }}
      confirmDiscard={async () => true}
      onForget={() => {}}
    />,
  );
  const field = page.getByRole("searchbox");
  await field.fill("release");
  await expect.element(page.getByRole("button", { name: "Forget “release freeze”" })).toBeVisible();
  await expect.element(page.getByText("Shared · MEMORY.md")).toBeVisible();
  await page.getByText("Shared · MEMORY.md").click();
  expect(opened).toEqual([["MEMORY.md", 1, "shared"]]);
  await field.fill("build");
  expect(screen.container.querySelector('button[aria-label^="Forget"]')).toBeNull();
  await expect.poll(() => search.mock.calls.at(-1)?.[2]).toBe("build");
  build.reject(new Error("Host offline"));
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.element(page.getByRole("button", { name: "Forget “build failed”" })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  expect(screen.container.querySelector('button[aria-label^="Forget"]')).toBeNull();
  await expect.element(field).toHaveFocus();
});

it("lists and edits shared memory documents with optimistic revision checks and conflict handling", async () => {
  const sha = "a".repeat(64);
  const nextSha = "b".repeat(64);
  const files: MatterBotMemoryFile[] = [
    {
      path: "MEMORY.md",
      sha256: sha,
      bytes: 10,
      updatedAt: "2026-12-19T00:00:00.000Z",
      scope: "shared",
      revision: 2,
    },
  ];
  using _list = vi.spyOn(matterBotsApi, "sharedMemoryFiles").mockResolvedValue(files);
  using _read = vi.spyOn(matterBotsApi, "readSharedMemory").mockResolvedValue({
    file: files[0]!,
    content: "Team notes",
  });
  using write = vi
    .spyOn(matterBotsApi, "writeSharedMemory")
    .mockRejectedValueOnce(
      new MatterApiError({ status: 409, code: "conflict", detail: undefined, message: "conflict" }),
    )
    .mockResolvedValueOnce({ ...files[0]!, sha256: nextSha, revision: 3 });

  await using _screen = await render(
    <MatterBotSharedMemory config={{ baseUrl: "", headers: {} }} canRead canEdit />,
  );

  await expect
    .element(page.getByText("Every bot on this machine reads shared memory."))
    .toBeVisible();
  const editor = page.getByRole("textbox", { name: "Contents of MEMORY.md" });
  await expect.element(editor).toHaveValue("Team notes");
  await editor.fill("Team notes updated");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.element(page.getByText("This file changed while you were editing")).toBeVisible();
  expect(write).toHaveBeenCalledWith(
    { baseUrl: "", headers: {} },
    expect.objectContaining({
      path: "MEMORY.md",
      content: "Team notes updated",
      expectedSha256: sha,
      expectedRevision: 2,
      scope: "shared",
    }),
  );
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect.element(page.getByText("Saved")).toBeVisible();
});
