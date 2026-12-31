import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { useComposerDraftStore } from "../../../composerDraftStore";
import { ConfirmDialogHost } from "../../ConfirmDialogHost";
import "../../../index.css";
import { MatterArtifactPreview } from "./MatterArtifactPreview";

const threadRef = {
  environmentId: EnvironmentId.make("env"),
  threadId: ThreadId.make("artifact-answer"),
};
const list = (extra = "") => `<h1>Trip</h1><ul data-answer>${extra}
  <li><label><input type="checkbox"> Pack bags</label></li>
  <li><label>Notes <textarea></textarea></label></li></ul>`;
const button = (name: string) => page.getByRole("button", { name, exact: true });
const inside = page.frameLocator(page.getByTitle("Preview", { exact: true }));
const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt ?? "";

it("keeps answers across reopening and versions, and adds them to the draft when asked", async () => {
  useComposerDraftStore.getState().setPrompt(threadRef, "Here:");
  const App = ({ content }: { content: string }) => (
    <div className="flex h-dvh flex-col">
      <MatterArtifactPreview kind="html" content={content} id="trip" chat={{ threadRef }} />
      <iframe title="Other" sandbox="" srcDoc="" />
      <ConfirmDialogHost />
    </div>
  );
  await using screen = await render(<App content={list()} />);
  await button("Open preview").click();
  await inside.getByRole("checkbox").click();
  await inside.getByRole("textbox").fill("Two socks");
  await vi.waitFor(() => expect(JSON.stringify(localStorage)).toContain("Two socks"));
  await button("Stop preview").click();

  await screen.rerender(<App content={list('<li><input type="checkbox"> Book hotel</li>')} />);
  await button("Open preview").click();
  const other = (page.getByTitle("Other").element() as HTMLIFrameElement).contentWindow!;
  const forged = { t: "matter:page", v: { "pick:Pack bags": "false" }, a: "Forged" };
  window.dispatchEvent(new MessageEvent("message", { data: forged, source: other }));
  window.postMessage(forged, "*");
  await expect.element(button("Add to chat")).toBeEnabled();
  expect(draft()).toBe("Here:");
  await button("Add to chat").click();
  const answer = "[ ] Book hotel\n[x] Pack bags\n- Notes Two socks";
  await vi.waitFor(() => expect(draft()).toBe(`Here:\n\n${answer}`));

  await button("Start over").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Start over" }).click();
  await expect.element(page.getByText("Added to your draft")).not.toBeInTheDocument();
  useComposerDraftStore.getState().setPrompt(threadRef, "");
  await button("Add to chat").click();
  await vi.waitFor(() => expect(draft()).toBe("[ ] Book hotel\n[ ] Pack bags\n- Notes"));
  expect(Object.keys(localStorage).filter((key) => key.includes("artifact-state"))).toEqual([]);
});
