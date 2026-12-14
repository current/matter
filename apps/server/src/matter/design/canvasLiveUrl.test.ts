// oxlint-disable effecttsgo/node-builtin-import -- Promise store tests over temp dirs.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";

const directories: string[] = [];
beforeEach(() => setDesignCanvasEnabled(true));
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories.splice(0).map((path) => NodeFSP.rm(path, { recursive: true, force: true })),
  );
});

const frame = {
  id: "home",
  title: "Home",
  html: "<main><h1>Hello</h1></main>",
  width: 1440,
  height: 900,
  expectedRevision: 0,
};

async function setup() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-live-"));
  directories.push(directory);
  const store = makeCanvasLibraryStore(directory);
  await store.create({ id: "work", title: "Work" });
  await store.putFrame({ workId: "work", pageId: "page-main", frame });
  const home = async (from = store) => (await from.get("work")).pages[0]!.frames[0]!;
  return { directory, store, home };
}

it("links a frame to its live page, keeps it on disk, and clears it with null", async () => {
  const { directory, store, home } = await setup();
  const before = await home();
  await store.layout({
    workId: "work",
    pageId: "page-main",
    frames: [{ id: "home", liveUrl: "/settings" }],
  });
  expect(await home()).toMatchObject({ liveUrl: "/settings", revision: before.revision });
  expect(await home(makeCanvasLibraryStore(directory))).toMatchObject({ liveUrl: "/settings" });

  // A patch without liveUrl leaves the link alone.
  await store.layout({ workId: "work", pageId: "page-main", frames: [{ id: "home", x: 40 }] });
  expect(await home()).toMatchObject({ x: 40, liveUrl: "/settings" });

  await store.layout({
    workId: "work",
    pageId: "page-main",
    frames: [{ id: "home", liveUrl: null }],
  });
  expect(await home()).not.toHaveProperty("liveUrl");
  expect(await home(makeCanvasLibraryStore(directory))).not.toHaveProperty("liveUrl");
});

it("keeps the link when the frame's content is replaced, not when it is copied", async () => {
  const { store, home } = await setup();
  await store.layout({
    workId: "work",
    pageId: "page-main",
    frames: [{ id: "home", liveUrl: "http://localhost:5173/" }],
  });
  const linked = await home();
  await store.putFrame({
    workId: "work",
    pageId: "page-main",
    frame: { ...frame, html: "<main>New</main>", expectedRevision: linked.revision },
  });
  expect(await home()).toMatchObject({ liveUrl: "http://localhost:5173/" });
  await store.copyFrame({
    workId: "work",
    pageId: "page-main",
    fromFrameId: "home",
    frame: { id: "variant", title: "Variant" },
  });
  const copy = (await store.get("work")).pages[0]!.frames.find((item) => item.id === "variant");
  expect(copy).toBeDefined();
  expect(copy).not.toHaveProperty("liveUrl");
});
