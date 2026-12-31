import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import "../../../index.css";
import { MatterArtifactFeedback } from "./MatterArtifactFeedback";

const artifact = {
  id: "241ed42c-58b8-4491-91d1-de832eea057e",
  botId: "scout",
  kind: "doc",
  title: "Field guide",
  version: 3,
  createdAt: "2026-12-11T12:00:00.000Z",
  updatedAt: "2026-12-12T09:01:00.000Z",
  content: "Winter birds\n\nObserve at dawn.",
} satisfies MatterBotArtifactDetail;

const target = { environmentId: EnvironmentId.make("remote"), threadId: ThreadId.make("scout") };

function Fixture({ onReturn }: { onReturn: () => void }) {
  return (
    <aside>
      <p className="select-text">Private chat text</p>
      <MatterArtifactFeedback threadRef={target} artifact={artifact} onReturnToChat={onReturn} />
      <article data-matter-artifact-content="" className="select-text">
        <p>Winter birds</p>
        <p>Observe at dawn.</p>
      </article>
    </aside>
  );
}

it("keeps the passage through focus changes and appends to the latest draft on its host", async () => {
  const onReturn = vi.fn();
  const other = { ...target, environmentId: EnvironmentId.make("local") };
  const drafts = useComposerDraftStore.getState();
  drafts.setPrompt(other, "Local only");
  await using screen = await render(<Fixture onReturn={onReturn} />);
  document.getSelection()!.selectAllChildren(screen.getByText("Observe at dawn.").element());
  await screen.getByRole("button", { name: "Ask bot to revise" }).click();
  await expect.element(page.getByRole("button", { name: "Clear selection" })).toBeVisible();
  const add = page.getByRole("button", { name: "Add to draft" });
  await expect.element(add).toBeDisabled();
  await page.getByRole("textbox", { name: "Feedback" }).fill("Add a time.");
  drafts.setPrompt(target, "Keep this.  ");
  expect(onReturn).not.toHaveBeenCalled();
  await add.click();
  const draft = readComposerDraftPrompt(target);
  expect(draft).toMatch(/^Keep this\.  \n\n/);
  expect(draft).toContain(artifact.id);
  expect(draft).toContain("expectedVersion 3");
  expect(draft).toContain("Observe at dawn.");
  expect(draft).not.toContain("Winter birds");
  expect(draft).toContain("Add a time.");
  expect(readComposerDraftPrompt(other)).toBe("Local only");
  expect(onReturn).toHaveBeenCalledOnce();
});

it.each(["outside", "all", "cleared"] as const)(
  "omits %s text from whole-artifact requests",
  async (scope) => {
    useComposerDraftStore.getState().setPrompt(target, "");
    await using screen = await render(<Fixture onReturn={vi.fn()} />);
    const selection = document.getSelection()!;
    const passage = screen.getByText("Winter birds").element();
    if (scope === "outside") {
      selection.setBaseAndExtent(passage, 1, screen.getByText("Private chat text").element(), 0);
      expect(selection.toString()).toContain("Private chat text");
    } else {
      selection.selectAllChildren(
        scope === "all" ? screen.getByRole("article").element() : passage,
      );
    }
    await screen.getByRole("button", { name: "Ask bot to revise" }).click();
    if (scope === "cleared") await page.getByRole("button", { name: "Clear selection" }).click();
    await expect.element(page.getByText("Revise entire artifact")).toBeVisible();
    await page.getByRole("textbox", { name: "Feedback" }).fill("Shorten the guide.");
    await page.getByRole("button", { name: "Add to draft" }).click();
    const draft = readComposerDraftPrompt(target);
    expect(draft).toContain("Shorten the guide.");
    expect(draft).not.toMatch(/Private chat text|Winter birds|Observe at dawn/);
  },
);
