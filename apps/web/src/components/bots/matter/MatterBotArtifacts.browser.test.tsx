import { EnvironmentId, type MatterBotArtifactDetail } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import "../../../index.css";
import "../../../../../../matter/shell.css";
import { MatterBotArtifacts, MatterBotArtifactsButton } from "./MatterBotArtifacts";

const { session, host } = vi.hoisted(() => ({
  session: vi.fn<() => string | null>(),
  host: vi.fn<() => string>(),
}));
vi.mock(import("../../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make(host()),
}));
vi.mock(import("../../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentSessionId: session,
}));

let sessionIndex = 0;
function setup() {
  host.mockReturnValue("local");
  session.mockReturnValue(`test-session-${++sessionIndex}`);
}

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

function Fixture({
  initial = true,
  canEdit = true,
  paused = false,
  unavailable = false,
}: {
  initial?: boolean;
  canEdit?: boolean;
  paused?: boolean;
  unavailable?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <div className="flex justify-end">
        <MatterBotArtifactsButton open={open} onOpenChange={setOpen} />
      </div>
      <MatterBotArtifacts
        config={config}
        botId="scout"
        canEdit={canEdit}
        paused={paused}
        unavailable={unavailable}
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
  setup();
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
  await expect.element(history()).toHaveTextContent("Version 3 · Current");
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
  setup();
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
  await page.viewport(1120, 720);
  await using screen = await render(<Fixture />);
  await button(/Field guide/).click();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  await body.fill("My route");
  await button("Save").click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  const divider = page.getByRole("separator", { name: "Resize artifacts" });
  (divider.element() as HTMLElement).focus();
  const original = Number(divider.element().getAttribute("aria-valuenow"));
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(divider).toHaveAttribute("aria-valuenow", String(original + 16));
  const panel = screen.getByRole("complementary", { name: "Artifacts" });
  expect(panel.element().getBoundingClientRect().width).toBe(original + 16);
  await button("Expand artifacts").click();
  await expect.element(screen.getByText("Chat")).not.toBeVisible();
  await button("Show chat").click();
  await expect.element(screen.getByText("Chat")).toBeVisible();
  await page.viewport(390, 740);
  await expect.element(body).toHaveValue("My route");
  await button("Back to chat").click();
  await button(/Resume editing/).click();
  await page.viewport(1120, 720);
  await expect.element(divider).toHaveAttribute("aria-valuenow", String(original + 16));
  await button("Close artifacts").click();
  await button(/^Artifacts$/).click();
  await expect.element(body).toHaveValue("My route");
  const reads = () =>
    _fetch.mock.calls.filter(
      ([url, init]) => init?.method === "GET" && url === base + "/" + latest.id,
    ).length;
  expect(reads()).toBe(1);
  await screen.rerender(<Fixture key="reconnected" initial={false} />);
  expect(reads()).toBe(1);
  await button(/Resume editing/).click();
  await expect.element(body).toHaveValue("My route");
  await expect.element(button(/^Save$/)).toBeDisabled();
  await button("Save a copy").click();
  await expect.element(screen.getByText("My route")).toBeVisible();
  await screen.rerender(<Fixture key="after-copy" initial={false} />);
  expect(button(/Resume editing/).elements()).toHaveLength(0);
  expect(writes).toEqual([
    { title: latest.title, content: "My route", expectedVersion: 2 },
    { title: latest.title, content: "My route", kind: "doc" },
  ]);
});

it("keeps app previews inert while filtering and honors the host's write scope on a paused bot", async () => {
  setup();
  const app = {
    ...latest,
    id: "app",
    title: "Field calculator",
    kind: "react",
    content: '<main><h1>Distance remaining</h1><img src="https://external.test/example" /></main>',
  };
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async (url) =>
      url === base
        ? Response.json({ artifacts: [latest, app] })
        : Response.json({ artifact: String(url).includes("/app") ? app : latest }),
    );
  await using screen = await render(<Fixture paused canEdit={false} />);
  await expect.element(screen.getByText("Distance remaining")).toBeVisible();
  expect(screen.container.querySelector("iframe, img")).toBeNull();
  expect(button("New artifact").elements()).toHaveLength(0);
  const search = screen.getByRole("searchbox");
  await search.fill("jsx FIELD");
  await expect.element(button(/Field calculator/)).toBeVisible();
  expect(button(/Field guide/).elements()).toHaveLength(0);
  await screen.getByRole("radio", { name: "Documents" }).click();
  await button("Clear filters").click();
  await button(/Field guide/).click();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  await expect.element(body).toHaveAttribute("readonly");
  await screen.rerender(<Fixture paused />);
  await body.fill("Revised plan");
  await screen.rerender(<Fixture unavailable />);
  await expect.element(body).toHaveAttribute("readonly");
  expect(button("Save").elements()).toHaveLength(0);
  await screen.rerender(<Fixture key="reconnected" paused />);
  await expect.element(body).toHaveValue("Revised plan");
  await expect.element(button("Save")).toBeEnabled();
});

it("keeps the original revision through navigation and reconnect until the user discards the draft", async () => {
  setup();
  let current = latest;
  const writes: string[] = [];
  using confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (url, init) => {
    if (init?.method && init.method !== "GET") writes.push(init.method);
    return Response.json(url === base ? { artifacts: [current] } : { artifact: current });
  });
  await using screen = await render(<Fixture />);
  await button(/Field guide/).click();
  await screen.getByRole("radio", { name: "Markdown" }).click();
  const body = screen.getByRole("textbox", { name: "Markdown" });
  await body.fill("First edit");
  await body.fill(latest.content);
  await expect.element(history()).toBeVisible();
  await body.fill("Keep this route");
  await screen.router!.navigate({ to: "/settings" });
  expect(confirm).not.toHaveBeenCalled();
  await screen.rerender(null);
  current = { ...latest, version: 3, content: "Updated on host" };
  await screen.rerender(<Fixture />);
  await expect.element(body).toHaveValue("Keep this route");
  await expect.element(button(/^Save$/)).toBeDisabled();
  await expect.element(button("Save a copy")).toBeEnabled();
  await body.fill("My revised route");
  await button("Load latest").click();
  await expect.element(body).toHaveValue("My revised route");
  await button("Load latest").click();
  await expect.element(body).toHaveValue(current.content);
  await screen.rerender(<Fixture key="after-discard" initial={false} />);
  expect(button(/Resume editing/).elements()).toHaveLength(0);
  expect(writes).toEqual([]);
});

it("resumes new artifacts only in their original host and session and clears them on confirmed Back", async () => {
  setup();
  const original = session();
  using _fetch = vi
    .spyOn(window, "fetch")
    .mockImplementation(async () => Response.json({ artifacts: [] }));
  using confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  await using screen = await render(<Fixture />);
  await button("New artifact").click();
  await page.getByRole("menuitem", { name: "HTML page" }).click();
  const title = screen.getByRole("textbox", { name: "Artifact title" });
  const source = screen.getByRole("textbox", { name: "Source" });
  await title.fill("Private draft");
  await source.fill("<main>Notes</main>");
  session.mockReturnValue("other-session");
  await screen.rerender(<Fixture paused />);
  await expect.element(button("New artifact")).toBeVisible();
  expect(source.elements()).toHaveLength(0);
  expect(button(/Resume editing/).elements()).toHaveLength(0);
  session.mockReturnValue(original);
  host.mockReturnValue("other-host");
  await screen.rerender(<Fixture key="remote" initial={false} />);
  expect(button(/Resume editing/).elements()).toHaveLength(0);
  host.mockReturnValue("local");
  await screen.rerender(<Fixture key="original" initial={false} />);
  await button(/Resume editing.*Private draft/).click();
  await expect.element(source).toHaveValue("<main>Notes</main>");
  await expect.element(title).toHaveValue("Private draft");
  await button("Back to artifacts").click();
  expect(confirm).toHaveBeenCalledOnce();
  await screen.rerender(<Fixture key="after-back" initial={false} />);
  expect(button(/Resume editing/).elements()).toHaveLength(0);
});
