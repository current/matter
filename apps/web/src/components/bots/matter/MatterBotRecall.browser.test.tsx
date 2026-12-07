import type { MatterBotRecallHit } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { MatterBotRecall } from "./MatterBotRecall";
import { matterBotsApi } from "./matterBotsApi";

it("withdraws Forget when the query changes and retries a failed search without retyping", async () => {
  const first = {
    source: "MEMORY.md",
    part: 0,
    version: "1",
    link: "/memory",
    snippet: "release freeze",
  };
  const build = Promise.withResolvers<MatterBotRecallHit[]>();
  using search = vi
    .spyOn(matterBotsApi, "recall")
    .mockResolvedValueOnce([first])
    .mockReturnValueOnce(build.promise)
    .mockResolvedValueOnce([{ ...first, snippet: "build failed" }]);
  await using screen = await render(
    <MatterBotRecall
      config={{ baseUrl: "", headers: {} }}
      botId="scout"
      onOpenFile={async () => {}}
      confirmDiscard={async () => true}
      onForget={() => {}}
    />,
  );
  const field = page.getByRole("searchbox");
  await field.fill("release");
  await expect.element(page.getByRole("button", { name: "Forget “release freeze”" })).toBeVisible();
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
