import type { MatterBotMemoryFile, MatterBotRecallHit } from "@t3tools/contracts/matterNativeBots";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { MatterApiError } from "../../../addons/matterApi";
import { render } from "../../../../test/render";
import { MatterBotRecall } from "./MatterBotRecall";
import { MemoryEditor } from "./MatterBotMemory";

import { matterBotsApi } from "./matterBotsApi";

const bot = { id: "source", name: "Scout" };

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
  using _list = vi
    .spyOn(matterBotsApi, "sharedMemoryFiles")
    .mockRejectedValueOnce(new Error("Host offline"))
    .mockResolvedValue(files);
  using _personal = vi.spyOn(matterBotsApi, "memoryFiles").mockResolvedValue([]);
  const pending = Promise.withResolvers<MatterBotMemoryFile>();
  using _read = vi.spyOn(matterBotsApi, "readSharedMemory").mockResolvedValue({
    file: files[0]!,
    content: "Team notes",
  });
  using write = vi
    .spyOn(matterBotsApi, "writeSharedMemory")
    .mockRejectedValueOnce(
      new MatterApiError({ status: 409, code: "conflict", detail: undefined, message: "conflict" }),
    )
    .mockReturnValueOnce(pending.promise);

  await using _screen = await render(
    <MemoryEditor
      canRead
      canEdit
      config={{ baseUrl: "", headers: {} }}
      bot={bot}
      initialScope="shared"
    />,
  );

  await expect
    .element(page.getByText("Every bot on this machine reads shared memory."))
    .toBeVisible();
  await expect.element(page.getByText("Host offline", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  const personal = page.getByRole("radio", { name: "Personal" });
  const shared = page.getByRole("radio", { name: "Shared" });
  using confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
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
  await personal.click();
  await expect.element(shared).toHaveAttribute("aria-checked", "true");
  await expect.element(editor).toHaveValue("Team notes updated");
  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect.poll(() => write.mock.calls.length).toBe(2);
  await personal.click();
  expect(confirm).toHaveBeenCalledTimes(1);
  await expect.element(editor).toHaveValue("Team notes updated");
  pending.resolve({ ...files[0]!, sha256: nextSha, revision: 3 });
  await expect.element(page.getByText("Saved")).toBeVisible();
  await editor.fill("Another draft");
  await personal.click();
  await expect.element(personal).toHaveAttribute("aria-checked", "true");
  expect(confirm).toHaveBeenCalledTimes(2);
  await shared.click();
  await expect.element(editor).toHaveValue("Team notes");
});

it("distinguishes an unsupported host from an empty shared list and guards new drafts in either scope", async () => {
  using _list = vi
    .spyOn(matterBotsApi, "sharedMemoryFiles")
    .mockRejectedValueOnce(
      new MatterApiError({ status: 404, code: "not_found", detail: undefined, message: "missing" }),
    )
    .mockResolvedValue([]);
  using _personal = vi.spyOn(matterBotsApi, "memoryFiles").mockResolvedValue([]);
  using confirm = vi
    .spyOn(window, "confirm")
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
    .mockReturnValueOnce(false);
  await using screen = await render(
    <MemoryEditor
      canRead
      canEdit
      config={{ baseUrl: "", headers: {} }}
      bot={bot}
      initialScope="shared"
    />,
  );
  const personal = screen.getByRole("radio", { name: "Personal" });
  const shared = screen.getByRole("radio", { name: "Shared" });
  await expect
    .element(screen.getByText("Update Matter on this machine to use shared memory."))
    .toBeVisible();
  await personal.click();
  await screen.getByRole("button", { name: "New memory file" }).click();
  const input = screen.getByRole("textbox", { name: "New file name" });
  await input.fill("topics/draft");
  await shared.click();
  await expect.element(input).toHaveValue("topics/draft");
  await shared.click();
  await expect.element(screen.getByText("No shared memory files yet.")).toBeVisible();
  await screen.getByRole("button", { name: "New shared memory file" }).click();
  await input.fill("topics/draft");
  await userEvent.keyboard("{Enter}");
  const editor = screen.getByRole("textbox", { name: "Contents of topics/draft.md" });
  await editor.fill("");
  await personal.click();
  await expect.element(editor).toHaveValue("");
  expect(confirm).toHaveBeenCalledTimes(3);
});
