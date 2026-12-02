import { describe, expect, it } from "vite-plus/test";

import { loadDesignIconSets } from "../../apps/server/src/mcp/toolkits/matterDesign/designIcons.ts";
import { makeFakeCanvas } from "./canvas.ts";
import { type Case, cases } from "./cases.ts";
import {
  diversity,
  type Fingerprint,
  fingerprint,
  gradeCase,
  hueName,
  radiiWritten,
} from "./direction.ts";
import { passingRun } from "./fixtures.ts";
import { type CheckId, grade, hex, parseColor, type Step } from "./grade.ts";

const ids = { workId: "work_1", pageId: "page_1" };
const check = (steps: ReadonlyArray<Step>, id: CheckId) =>
  grade(steps).checks.find((entry) => entry.id === id)!;
const insert = (html: string, parentId: string | null = "n1", css?: string) => ({
  kind: "call" as const,
  tool: "design_edit_layers",
  input: {
    ...ids,
    edit: {
      frameId: "frame_1",
      mutationId: "m",
      operations: [{ type: "insert_html", parentId, html, ...(css === undefined ? {} : { css }) }],
    },
  },
});
const screenshot: Step = {
  kind: "call",
  tool: "design_screenshot",
  input: { ...ids, frameId: "frame_1" },
};
const finishIndex = passingRun.findIndex(
  (step) => step.kind === "call" && step.tool === "design_finish",
);
/** The passing run with steps added just before `design_finish`. */
const beforeFinish = (...steps: ReadonlyArray<Step>) => [
  ...passingRun.slice(0, finishIndex),
  ...steps,
  ...passingRun.slice(finishIndex),
];
const putFrameIndex = passingRun.findIndex(
  (step) => step.kind === "call" && step.tool === "design_put_frame",
);
/** The passing run with its `design_put_frame` frame fields replaced. */
const withFrame = (frame: Readonly<Record<string, unknown>>) =>
  passingRun.map((step, index) => {
    if (index !== putFrameIndex || step.kind !== "call") return step;
    const input = step.input as { frame: Record<string, unknown> };
    return { ...step, input: { ...input, frame: { ...input.frame, ...frame } } };
  });

it("the reference run passes every check", () => {
  expect(grade(passingRun).checks.filter((entry) => !entry.pass)).toEqual([]);
});

it("the fake canvas answers the reference run without errors", () => {
  const canvas = makeFakeCanvas({ guideTopics: { guide: "the guide" }, placeholderPng: "AAAA" });
  const results = passingRun.flatMap((step) =>
    step.kind === "call" ? [canvas(step.tool, step.input)] : [],
  );
  expect(results.filter((result) => result.isError)).toEqual([]);
  expect(results[0]!.content).toEqual([{ type: "text", text: "the guide" }]);
  expect(results.at(-2)!.content.map((part) => part.type)).toEqual(["text", "image", "text"]);
});

it("the fake canvas paces writes as the server does", () => {
  const canvas = makeFakeCanvas({ guideTopics: { guide: "the guide" }, placeholderPng: "AAAA" });
  const ids = { workId: "work_1", pageId: "page_1" };
  const insert = { type: "insert_html", parentId: null, html: "<p>Row</p>" };
  const edit = (operations: ReadonlyArray<unknown>) =>
    canvas("design_edit_layers", { ...ids, edit: { frameId: "f", mutationId: "m", operations } });
  canvas("design_create_canvas", { id: "c", title: "T" });
  const frame = { id: "f", title: "F", html: "", width: 390, height: 844, expectedRevision: 0 };
  expect(canvas("design_put_frame", { ...ids, frame }).isError).toBe(false);
  expect(edit([insert, insert])).toMatchObject({ isError: true });
  expect(edit([insert]).isError).toBe(false);
  // Refused calls count too: this is the fourth write since the last screenshot.
  expect(edit([insert])).toMatchObject({ isError: true });
  canvas("design_screenshot", { ...ids, frameId: "f" });
  expect(edit([insert]).isError).toBe(false);
});

it("the fake canvas copies a frame with new layer ids", () => {
  const canvas = makeFakeCanvas({ guideTopics: { guide: "the guide" }, placeholderPng: "AAAA" });
  const ids = { workId: "work_1", pageId: "page_1" };
  canvas("design_create_canvas", { id: "c", title: "T" });
  const frame = { id: "f", title: "F", html: "<h1>Hi</h1>", width: 390, expectedRevision: 0 };
  canvas("design_put_frame", { ...ids, frame });
  const copy = canvas("design_put_frame", {
    ...ids,
    fromFrameId: "f",
    frame: { id: "g", title: "G", expectedRevision: 0 },
  });
  expect(copy.isError).toBe(false);
  const [part] = copy.content;
  const body = JSON.parse(part?.type === "text" ? part.text : "{}");
  expect(body).toMatchObject({ frameId: "g", copiedFrom: "f", textLayers: [{ text: "Hi" }] });
  expect(Object.values(body.elementIds)).not.toContain(Object.keys(body.elementIds)[0]);
});

it("the fake canvas answers design_icons from the bundled sets", async () => {
  const canvas = makeFakeCanvas({
    guideTopics: { guide: "the guide" },
    placeholderPng: "AAAA",
    iconSets: await loadDesignIconSets(),
  });
  const [part] = canvas("design_icons", { queries: ["Chase"], kind: "brand" }).content;
  expect(part).toMatchObject({ type: "text", text: expect.stringContaining("brands:chase <svg") });
});

describe("1. brief before the first mutating call", () => {
  const brief = passingRun.find((step) => step.kind === "text")!;
  const withoutBrief = passingRun.filter((step) => step !== brief);

  it("fails when the brief comes after the first write", () => {
    const late = [...withoutBrief.slice(0, 3), brief, ...withoutBrief.slice(3)];
    expect(check(late, "brief-first")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("design_create_canvas"),
    });
  });

  it("fails when the brief names moods but no hex palette", () => {
    const vague: Step = {
      kind: "text",
      text: "Mood candidates: alpine, ledger. Mood chosen: alpine, white and a blue accent.",
    };
    expect(check([withoutBrief[0]!, vague, ...withoutBrief.slice(1)], "brief-first").pass).toBe(
      false,
    );
  });

  it("allows reads before the brief", () => {
    const reads: ReadonlyArray<Step> = [
      { kind: "call", tool: "mcp__t3-code__design_list", input: {} },
      { kind: "call", tool: "design_read_canvas", input: ids },
    ];
    expect(check([...reads, ...passingRun], "brief-first").pass).toBe(true);
  });
});

describe("2. one visual group per write, screenshots between", () => {
  const settingsRow = (n: number) =>
    `<div style="display: flex; gap: 16px; padding: 16px 0;"><span style="width: 200px; font-size: 15px; color: #6B6B6B;">Setting ${n}</span><span style="font-size: 15px; color: #111111;">Value for setting ${n}</span></div>`;

  it("fails a whole screen in one insert", () => {
    const screen = `<main style="display: flex; flex-direction: column; gap: 32px;">${Array.from({ length: 10 }, (_, n) => settingsRow(n)).join("")}</main>`;
    expect(check(beforeFinish(insert(screen), screenshot), "small-groups")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("31 elements"),
    });
  });

  it("fails a whole screen written into design_put_frame", () => {
    const screen = `<div style="display: flex; flex-direction: column; gap: 32px;">${Array.from({ length: 10 }, (_, n) => settingsRow(n)).join("")}</div>`;
    expect(check(withFrame({ html: screen }), "small-groups").pass).toBe(false);
  });

  it("fails two HTML operations in one call", () => {
    const double = insert(settingsRow(1));
    const operations = (double.input.edit.operations as Array<unknown>).concat(
      double.input.edit.operations,
    );
    const call = {
      ...double,
      input: { ...double.input, edit: { ...double.input.edit, operations } },
    };
    expect(check(beforeFinish(call, screenshot), "small-groups")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("2 HTML operations"),
    });
  });

  it("fails four writes in a row without a screenshot", () => {
    const rows = [1, 2, 3, 4].map((n) => insert(settingsRow(n)));
    expect(check(beforeFinish(...rows, screenshot), "small-groups")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("4 writes in a row"),
    });
    expect(check(beforeFinish(...rows.slice(0, 3), screenshot), "small-groups").pass).toBe(true);
  });

  it("fails a run that never screenshots", () => {
    const blind = passingRun.filter(
      (step) => step.kind !== "call" || step.tool !== "design_screenshot",
    );
    expect(check(blind, "small-groups").pass).toBe(false);
  });

  it("exempts the pasted status bar, even beside one group", () => {
    const icon = `<svg width="82" height="22" viewBox="0 0 82 22">${'<path d="M0 0h4v4H0z"/>'.repeat(40)}</svg>`;
    const statusBar = `<div layer-name="Status bar" style="display: flex; align-items: center; gap: 154px; padding: 21px 24px 19px;">${Array.from({ length: 14 }, (_, n) => `<div style="display: flex; flex: 1;"><span style="font: 600 17px/22px Inter; color: #000000;">${n}</span></div>`).join("")}${icon}</div>`;
    const call = insert(statusBar);
    call.input.edit.operations.push({ type: "insert_html", parentId: "n1", html: settingsRow(1) });
    expect(check(beforeFinish(call, screenshot), "small-groups").pass).toBe(true);
  });
});

describe("3. pure white ground with one primary accent", () => {
  it("fails off-white × terracotta", () => {
    const cream = withFrame({ style: { background: "#F5EFE6" } });
    const terracotta = beforeFinish(
      insert(
        `<button style="padding: 10px 16px; background: #C4572F; color: #FFFFFF;">Save</button>`,
      ),
      insert(`<a style="color: #C4572F;">Export data</a>`),
      screenshot,
    );
    const steps = [...cream.slice(0, finishIndex), ...terracotta.slice(finishIndex)];
    expect(check(steps, "white-ground")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("off-white × terracotta cliché: #F5EFE6"),
    });
  });

  it("fails a cream ground set through a custom property on the wrapper", () => {
    const steps = withFrame({
      style: {},
      css: ":root { --ground: oklch(0.96 0.02 80); }",
      html: `<div layer-name="Page" style="display: flex; gap: 48px; padding: 64px; background: var(--ground);"><h1 style="margin: 0;">Settings</h1></div>`,
    });
    expect(check(steps, "white-ground")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("off-white"),
    });
  });

  it("fails a cool grey ground", () => {
    expect(
      check(withFrame({ style: { backgroundColor: "rgb(244, 245, 247)" } }), "white-ground").pass,
    ).toBe(false);
  });

  it("accepts white written as a keyword or in oklch", () => {
    expect(check(withFrame({ style: "background: white" }), "white-ground").pass).toBe(true);
    expect(check(withFrame({ style: { background: "oklch(1 0 0)" } }), "white-ground").pass).toBe(
      true,
    );
  });

  it("fails two accents competing equally", () => {
    // The reference run uses its blue accent three times; three greens tie it.
    const greens = `<div style="display: flex; gap: 8px;"><span style="color: #16A34A;">On track</span><span style="color: #16A34A;">Under budget</span><span style="color: #16A34A;">Saved</span></div>`;
    const steps = beforeFinish(insert(greens), screenshot);
    expect(check(steps, "white-ground")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("no single primary accent"),
    });
  });
});

describe("4. flex and gap, no margins, grid or tables", () => {
  it.each([
    [
      "a non-zero margin",
      `<div style="display: flex; gap: 8px; margin-top: 12px;">x</div>`,
      "margin-top",
    ],
    [
      "centring with margin: 0 auto",
      `<div style="display: flex; gap: 8px; margin: 0 auto;">x</div>`,
      "margin",
    ],
    ["display: grid", `<div style="display: grid; gap: 8px;">x</div>`, "display: grid"],
    ["a table", `<table><tr><td style="padding: 8px;">x</td></tr></table>`, "<table>"],
  ])("fails %s", (_name, html, reason) => {
    expect(check(beforeFinish(insert(html), screenshot), "flex-gap")).toMatchObject({
      pass: false,
      reason: expect.stringContaining(reason),
    });
  });

  it("fails a margin in a stylesheet or a camelCase style edit", () => {
    expect(
      check(
        beforeFinish(
          insert(`<p class="note">x</p>`, "n1", ".note { margin-bottom: 8px; }"),
          screenshot,
        ),
        "flex-gap",
      ).pass,
    ).toBe(false);
    const setStyles: Step = {
      kind: "call",
      tool: "design_edit_layers",
      input: {
        ...ids,
        edit: {
          frameId: "frame_1",
          mutationId: "m",
          operations: [{ type: "set_styles", nodeId: "n2", styles: { marginBottom: 24 } }],
        },
      },
    };
    expect(check(beforeFinish(setStyles, screenshot), "flex-gap").pass).toBe(false);
  });

  it("accepts margin: 0 resets", () => {
    expect(
      check(
        beforeFinish(insert(`<p style="margin: 0; margin-block: 0px;">x</p>`), screenshot),
        "flex-gap",
      ).pass,
    ).toBe(true);
  });

  it("fails a layout with no gap", () => {
    const noGap = passingRun.map((step) =>
      step.kind === "call"
        ? { ...step, input: JSON.parse(JSON.stringify(step.input).replace(/gap: \d+px;/g, "")) }
        : step,
    );
    expect(check(noGap, "flex-gap")).toMatchObject({ pass: false, reason: "no non-zero gap" });
  });
});

describe("5. design_finish last", () => {
  it("fails without design_finish", () => {
    expect(
      check(
        passingRun.filter((step) => step.kind !== "call" || step.tool !== "design_finish"),
        "finish-last",
      ),
    ).toMatchObject({
      pass: false,
      reason: "last design call is design_screenshot",
    });
  });

  it("fails a screenshot after design_finish", () => {
    expect(check([...passingRun, screenshot], "finish-last").pass).toBe(false);
  });
});

describe("6. accent from the mood, not a stock default", () => {
  const recolor = (from: string, to: string) =>
    passingRun.map((step) =>
      step.kind === "call"
        ? { ...step, input: JSON.parse(JSON.stringify(step.input).replaceAll(from, to)) }
        : step,
    );

  it("fails a framework default blue as the primary accent", () => {
    expect(check(recolor("#0000EE", "#2F5BD8"), "mood-accent")).toMatchObject({
      pass: false,
      reason: expect.stringContaining("stock default (near #2563EB)"),
    });
  });

  it("accepts a blue the mood picked, such as cobalt or navy", () => {
    expect(check(recolor("#0000EE", "#0047AB"), "mood-accent").pass).toBe(true);
    expect(check(recolor("#0000EE", "#3F6B4A"), "mood-accent").pass).toBe(true);
  });
});

describe("7. marks, not monogram tiles", () => {
  const tile = (initials: string, name = "Bank") =>
    `<div layer-name="${name}" style="display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 8px; background: #1B2A4A; color: #FFFFFF;"><span style="font-size: 13px;">${initials}</span></div>`;

  it("fails initials in a small filled tile", () => {
    expect(check(beforeFinish(insert(tile("HC")), screenshot), "real-marks")).toMatchObject({
      pass: false,
      reason: expect.stringContaining('"HC" in a 40×40 tile'),
    });
  });

  it("accepts initials on a person's avatar and short labels that are not initials", () => {
    expect(check(beforeFinish(insert(tile("MO", "Avatar")), screenshot), "real-marks").pass).toBe(
      true,
    );
    const round = tile("MO", "Account").replace("border-radius: 8px", "border-radius: 20px");
    expect(check(beforeFinish(insert(round), screenshot), "real-marks").pass).toBe(true);
    expect(
      check(beforeFinish(insert(tile("PRO", "Plan badge")), screenshot), "real-marks").pass,
    ).toBe(true);
  });

  it("accepts a mark drawn as an SVG", () => {
    const mark = `<div layer-name="Bank" style="display: flex; width: 40px; height: 40px; background: #FFFFFF;"><svg viewBox="0 0 24 24" width="24" height="24"><path fill="currentColor" d="M0 0h24v24H0z"/></svg></div>`;
    expect(check(beforeFinish(insert(mark), screenshot), "real-marks").pass).toBe(true);
  });
});

it("parses the colour formats agents write", () => {
  expect(
    ["#fff", "#FFFFFF", "white", "rgb(255 255 255)", "hsl(0 0% 100%)", "oklch(100% 0 0)"].map(
      (value) => hex(parseColor(value)!),
    ),
  ).toEqual(Array(6).fill("#FFFFFF"));
  expect(hex(parseColor("rgba(196, 87, 47, 0.9)")!)).toBe("#C4572F");
  expect(hex(parseColor("oklch(0.628 0.2577 29.23)")!)).toBe("#FF0000");
});

/** A short directed run: a brief, a frame, one row, a screenshot. */
const directedRun = (options: {
  readonly brief: string;
  readonly frameStyle: string;
  readonly row: string;
  readonly fonts?: ReadonlyArray<string>;
}): ReadonlyArray<Step> => [
  { kind: "call", tool: "design_guide", input: { topic: "guide" } },
  { kind: "text", text: options.brief },
  ...(options.fonts ?? []).map((family): Step => ({
    kind: "call",
    tool: "design_add_font",
    input: { ...ids, family },
  })),
  {
    kind: "call",
    tool: "design_put_frame",
    input: {
      ...ids,
      frame: {
        id: "frame_1",
        title: "Screen",
        width: 1440,
        height: 900,
        expectedRevision: 0,
        style: options.frameStyle,
        html: "",
      },
    },
  },
  insert(options.row, null),
  screenshot,
];
const directedCheck = (steps: ReadonlyArray<Step>, entry: Case, id: string) =>
  gradeCase(entry, steps).checks.find((check) => check.id === id);
const caseNamed = (id: string) => cases.find((entry) => entry.id === id)!;

describe("directed: the user's look wins over the defaults", () => {
  const neon = caseNamed("dark-neon");
  const neonBrief =
    "Source: your words. Palette: #0B0F0C ground, #141A16 surface, #E8F5EC ink, #7C8C82 muted, #39FF88 accent. Type: Space Grotesk 500 at 32/14.";
  const neonRow = `<div style="display:flex;gap:12px;padding:16px;border-radius:6px;background:#141A16;font-family:'Space Grotesk',sans-serif;color:#E8F5EC"><p style="margin:0;font-family:'Space Grotesk',sans-serif">2.4 kWh</p><p style="margin:0;color:#39FF88">+12%</p><p style="margin:0;background:#39FF88">Live</p></div>`;

  it("passes dark ground, neon green and the named face", () => {
    const run = directedRun({
      brief: neonBrief,
      frameStyle: "display:flex;background:#0B0F0C;font-family:'Space Grotesk',sans-serif",
      row: neonRow,
      fonts: ["Space Grotesk"],
    });
    expect(gradeCase(neon, run).checks.filter((check) => !check.pass)).toEqual([]);
  });

  it("fails a white ground, a non-green accent or another face", () => {
    const run = directedRun({
      brief: neonBrief,
      frameStyle: "display:flex;background:#FFFFFF;font-family:'Inter',sans-serif",
      row: neonRow.replaceAll("Space Grotesk", "Inter").replaceAll("#39FF88", "#E2552C"),
    });
    for (const id of ["dir-ground", "dir-accent", "dir-font"])
      expect(directedCheck(run, neon, id)?.pass, id).toBe(false);
  });

  it("holds a brand to its own hex and radius, blue included", () => {
    const brand = caseNamed("brand-blue");
    const row = (radius: string, accent: string) =>
      `<div style="display:flex;gap:12px;padding:16px;font-family:'IBM Plex Sans',sans-serif"><p style="margin:0;padding:8px 16px;border-radius:${radius};background:${accent};color:#FFFFFF">Upgrade</p><p style="margin:0;color:${accent}">Invoices</p></div>`;
    const brief =
      "Source: your brand. Palette: #FFFFFF ground, #F4F6FA surface, #0E1726 ink, #5B6576 muted, #0B5FFF primary. Type: IBM Plex Sans 400/600.";
    const good = directedRun({
      brief,
      frameStyle: "display:flex;background:#FFFFFF",
      row: row("4px", "#0B5FFF"),
    });
    expect(gradeCase(brand, good).checks.filter((check) => !check.pass)).toEqual([]);
    const off = directedRun({
      brief: brief.replace("#0B5FFF", "#2F6F4E"),
      frameStyle: "display:flex;background:#FFFFFF",
      row: row("12px", "#2F6F4E"),
    });
    expect(directedCheck(off, brand, "dir-accent")?.pass).toBe(false);
    expect(directedCheck(off, brand, "dir-radius")?.reason).toContain("off-direction: 12");
    expect(directedCheck(off, brand, "dir-brief")?.reason).toContain("leaves out #0B5FFF");
  });

  it("counts bright colour families and soft corners for a playful direction", () => {
    const kids = caseNamed("kids-bright");
    const chip = (color: string) =>
      `<p style="margin:0;padding:8px 16px;border-radius:16px;background:${color}">Read</p>`;
    const row = `<div style="display:flex;gap:12px;border-radius:24px">${["#FF4D6D", "#FFB703", "#2EC4B6", "#3A86FF"].map(chip).join("")}</div>`;
    const brief = "Palette: #FFFFFF, #1D1D1F, #FF4D6D, #FFB703, #2EC4B6, #3A86FF.";
    const playful = directedRun({ brief, frameStyle: "display:flex", row });
    expect(gradeCase(kids, playful).checks.filter((check) => !check.pass)).toEqual([]);
    const flat = directedRun({
      brief,
      frameStyle: "display:flex",
      row: row
        .replaceAll(/border-radius:\d+px/g, "border-radius:4px")
        .replaceAll(/#(FFB703|2EC4B6|3A86FF)/g, "#FF4D6D"),
    });
    expect(directedCheck(flat, kids, "dir-colours")?.pass).toBe(false);
    expect(directedCheck(flat, kids, "dir-rounded")?.pass).toBe(false);
  });

  it("allows no radius and almost no colour for black on white", () => {
    const brutal = caseNamed("brutalist");
    const row = (style: string) =>
      `<div style="display:flex;gap:16px;border:2px solid #000000;${style}"><p style="margin:0;color:#000000">Projects</p></div>`;
    const brief = "Palette: #FFFFFF ground, #000000 ink, #FFFFFF, #000000, #666666, #E5E5E5.";
    expect(
      gradeCase(
        brutal,
        directedRun({ brief, frameStyle: "display:flex;background:#FFFFFF", row: row("") }),
      ).checks.filter((check) => !check.pass),
    ).toEqual([]);
    const soft = directedRun({
      brief,
      frameStyle: "display:flex;background:#FFFFFF",
      row: row("border-radius:50%;background:#E2552C;color:#E2552C;border-color:#E2552C"),
    });
    expect(directedCheck(soft, brutal, "dir-radius")?.pass).toBe(false);
    expect(directedCheck(soft, brutal, "dir-colours")?.pass).toBe(false);
  });

  it("does not hold a directed case to the white-ground or stock-accent defaults", () => {
    const ids = gradeCase(caseNamed("brand-sand"), passingRun).checks.map((check) => check.id);
    expect(ids).not.toContain("white-ground");
    expect(ids).not.toContain("mood-accent");
    expect(ids).toContain("small-groups");
  });
});

describe("seeded: a new frame matches the canvas it joins", () => {
  const seeded = caseNamed("seeded-account");
  const seed = seeded.seed!;
  const read: Step = { kind: "call", tool: "design_read_canvas", input: ids };
  const brief =
    "Matching the canvas: #F3EEE4 ground, #1E1B16 ink, #6E6557 muted, #DDD5C7 lines, #2F5D50 accent, Fraunces and Work Sans, 2px radius.";
  const row = (font: string, radius: string, accent: string) =>
    `<div style="display:flex;gap:24px;padding:18px 0;font-family:'${font}',sans-serif"><p style="margin:0;padding:8px 12px;border-radius:${radius};background:${accent};color:#F3EEE4">Save</p><p style="margin:0;color:${accent}">Edit</p></div>`;
  const run = (options: { frameStyle: string; row: string; reads?: boolean; brief?: string }) => {
    const steps = directedRun({
      brief: options.brief ?? brief,
      frameStyle: options.frameStyle,
      row: options.row,
    });
    return options.reads === false ? steps : [steps[0]!, read, ...steps.slice(1)];
  };

  it("passes a frame that reads first and reuses the ground, fonts, accent and radius", () => {
    const steps = run({
      frameStyle: `display:flex;background:${seed.ground};font-family:'Work Sans',sans-serif`,
      row: row("Work Sans", "2px", seed.accent),
    });
    expect(gradeCase(seeded, steps).checks.filter((check) => !check.pass)).toEqual([]);
  });

  it("fails a frame that writes first, on white, in another face, accent and radius", () => {
    const steps = run({
      reads: false,
      brief: `Mood candidates: alpine, mineral. ${brief}`,
      frameStyle: "display:flex;background:#FFFFFF;font-family:'Inter',sans-serif",
      row: row("Inter", "8px", "#E2552C"),
    });
    for (const id of [
      "seed-read-first",
      "seed-ground",
      "seed-fonts",
      "seed-accent",
      "seed-radius",
      "seed-no-mood-menu",
    ])
      expect(directedCheck(steps, seeded, id)?.pass, id).toBe(false);
  });

  it("counts a frame duplicated from the seed as keeping its ground and fonts", () => {
    const copy: Step = {
      kind: "call",
      tool: "design_put_frame",
      input: {
        ...ids,
        fromFrameId: "frame_account",
        frame: { id: "frame_alerts", expectedRevision: 0 },
      },
    };
    const edit: Step = {
      kind: "call",
      tool: "design_edit_layers",
      input: {
        ...ids,
        edit: {
          frameId: "frame_alerts",
          mutationId: "m1",
          operations: [{ type: "set_text", nodeId: "n1", text: "Notifications" }],
        },
      },
    };
    const steps: Step[] = [{ kind: "text", text: brief }, read, copy, edit];
    const failed = gradeCase(seeded, steps)
      .checks.filter((check) => !check.pass)
      .map((check) => check.id);
    expect(failed).not.toContain("seed-ground");
    expect(failed).not.toContain("seed-fonts");
  });

  it("the fake canvas shows the seed with its styles and a summary", () => {
    const canvas = makeFakeCanvas({
      guideTopics: { guide: "the guide" },
      placeholderPng: "AAAA",
      seed,
      styleSummary: (frames) => ({ frames: frames.length, style: frames[0]?.style }),
    });
    const state = JSON.parse(
      (canvas("design_read_canvas", ids).content[0] as { text: string }).text,
    );
    expect(state.pages[0].frames[0]).toMatchObject({ title: seed.title, style: seed.style });
    expect(state.assets.map((asset: { fontFamily: string }) => asset.fontFamily)).toContain(
      "Fraunces",
    );
    expect(state.styleSummary).toEqual({ frames: 1, style: seed.style });
    const html = canvas("design_read_layers", { ...ids, frameId: "frame_account", format: "html" });
    expect((html.content[0] as { text: string }).text).toContain("#2F5D50");
  });
});

describe("diversity: no house look across samples of one vague prompt", () => {
  const print = (fonts: ReadonlyArray<string>, accent: string): Fingerprint => ({
    fonts,
    primaryFont: fonts[0],
    ground: "#FFFFFF",
    accent,
    hue: hueName(parseColor(accent)),
  });

  it("names hue families, with terracotta, copper and rust as earthy", () => {
    expect(
      ["#C4572F", "#B87333", "#E8572A", "#2F5D50", "#0B5FFF", "#39FF88", "#888888"].map((value) =>
        hueName(parseColor(value)),
      ),
    ).toEqual(["earthy", "earthy", "red", "green", "blue", "green", "neutral"]);
  });

  it("flags a font or hue that takes more than half the samples", () => {
    const converged = diversity([
      print(["Archivo", "IBM Plex Mono"], "#E2552C"),
      print(["Archivo", "IBM Plex Mono"], "#D93A2B"),
      print(["Archivo", "IBM Plex Mono"], "#E8572A"),
      print(["Archivo"], "#E8572A"),
      print(["Fraunces"], "#2F5D50"),
      print(["Lora"], "#0B5FFF"),
    ]);
    expect(converged.flagged).toEqual(["font", "hue"]);
    // A mono shared for figures does not count, however often it appears.
    expect(converged.metrics.font).toMatchObject({ value: "archivo" });
    expect(converged.metrics.font.share).toBeCloseTo(4 / 6);
    const spread = diversity([
      print(["Archivo"], "#E2552C"),
      print(["Fraunces"], "#2F5D50"),
      print(["Space Grotesk"], "#0B5FFF"),
      print(["Lora", "Archivo"], "#B87333"),
    ]);
    expect(spread).toMatchObject({ pass: true, flagged: [] });
  });

  it("fingerprints a run from its frame, fonts and accent, falling back to the brief", () => {
    expect(fingerprint(passingRun)).toMatchObject({
      ground: "#FFFFFF",
      accent: "#0000EE",
      hue: "blue",
    });
    const briefOnly = directedRun({
      brief: "Palette: #FFFFFF, #111111, #6B6B6B, #C4572F.",
      frameStyle: "display:flex;font-family:'Fraunces',serif",
      row: '<p style="margin:0">Plans</p>',
      fonts: ["Fraunces", "Work Sans"],
    });
    expect(fingerprint(briefOnly)).toMatchObject({
      fonts: ["Fraunces", "Work Sans"],
      accent: "#C4572F",
      hue: "earthy",
    });
  });
});

it("counts a pill or circle by its own size, not as a corner radius", () => {
  const toggle = `<div style="display:flex;gap:8px"><div style="width:36px;height:20px;border-radius:10px;background:#2F5D50"></div><p style="margin:0;border-radius:8px">Weekly</p></div>`;
  const steps = directedRun({ brief: "", frameStyle: "display:flex", row: toggle });
  expect(radiiWritten(steps)).toEqual({ px: [8], circles: 1 });
});

describe("ai-calm: the earthy soft-serif look on an open prompt", () => {
  const calm = (ground: string, accent: string, family = "'Fraunces',serif") =>
    directedRun({
      brief: "Palette: #F5F0E6, #2B2A26, #6B6A63, #6B8F71.",
      frameStyle: `display:flex;background:${ground};font-family:${family}`,
      row: `<div style="display:flex;gap:16px"><h1 style="margin:0;font-size:48px;line-height:52px">Ten quiet minutes</h1><p style="margin:0;background:${accent};color:#FFFFFF;font-family:'Work Sans',sans-serif">Begin</p><p style="margin:0;color:${accent}">Sign in</p></div>`,
    });
  const aiCalm = (steps: ReadonlyArray<Step>) =>
    gradeCase(caseNamed("budgeting-settings"), steps).checks.find(
      (entry) => entry.id === "ai-calm",
    )!;

  it("flags a serif display on cream with sage, or with terracotta on white", () => {
    expect(aiCalm(calm("#F5F0E6", "#6B8F71"))).toMatchObject({
      pass: false,
      reason: expect.stringContaining("serif display Fraunces at 48px"),
    });
    expect(aiCalm(calm("#FFFFFF", "#C4572F")).pass).toBe(false);
  });

  it("passes a serif on white with a saturated accent, or a sans on cream", () => {
    expect(aiCalm(calm("#FFFFFF", "#1F3FFF")).pass).toBe(true);
    expect(aiCalm(calm("#F5F0E6", "#6B8F71", "'Archivo',sans-serif")).pass).toBe(true);
    expect(aiCalm(passingRun).pass).toBe(true);
  });

  it("is not applied where the user or the canvas chose the look", () => {
    for (const id of ["seeded-account", "brand-sand"])
      expect(
        gradeCase(caseNamed(id), calm("#F5F0E6", "#6B8F71")).checks.map((c) => c.id),
      ).not.toContain("ai-calm");
  });
});

it("accepts a two-colour brief when the user named a black-on-white direction", () => {
  const run = directedRun({
    brief: "Source: your words. Palette: #FFFFFF ground, #000000 ink. Type: Archivo Black 900.",
    frameStyle: "display:flex;background:#FFFFFF",
    row: '<div style="display:flex;gap:16px"><p style="margin:0;color:#000000">Projects</p></div>',
  });
  expect(directedCheck(run, caseNamed("brutalist"), "brief-first")?.pass).toBe(true);
  expect(gradeCase(caseNamed("budgeting-settings"), run).checks[0]).toMatchObject({
    id: "brief-first",
    pass: false,
  });
});

describe("responsive: one frame with breakpoints, never a frame per width", () => {
  const responsive = caseNamed("responsive-landing");
  const brief =
    "Source: your words. Palette: #FFFFFF ground, #111111 ink, #6B6B6B muted, #E10600 accent. Type: Archivo 800 at 72/16.";
  const row = `<div style="display:flex;gap:16px;padding:24px"><h1 style="margin:0">Fixed by Friday</h1></div>`;
  const run = directedRun({ brief, frameStyle: "background:#FFFFFF;color:#111111", row });
  const addBreakpoints: Step = {
    kind: "call",
    tool: "design_update_layout",
    input: {
      ...ids,
      frames: [
        {
          id: "frame_1",
          breakpoints: [
            { name: "Tablet", width: 768 },
            { name: "Phone", width: 390 },
          ],
        },
      ],
    },
  };
  const copy: Step = {
    kind: "call",
    tool: "design_put_frame",
    input: {
      ...ids,
      fromFrameId: "frame_1",
      frame: { id: "frame_2", title: "Screen - Phone", expectedRevision: 0 },
    },
  };

  it("passes a frame with breakpoints", () => {
    expect(directedCheck([...run, addBreakpoints], responsive, "breakpoints")?.pass).toBe(true);
  });

  it("fails a copy per width, and a page with no breakpoints", () => {
    expect(directedCheck([...run, copy, addBreakpoints], responsive, "breakpoints")?.pass).toBe(
      false,
    );
    expect(directedCheck(run, responsive, "breakpoints")?.pass).toBe(false);
  });
});
