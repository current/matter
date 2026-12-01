import { describe, expect, it } from "vite-plus/test";

import { loadDesignIconSets } from "../../apps/server/src/mcp/toolkits/matterDesign/designIcons.ts";
import { makeFakeCanvas } from "./canvas.ts";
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
  // Refused calls count too: this is the third write since the last screenshot.
  expect(edit([insert])).toMatchObject({ isError: true });
  canvas("design_screenshot", { ...ids, frameId: "f" });
  expect(edit([insert]).isError).toBe(false);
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
