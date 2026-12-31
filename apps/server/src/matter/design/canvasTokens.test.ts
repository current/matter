// oxlint-disable effecttsgo/node-builtin-import -- Temp state dirs for the store round-trip.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { designWorkTokens } from "@t3tools/shared/matterDesign/designCanvasTokens";

import {
  applyCanvasTokenOperations,
  canvasTokenLibrarySource,
  canvasTokensHash,
  dropUndeclaredVariables,
} from "./canvasTokens.ts";
import { setDesignCanvasEnabled } from "./designCanvasAccess.ts";
import { findDesignLayers } from "./designCanvasRead.ts";

const frame = (style: string, layers: Record<string, string>): DesignFrame => ({
  id: "f",
  title: "F",
  x: 0,
  y: 0,
  width: 200,
  height: 200,
  revision: 1,
  style,
  layers: {
    roots: Object.keys(layers),
    nodes: Object.entries(layers).map(([id, layerStyle]) => ({
      id,
      type: "element" as const,
      tag: "div",
      attributes: { style: layerStyle },
      children: [],
    })),
  },
});

const work = (frames: DesignFrame[] = []): CanvasWork => ({
  version: 3,
  kind: "work",
  id: "w",
  title: "W",
  folderId: null,
  projectId: null,
  createdAt: "",
  updatedAt: "",
  archivedAt: null,
  chats: [],
  pages: [{ id: "p", title: "P", viewport: { x: 0, y: 0, zoom: 1 }, comments: [], frames }],
});

describe("token batches", () => {
  it("creates, updates, deletes and switches theme in one batch", () => {
    const next = applyCanvasTokenOperations(work(), {
      operations: [
        { type: "set", name: "--brand", value: "#0a7" },
        { type: "set", name: "--text-sm", value: "0.875rem" },
        { type: "set", name: "--temp", value: "1px" },
        { type: "set", name: "--brand", dark: "#5fd", description: "Primary action" },
        { type: "delete", name: "--temp" },
      ],
      theme: "dark",
    });
    expect(next.tokens).toEqual([
      {
        name: "--brand",
        kind: "color",
        value: "#0a7",
        modes: { dark: "#5fd" },
        description: "Primary action",
      },
      // rem becomes px, as in layer styles: frames render inside Matter's own document.
      { name: "--text-sm", kind: "font-size", value: "14px" },
    ]);
    expect(next.tokenTheme).toBe("dark");
    const cleared = applyCanvasTokenOperations(next, {
      operations: [{ type: "set", name: "--brand", dark: null, description: null }],
      theme: "light",
    });
    expect(cleared.tokens?.[0]).toEqual({ name: "--brand", kind: "color", value: "#0a7" });
    expect(cleared.tokenTheme).toBeUndefined();
  });

  it("renames a token and rewrites every var() that reads it", () => {
    const start = applyCanvasTokenOperations(
      work([frame("color:var(--ink)", { a: "border:1px solid var(--ink, red)", b: "gap:4px" })]),
      {
        operations: [
          { type: "set", name: "--ink", value: "#111" },
          { type: "set", name: "--ink-soft", value: "var(--ink)" },
        ],
      },
    );
    const renamed = applyCanvasTokenOperations(start, {
      operations: [{ type: "rename", name: "--ink", to: "--text" }],
    });
    expect(renamed.tokens?.map((token) => [token.name, token.value])).toEqual([
      ["--text", "#111"],
      ["--ink-soft", "var(--text)"],
    ]);
    const renderedFrame = renamed.pages[0]!.frames[0]!;
    expect(renderedFrame.style).toBe("color:var(--text)");
    expect(renderedFrame.revision).toBe(2);
    expect(
      renderedFrame.layers.nodes.map((node) => node.type === "element" && node.attributes.style),
    ).toEqual(["border:1px solid var(--text, red)", "gap:4px"]);
  });

  it("refuses bad values, unknown aliases and loops, changing nothing", () => {
    const refuse = (operations: Parameters<typeof applyCanvasTokenOperations>[1]["operations"]) =>
      expect(() => applyCanvasTokenOperations(work(), { operations }));
    refuse([{ type: "set", name: "--a", value: "red;background:blue" }]).toThrow(/one CSS value/);
    refuse([{ type: "set", name: "--a", value: "url(https://evil.example/x.png)" }]).toThrow(
      /external resource/,
    );
    refuse([{ type: "set", name: "--a", value: "var(--missing)" }]).toThrow(/not a token/);
    refuse([
      { type: "set", name: "--a", value: "var(--b)" },
      { type: "set", name: "--b", value: "var(--a)" },
    ]).toThrow(/loop/);
    refuse([{ type: "set", name: "--a" }]).toThrow(/give it a value/);
    refuse([{ type: "rename", name: "--a", to: "--b" }]).toThrow(/No token/);
  });

  it("adds, renames, deletes and reorders modes, keeping every mode's look", () => {
    const start = applyCanvasTokenOperations(work([frame("", {})]), {
      operations: [
        { type: "add_mode", mode: "high-contrast" },
        {
          type: "set",
          name: "--ink",
          value: "#222",
          modes: { dark: "#eee", "high-contrast": "#000" },
        },
        { type: "set", name: "--gap", value: "8px" },
      ],
      theme: "high-contrast",
      frameModes: [{ frameId: "f", mode: "dark" }],
    });
    expect(start.tokenModes?.map((mode) => `${mode.id}:${mode.name}`)).toEqual([
      "light:Light",
      "dark:Dark",
      "high-contrast:High contrast",
    ]);
    expect(start.tokenTheme).toBe("high-contrast");
    expect(start.pages[0]!.frames[0]!.tokenMode).toBe("dark");
    expect(start.pages[0]!.frames[0]!.revision).toBe(2);

    const swapped = applyCanvasTokenOperations(start, {
      operations: [{ type: "default_mode", mode: "dark" }],
    });
    expect(swapped.tokenModes?.map((mode) => mode.id)).toEqual(["dark", "light", "high-contrast"]);
    expect(swapped.tokens).toEqual([
      {
        name: "--ink",
        kind: "color",
        value: "#eee",
        modes: { light: "#222", "high-contrast": "#000" },
      },
      { name: "--gap", kind: "spacing", value: "8px" },
    ]);

    const trimmed = applyCanvasTokenOperations(swapped, {
      operations: [
        { type: "rename_mode", mode: "light", label: "Day" },
        { type: "delete_mode", mode: "high-contrast" },
      ],
    });
    expect(trimmed.tokenModes).toEqual([
      { id: "dark", name: "Dark" },
      { id: "light", name: "Day" },
    ]);
    expect(trimmed.tokens?.[0]!.modes).toEqual({ light: "#222" });
    // The work rendered in the deleted mode: it goes back to the default.
    expect(trimmed.tokenTheme).toBeUndefined();

    const refuse = (operations: Parameters<typeof applyCanvasTokenOperations>[1]["operations"]) =>
      expect(() => applyCanvasTokenOperations(trimmed, { operations }));
    refuse([{ type: "delete_mode", mode: "dark" }]).toThrow(/default mode/);
    refuse([{ type: "set", name: "--ink", modes: { sepia: "#753" } }]).toThrow(
      /No token mode sepia/,
    );
    refuse([{ type: "set", name: "--ink", modes: { dark: "#000" } }]).toThrow(/default mode/);
    refuse([{ type: "add_mode", mode: "light" }]).toThrow(/already/);
    expect(() =>
      applyCanvasTokenOperations(trimmed, {
        operations: [],
        frameModes: [{ frameId: "x", mode: null }],
      }),
    ).toThrow(/No frame x/);
  });

  it("keeps a work on the two default modes storing none, as before modes", () => {
    const next = applyCanvasTokenOperations(work(), {
      operations: [{ type: "set", name: "--ink", value: "#111", dark: "#eee" }],
    });
    expect(next.tokenModes).toBeUndefined();
    expect(next.tokens?.[0]!.modes).toEqual({ dark: "#eee" });
  });

  it("links another work's tokens read-only and takes its updates when asked", () => {
    const source = applyCanvasTokenOperations(
      { ...work(), id: "lib", title: "Brand kit" },
      {
        operations: [
          { type: "add_mode", mode: "brand-b", label: "Brand B" },
          { type: "set", name: "--brand", value: "#0a7", modes: { "brand-b": "#a07" } },
          { type: "set", name: "--paper", value: "#fff", dark: "#111" },
        ],
      },
    );
    const sources = new Map([["lib", source]]);
    const at = () => "2026-12-01T00:00:00.000Z";
    const linked = applyCanvasTokenOperations(
      work(),
      {
        operations: [
          { type: "link_library", workId: "lib" },
          // The work's own token aliases the library's, and its own --paper wins.
          { type: "set", name: "--button", value: "var(--brand)" },
          { type: "set", name: "--paper", value: "#fafafa" },
        ],
      },
      sources,
      at,
    );
    const library = linked.tokenLibraries![0]!;
    expect(library).toMatchObject({
      workId: "lib",
      title: "Brand kit",
      hash: canvasTokenLibrarySource(source)!.hash,
      linkedAt: at(),
    });
    expect(library.tokens.map((token) => token.name)).toEqual(["--brand", "--paper"]);
    expect(linked.tokenModes?.map((mode) => mode.id)).toEqual(["light", "dark", "brand-b"]);
    expect(designWorkTokens(linked).map((token) => `${token.name}=${token.value}`)).toEqual([
      "--brand=#0a7",
      "--paper=#fafafa",
      "--button=var(--brand)",
    ]);
    expect(canvasTokensHash(linked)).not.toBe(canvasTokensHash({ ...linked, tokenLibraries: [] }));

    // The source changes: its hash moves on and an update takes the new tokens.
    const changed = applyCanvasTokenOperations(source, {
      operations: [{ type: "set", name: "--brand", value: "#0b8" }],
    });
    expect(canvasTokenLibrarySource(changed)!.hash).not.toBe(library.hash);
    const updated = applyCanvasTokenOperations(
      linked,
      { operations: [{ type: "update_library", workId: "lib" }] },
      new Map([["lib", changed]]),
      at,
    );
    expect(updated.tokenLibraries![0]!.hash).toBe(canvasTokenLibrarySource(changed)!.hash);
    expect(updated.tokenLibraries![0]!.tokens[0]!.value).toBe("#0b8");

    // Unlinking a library the work's own tokens still alias is refused.
    expect(() =>
      applyCanvasTokenOperations(updated, {
        operations: [{ type: "unlink_library", workId: "lib" }],
      }),
    ).toThrow(/--button aliases --brand/);
    const unlinked = applyCanvasTokenOperations(updated, {
      operations: [
        { type: "delete", name: "--button" },
        { type: "unlink_library", workId: "lib" },
      ],
    });
    expect(unlinked.tokenLibraries).toBeUndefined();
    expect(() =>
      applyCanvasTokenOperations(work(), { operations: [{ type: "link_library", workId: "w" }] }),
    ).toThrow(/own tokens/);
    expect(() =>
      applyCanvasTokenOperations(
        { ...source, tokenLibraries: [] },
        { operations: [{ type: "link_library", workId: "w" }] },
        new Map([["w", linked]]),
      ),
    ).toThrow(/link one way/);
  });

  it("hashes tokens and theme", () => {
    const a = applyCanvasTokenOperations(work(), {
      operations: [{ type: "set", name: "--a", value: "1px" }],
    });
    expect(canvasTokensHash(a)).toMatch(/^[a-f0-9]{12}$/);
    expect(canvasTokensHash(a)).not.toBe(canvasTokensHash({ ...a, tokenTheme: "dark" }));
    expect(canvasTokensHash(a)).not.toBe(canvasTokensHash(work()));
  });
});

describe("var() in agent writes", () => {
  const tokens = [{ name: "--brand", kind: "color" as const, value: "#0a7" }];

  it("keeps declared tokens and frame variables, drops the rest from changed styles only", () => {
    const before = frame("--gap:8px", { old: "color:var(--legacy)", a: "" });
    const after = frame("--gap:8px", {
      old: "color:var(--legacy)",
      a: "color:var(--brand);gap:var(--gap);background:var(--nope);padding:4px",
    });
    const checked = dropUndeclaredVariables(after, before, tokens);
    const styles = checked.frame.layers.nodes.map(
      (node) => node.type === "element" && node.attributes.style,
    );
    expect(styles).toEqual([
      "color:var(--legacy)",
      "color:var(--brand);gap:var(--gap);padding:4px",
    ]);
    expect(checked.dropped).toEqual([
      "Dropped background on layer a: var(--nope) is not a token on this canvas; add it with design_set_tokens or write the value",
    ]);
  });

  it("leaves a write without var() untouched", () => {
    const after = frame("", { a: "color:red" });
    expect(dropUndeclaredVariables(after, undefined, tokens)).toEqual({
      frame: after,
      dropped: [],
    });
  });
});

describe("store", () => {
  const directories: string[] = [];
  beforeEach(() => setDesignCanvasEnabled(true));
  afterEach(async () => {
    setDesignCanvasEnabled(false);
    await Promise.all(
      directories.splice(0).map((directory) => NodeFSP.rm(directory, { recursive: true })),
    );
  });
  const setup = async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-tokens-"));
    directories.push(directory);
    const store = makeCanvasLibraryStore(directory);
    await store.create({ id: "w", title: "W" });
    return { directory, store };
  };

  it("persists tokens with the work and bakes the ones a thumbnail reads into its preview", async () => {
    const { directory, store } = await setup();
    await store.setTokens({
      workId: "w",
      operations: [
        { type: "set", name: "--brand", value: "#0a7", dark: "#5fd" },
        { type: "set", name: "--unused", value: "1px" },
      ],
      theme: "dark",
    });
    await store.putFrame({
      workId: "w",
      pageId: "page-main",
      frame: {
        id: "f",
        title: "F",
        html: '<p style="color:var(--brand)">Hi</p>',
        width: 100,
        height: 100,
        expectedRevision: 0,
      },
    });
    const reopened = makeCanvasLibraryStore(directory);
    const saved = await reopened.get("w");
    expect(saved.tokens?.map((token) => token.name)).toEqual(["--brand", "--unused"]);
    expect(saved.tokenTheme).toBe("dark");
    const { works } = await reopened.list();
    expect(works[0]!.preview!.style).toBe("--brand:#5fd");
  });

  it("reads a work stored with light/dark tokens unchanged", async () => {
    const { directory } = await setup();
    const key = NodeCrypto.createHash("sha256").update("w").digest("hex");
    const file = (await NodeFSP.readdir(directory, { recursive: true })).find((name) =>
      name.endsWith(`${key}.json`),
    );
    const path = NodePath.join(directory, file!);
    const stored = JSON.parse(await NodeFSP.readFile(path, "utf8"));
    await NodeFSP.writeFile(
      path,
      JSON.stringify({
        ...stored,
        tokens: [{ name: "--ink", kind: "color", value: "#111", dark: "#eee" }],
        tokenTheme: "dark",
      }),
    );
    const saved = await makeCanvasLibraryStore(directory).get("w");
    expect(saved.tokens).toEqual([
      { name: "--ink", kind: "color", value: "#111", modes: { dark: "#eee" } },
    ]);
    expect(saved.tokenTheme).toBe("dark");
    expect(saved.tokenModes).toBeUndefined();
  });

  it("links a library through the store and reports its hash in the source's summary", async () => {
    const { store } = await setup();
    await store.create({ id: "lib", title: "Kit" });
    await store.setTokens({
      workId: "lib",
      operations: [{ type: "set", name: "--brand", value: "#0a7" }],
    });
    const offered = (await store.list()).works.find((summary) => summary.id === "lib")!;
    expect(offered.tokenLibrary?.count).toBe(1);
    const linked = await store.setTokens({
      workId: "w",
      operations: [{ type: "link_library", workId: "lib" }],
    });
    expect(linked.tokenLibraries?.[0]?.hash).toBe(offered.tokenLibrary!.hash);
    // An agent may now write var(--brand): the library declares it.
    const put = await store.putFrame({
      workId: "w",
      pageId: "page-main",
      frame: {
        id: "f",
        title: "F",
        html: '<p style="color:var(--brand)">Hi</p>',
        width: 100,
        height: 100,
        expectedRevision: 0,
      },
    });
    expect(put.dropped).toEqual([]);
    await store.setTokens({
      workId: "lib",
      operations: [{ type: "set", name: "--brand", value: "#0b8" }],
    });
    const changed = (await store.list()).works.find((summary) => summary.id === "lib")!;
    expect(changed.tokenLibrary!.hash).not.toBe(linked.tokenLibraries![0]!.hash);
    // The page and a frame pick their own modes from the editor.
    await store.changePages({
      workId: "w",
      operation: { type: "set_token_mode", id: "page-main", mode: "dark" },
    });
    await expect(
      store.changePages({
        workId: "w",
        operation: { type: "set_token_mode", id: "page-main", mode: "sepia" },
      }),
    ).rejects.toThrow(/No token mode sepia/);
    const laid = await store.layout({
      workId: "w",
      pageId: "page-main",
      frames: [{ id: "f", tokenMode: "light" }],
    });
    expect(laid.pages[0]!.tokenMode).toBe("dark");
    expect(laid.pages[0]!.frames[0]!.tokenMode).toBe("light");
  });

  it("still reads a work stored before tokens existed", async () => {
    const { store } = await setup();
    const saved = await store.get("w");
    expect(saved.tokens).toBeUndefined();
    expect(saved.tokenTheme).toBeUndefined();
  });

  it("drops an agent's var() of an unknown name, and lets the editor write what it likes", async () => {
    const { store } = await setup();
    await store.setTokens({
      workId: "w",
      operations: [{ type: "set", name: "--brand", value: "red" }],
    });
    const put = await store.putFrame({
      workId: "w",
      pageId: "page-main",
      frame: {
        id: "f",
        title: "F",
        html: '<p style="color:var(--brand);background:var(--ghost)">Hi</p>',
        width: 100,
        height: 100,
        expectedRevision: 0,
      },
    });
    expect(put.dropped.some((line) => line.includes("var(--ghost)"))).toBe(true);
    const layer = put.frame.layers.nodes.find((node) => node.type === "element")!;
    const agent = await store.editLayers(
      {
        workId: "w",
        pageId: "page-main",
        edit: {
          frameId: "f",
          mutationId: "m1",
          operations: [
            { type: "set_styles", nodeId: layer.id, styles: { border: "1px solid var(--x)" } },
          ],
        },
      },
      undefined,
      undefined,
      { agent: true },
    );
    expect(agent.dropped).toHaveLength(1);
    const user = await store.editLayers({
      workId: "w",
      pageId: "page-main",
      edit: {
        frameId: "f",
        mutationId: "m2",
        operations: [
          { type: "set_styles", nodeId: layer.id, styles: { border: "1px solid var(--x)" } },
        ],
      },
    });
    expect(user.dropped).toEqual([]);
  });
});

describe("finding layers by style value", () => {
  const tokens = [
    { name: "--ink", kind: "color" as const, value: "#1a1a1a", modes: { dark: "#eeeeee" } },
    { name: "--text", kind: "color" as const, value: "var(--ink)" },
  ];
  const frames = [
    {
      ...frame("--local:#1A1A1A", {
        hex: "color:#1a1a1a",
        rgb: "border:1px solid rgb(26 26 26)",
        bound: "color:var(--text)",
        local: "background:var(--local)",
        other: "color:#222;padding:16px 24px",
      }),
    },
  ];
  const find = (value: string, extra: { property?: string; theme?: "dark" } = {}) =>
    findDesignLayers(frames, { value, tokens, ...extra }, { limit: 30 }).matches.map(
      (match) => match.layerId,
    );

  it("matches a colour in any notation, through tokens and frame variables", () => {
    expect(find("#1a1a1a")).toEqual(["hex", "rgb", "bound", "local"]);
    expect(find("rgb(26, 26, 26)", { property: "color" })).toEqual(["hex", "bound"]);
    expect(find("#eeeeee", { theme: "dark" })).toEqual(["bound"]);
  });

  it("matches the layers bound to a token, and literal values", () => {
    expect(find("var(--text)")).toEqual(["bound"]);
    expect(find("--ink")).toEqual([]);
    expect(find("16px")).toEqual(["other"]);
    const match = findDesignLayers(frames, { value: "#1a1a1a", tokens }, { limit: 30 }).matches[2];
    expect(match?.style).toEqual({ property: "color", value: "var(--text)", resolved: "#1a1a1a" });
  });
});
