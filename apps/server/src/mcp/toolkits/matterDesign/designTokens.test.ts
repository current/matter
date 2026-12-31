// oxlint-disable effecttsgo/node-builtin-import -- Temp state and project folders.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { makeCanvasFontService } from "../../../matter/design/canvasFonts.ts";
import { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import { setDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import { type DesignCall, makeDesignToolOperations } from "./canvasLibraryTools.ts";

const directories: string[] = [];
beforeEach(() => setDesignCanvasEnabled(true));
afterEach(async () => {
  setDesignCanvasEnabled(false);
  await Promise.all(
    directories.splice(0).map((directory) => NodeFSP.rm(directory, { recursive: true })),
  );
});

async function setup(project: Record<string, string> = {}) {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-token-tools-"));
  directories.push(directory);
  const root = NodePath.join(directory, "project");
  for (const [path, contents] of Object.entries(project)) {
    await NodeFSP.mkdir(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(root, path), contents);
  }
  await NodeFSP.mkdir(root, { recursive: true });
  const store = makeCanvasLibraryStore(NodePath.join(directory, "state"));
  const ops = makeDesignToolOperations({
    store,
    fonts: makeCanvasFontService({ stateDir: NodePath.join(directory, "state") }),
  });
  const call: DesignCall = {
    threadId: ThreadId.make("caller"),
    projectId: ProjectId.make("project"),
    runId: "turn-1",
    workspaceRoot: root,
    authorize: async () => {},
    signal: new AbortController().signal,
  };
  await ops.createCanvas({ id: "w", title: "W" }, call);
  return { store, ops, call };
}

describe("design token tools", () => {
  it("sets, reads in three formats and reports a hash that follows every change", async () => {
    const { ops, call } = await setup();
    const empty = JSON.parse((await ops.getTokens({ workId: "w" })).text);
    expect(empty.tokens).toEqual([]);
    expect(empty.hint).toMatch(/design_import_project_tokens/);
    const set = await ops.setTokens(
      {
        workId: "w",
        operations: [
          { type: "set", name: "--ink", value: "#111", dark: "#eee" },
          { type: "set", name: "--color-text", value: "var(--ink)" },
        ],
      },
      call,
    );
    expect(set.created).toEqual(["--ink", "--color-text"]);
    expect(set.hash).not.toBe(empty.hash);
    const json = JSON.parse((await ops.getTokens({ workId: "w" })).text);
    expect(json.hash).toBe(set.hash);
    expect(json.tokens[1]).toEqual({
      name: "--color-text",
      kind: "color",
      value: "var(--ink)",
      resolved: "#111",
    });
    const css = (await ops.getTokens({ workId: "w", format: "css" })).text;
    expect(css).toContain(`hash ${set.hash}`);
    expect(css).toContain('[data-mode="dark"] {\n  --ink: #eee;\n}');
    expect((await ops.getTokens({ workId: "w", format: "tailwind" })).text).toContain(
      "@theme inline {\n  --color-ink: var(--ink);\n}",
    );
    const dark = await ops.setTokens({ workId: "w", operations: [], theme: "dark" }, call);
    expect(dark.theme).toBe("dark");
    expect(dark.hash).not.toBe(set.hash);
    const canvas = await ops.readCanvas({ workId: "w", pageId: "page-main" });
    expect(canvas.tokens).toMatchObject({ count: 2, theme: "dark", hash: dark.hash });
  });

  it("lists, links and updates token libraries", async () => {
    const { store, ops, call } = await setup();
    await store.create({ id: "kit", title: "Kit" });
    await ops.setTokens(
      { workId: "kit", operations: [{ type: "set", name: "--brand", value: "#0a7" }] },
      call,
    );
    const offered = JSON.parse((await ops.getTokens({ workId: "w", format: "libraries" })).text);
    expect(offered.linked).toEqual([]);
    expect(offered.available).toEqual([
      expect.objectContaining({ workId: "kit", title: "Kit", count: 1 }),
    ]);
    const linked = await ops.setTokens(
      { workId: "w", operations: [{ type: "link_library", workId: "kit" }] },
      call,
    );
    expect(linked).toMatchObject({ count: 0, libraryTokens: 1 });
    const json = JSON.parse((await ops.getTokens({ workId: "w" })).text);
    expect(json.tokens).toEqual([
      expect.objectContaining({ name: "--brand", value: "#0a7", library: "Kit" }),
    ]);
    await ops.setTokens(
      { workId: "kit", operations: [{ type: "set", name: "--brand", value: "#0b8" }] },
      call,
    );
    const outdated = JSON.parse((await ops.getTokens({ workId: "w", format: "libraries" })).text);
    expect(outdated.linked[0].state).toMatch(/^outdated/);
    expect(outdated.available).toEqual([]);
    await ops.setTokens(
      { workId: "w", operations: [{ type: "update_library", workId: "kit" }] },
      call,
    );
    const current = JSON.parse((await ops.getTokens({ workId: "w", format: "libraries" })).text);
    expect(current.linked[0].state).toBe("current");
  });

  it("imports the chat's project tokens, and finds layers by colour", async () => {
    const { ops, call } = await setup({
      "src/app/globals.css": ":root { --brand: #1a1a1a; } .dark { --brand: #fafafa; }",
    });
    const imported = await ops.importProjectTokens({ workId: "w" }, call);
    expect(imported).toMatchObject({ found: 1, created: ["--brand"], count: 1 });
    expect(imported.sources).toEqual([{ path: "src/app/globals.css", format: "css", tokens: 2 }]);
    await ops.putFrame(
      {
        workId: "w",
        pageId: "page-main",
        frame: {
          id: "f",
          title: "F",
          html: '<p style="color:var(--brand)">A</p><p style="color:rgb(26,26,26)">B</p><p style="color:#222">C</p>',
          width: 200,
          height: 200,
          expectedRevision: 0,
        },
      },
      { ...call, threadId: undefined },
    );
    const found = await ops.findLayers(
      { workId: "w", pageId: "page-main", value: "#1a1a1a" },
      call,
    );
    expect(found.total).toBe(2);
    expect(found.matches.map((match) => match.style?.value)).toEqual([
      "var(--brand)",
      "rgb(26,26,26)",
    ]);
    await expect(
      ops.findLayers({ workId: "w", pageId: "page-main", tag: "p", property: "color" }, call),
    ).rejects.toThrow(/give value too/);
  });

  it("refuses an import without a project folder", async () => {
    const { ops, call } = await setup();
    await expect(
      ops.importProjectTokens({ workId: "w" }, { ...call, workspaceRoot: null }),
    ).rejects.toThrow(/no project folder/);
  });
});
