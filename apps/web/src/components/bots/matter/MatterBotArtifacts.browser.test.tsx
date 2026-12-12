import type { MatterBotArtifactDetail } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import "../../../index.css";
import { MatterBotArtifacts, MatterBotArtifactsButton } from "./MatterBotArtifacts";

const latest = {
  id: "241ed42c-58b8-4491-91d1-de832eea057e",
  botId: "scout",
  kind: "doc",
  title: "Field guide",
  version: 2,
  createdAt: "2026-12-11T12:00:00.000Z",
  updatedAt: "2026-12-12T09:01:00.000Z",
  content: "# Winter field notes",
} satisfies MatterBotArtifactDetail;
const old = { ...latest, version: 1, title: "Trail notes", content: "# First route" };
const config = { baseUrl: "https://host.test", headers: {} };
const base = `${config.baseUrl}/api/mattr/native-bots/scout/artifacts`;

function Fixture({ initial = true }: { initial?: boolean }) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex justify-end">
        <MatterBotArtifactsButton open={open} onOpenChange={setOpen} />
      </div>
      <MatterBotArtifacts
        config={config}
        botId="scout"
        canEdit
        latestRun={{
          startedAt: "2026-12-12T09:00:00.000Z",
          completedAt: "2026-12-12T09:02:00.000Z",
        }}
        open={open}
        onOpenChange={setOpen}
      >
        <div className="p-4">Chat</div>
      </MatterBotArtifacts>
    </div>
  );
}

const button = (name: string | RegExp) => page.getByRole("button", { name });
const history = () => page.getByRole("combobox", { name: "Version history" });

it("restores an earlier title and body against the current version, then deletes only the confirmed version", async () => {
  const writes: unknown[] = [];
  let current: MatterBotArtifactDetail | null = latest;
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (url === base) return Response.json({ artifacts: current ? [current] : [] });
    if (init?.method === "DELETE") {
      writes.push(url);
      current = null;
      return Response.json({ ok: true });
    }
    if (init?.method === "PUT") {
      writes.push(JSON.parse(String(init.body)));
      current = { ...old, version: 3 };
    }
    return Response.json({
      artifact: url === base + "/" + latest.id + "?version=1" ? old : current,
    });
  });
  using confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await using screen = await render(<Fixture initial={false} />);
  await button(/Latest artifact/).click();
  await expect.element(screen.getByRole("heading", { name: "Winter field notes" })).toBeVisible();
  await history().click();
  await page.getByRole("option", { name: "Version 1" }).click();
  await expect.element(screen.getByRole("heading", { name: "First route" })).toBeVisible();
  await button("Restore as new version").click();
  await expect.element(history()).toHaveTextContent("Version 3");
  expect(writes).toEqual([{ title: old.title, content: old.content, expectedVersion: 2 }]);
  const deleteArtifact = async () => {
    await button("Artifact actions").click();
    await page.getByRole("menuitem", { name: /Delete artifact/ }).click();
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(old.title));
  };
  await deleteArtifact();
  expect(writes).toHaveLength(1);
  await deleteArtifact();
  await expect.element(screen.getByText("No artifacts yet")).toBeVisible();
  expect(writes[1]).toBe(base + "/" + latest.id + "?version=3");
});

it("keeps a conflicting draft across panel toggles and saves a copy without overwriting the bot’s changes", async () => {
  const writes: unknown[] = [];
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (init?.method === "PUT") {
      writes.push(JSON.parse(String(init.body)));
      return Response.json({ error: "conflict" }, { status: 409 });
    }
    if (init?.method === "POST") {
      const draft = JSON.parse(String(init.body));
      writes.push(draft);
      return Response.json({ artifact: { ...latest, ...draft, id: "copy", version: 1 } });
    }
    return url === base
      ? Response.json({ artifacts: [latest] })
      : Response.json({ artifact: latest });
  });
  await using screen = await render(<Fixture />);
  await button(/Field guide/).click();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  await body.fill("My route");
  await button("Save").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await button("Close artifacts").click();
  await button(/^Artifacts$/).click();
  await expect.element(body).toHaveValue("My route");
  await button("Save a copy").click();
  await expect.element(screen.getByText("My route")).toBeVisible();
  expect(writes).toEqual([
    { title: latest.title, content: "My route", expectedVersion: 2 },
    { title: latest.title, content: "My route", kind: "doc" },
  ]);
});
