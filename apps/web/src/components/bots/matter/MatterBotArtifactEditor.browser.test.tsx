import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import "../../../index.css";
import { MatterBotArtifactEditor } from "./MatterBotArtifactEditor";
import type { ArtifactEdit } from "./matterArtifactDraft";

const latest = {
  id: "241ed42c-58b8-4491-91d1-de832eea057e",
  botId: "scout",
  kind: "doc",
  title: "Field guide to winter birds",
  version: 3,
  createdAt: "2026-12-11T12:00:00.000Z",
  updatedAt: "2026-12-12T09:01:00.000Z",
  content: "# The winter transect",
} satisfies MatterBotArtifactDetail;
const config = {
  baseUrl: "https://scout.example.test:8443",
  headers: { authorization: "Bearer fixture" },
};
const linkPath = "/api/mattr/shared-artifact?token=example_only";
const expiresAt = "2026-12-19T09:01:00.000Z";

function Fixture({ baseUrl = config.baseUrl, canEdit = true } = {}) {
  const [draft, setDraft] = useState<ArtifactEdit | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <MatterBotArtifactEditor
        config={{ ...config, baseUrl }}
        botId={latest.botId}
        canEdit={canEdit}
        selection={latest}
        draft={draft}
        canResume={false}
        setDraft={setDraft}
        visible
        items={[latest]}
        busy={busy}
        setBusy={setBusy}
        controls={null}
        onBack={vi.fn()}
        onSaved={vi.fn()}
      />
    </div>
  );
}

const button = (name: string) => page.getByRole("button", { name, exact: true });

it("creates a snapshot only on request, copies its host URL, and never recovers a link from status", async () => {
  let shared = false;
  const writes: unknown[] = [];
  using clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (!String(url).endsWith("/share")) return Response.json({ artifact: latest });
    expect(url).toBe(`${config.baseUrl}/api/mattr/native-bots/scout/artifacts/${latest.id}/share`);
    expect(new Headers(init?.headers).get("authorization")).toBe(config.headers.authorization);
    if (init?.method === "POST") {
      writes.push(JSON.parse(String(init.body)));
      shared = true;
      return Response.json({ path: linkPath, version: latest.version, expiresAt });
    }
    if (init?.method === "DELETE") {
      writes.push("stop");
      shared = false;
      return Response.json({ ok: true });
    }
    return Response.json({ share: shared ? { version: latest.version, expiresAt } : null });
  });
  await using screen = await render(<Fixture />);
  await screen.getByRole("button", { name: "Share artifact" }).click();
  await expect.element(button("Create link")).toBeVisible();
  expect(writes).toEqual([]);
  await button("Create link").click();
  const link = page.getByRole("textbox", { name: "Read-only link" });
  await expect.element(link).toHaveValue(config.baseUrl + linkPath);
  await button("Copy link").click();
  expect(clipboard).toHaveBeenCalledWith(config.baseUrl + linkPath);
  await userEvent.keyboard("{Escape}");
  await expect.element(link).not.toBeInTheDocument();
  await button("Share artifact").click();
  await expect.element(button("Replace link")).toBeVisible();
  expect(link.elements()).toHaveLength(0);
  await button("Replace link").click();
  await expect.element(link).toBeVisible();
  await button("Stop sharing").click();
  await expect.element(button("Create link")).toBeVisible();
  expect(link.elements()).toHaveLength(0);
  expect(writes).toEqual([
    { expectedVersion: latest.version },
    { expectedVersion: latest.version },
    "stop",
  ]);
});

it("formats selected text and duplicates the draft without publishing it", async () => {
  const writes: unknown[] = [];
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (init?.method === "POST") {
      const input = JSON.parse(String(init.body));
      writes.push(input);
      return Response.json({ artifact: { ...latest, ...input, id: "copy", version: 1 } });
    }
    if (String(url).endsWith("/share")) return Response.json({ share: null });
    return Response.json({
      artifact: String(url).includes("?version=1") ? { ...latest, version: 1 } : latest,
    });
  });
  await using screen = await render(<Fixture />);
  await expect.element(screen.getByRole("heading", { name: "The winter transect" })).toBeVisible();
  await screen.getByRole("combobox").click();
  await page.getByRole("option", { name: "Version 1" }).click();
  await expect.element(button("Restore as new version")).toBeVisible();
  await button("Share artifact").click();
  await expect.element(page.getByText(/Restore this version to share/)).toBeVisible();
  expect(button("Create link").elements()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  await button("Back to current").click();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  await expect.element(body).toHaveValue(latest.content);
  const area = body.element() as HTMLTextAreaElement;
  area.focus();
  area.setSelectionRange(2, 5);
  await button("Bold").click();
  const content = latest.content.replace("The", "**The**");
  await expect.element(body).toHaveValue(content);
  await button("Share artifact").click();
  await expect.element(page.getByText(/Save your edits/)).toBeVisible();
  expect(button("Create link").elements()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");
  await button("Artifact actions").click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect
    .element(screen.getByRole("heading", { name: "Copy of " + latest.title }))
    .toBeVisible();
  expect(writes).toEqual([{ kind: latest.kind, title: "Copy of " + latest.title, content }]);
});

it("keeps link controls off loopback and hides sharing entirely for readers", async () => {
  using clipboard = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async (url) =>
      Response.json(String(url).endsWith("/share") ? { share: null } : { artifact: latest }),
    );
  await using screen = await render(<Fixture canEdit={false} />);
  await expect.element(screen.getByRole("heading", { name: latest.title })).toBeVisible();
  expect(button("Share artifact").elements()).toHaveLength(0);
  await screen.rerender(<Fixture key="local" baseUrl="http://127.0.0.1:1234" />);
  await button("Share artifact").click();
  await expect.element(page.getByText(/only works on this device/)).toBeVisible();
  expect(button("Create link").elements()).toHaveLength(0);
  await button("Copy Markdown").click();
  expect(clipboard).toHaveBeenCalledWith(latest.content);
});

it("jumps within the rendered document and keeps the outline scoped to each version and draft", async () => {
  const paragraphs = "A flock crosses the river.\n\n".repeat(80);
  const content = [
    "# Field guide",
    "North **bank**\n---",
    "> ### Notes",
    "```md\n# Example\n```",
    "<h2>Embedded</h2>",
    "Source[^1]\n\n[^1]: Reference",
    paragraphs,
    "## South bank",
    "### Notes",
    paragraphs,
  ].join("\n\n");
  using fetch = vi.spyOn(window, "fetch").mockImplementation(async (url) => {
    if (String(url).endsWith("/share")) return Response.json({ share: null });
    return Response.json({
      artifact: String(url).includes("?version=1")
        ? { ...latest, version: 1 }
        : { ...latest, content },
    });
  });
  await using screen = await render(
    <div role="region" aria-label="Workspace" className="h-[75dvh] overflow-auto">
      <Fixture />
    </div>,
  );
  const pane = screen.getByRole("article");
  const outline = button("Document outline");
  await outline.click();
  const notes = page.getByRole("menuitem", { name: "Notes" });
  await expect.element(notes.nth(1)).toHaveAccessibleDescription("South bank");
  expect(
    page
      .getByRole("menuitem")
      .elements()
      .map((item) => item.textContent),
  ).toEqual(["Field guide", "North bank", "Notes", "South bank", "Notes"]);
  const workspace = screen.getByRole("region", { name: "Workspace" }).element();
  workspace.scrollTop = 20;
  await userEvent.keyboard("{End}{Enter}");
  await expect.element(pane.getByRole("heading", { name: "Notes" }).nth(1)).toHaveFocus();
  expect(pane.element().scrollTop).toBeGreaterThan(0);
  expect(workspace.scrollTop).toBe(20);
  await screen.getByRole("combobox").click();
  await page.getByRole("option", { name: "Version 1" }).click();
  await expect.element(pane.getByRole("heading", { name: "The winter transect" })).toBeVisible();
  await expect.element(outline).not.toBeInTheDocument();
  await button("Back to current").click();
  await expect.element(outline).toBeVisible();
  expect(pane.element().scrollTop).toBe(0);
  await screen.getByRole("radio", { name: "Markdown" }).click();
  await expect.element(outline).not.toBeInTheDocument();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  const draft = "# Revised\n\n## Route\n\n### New sightings";
  await body.fill(draft);
  await screen.getByRole("radio", { name: "Preview" }).click();
  await outline.click();
  await page.getByRole("menuitem", { name: "New sightings" }).click();
  await expect.element(button("Save")).toBeEnabled();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  await expect.element(body).toHaveValue(draft);
  expect(fetch.mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});
