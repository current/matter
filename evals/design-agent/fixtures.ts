import type { Step } from "./grade.ts";

/**
 * A hand-written run that passes all five checks, with the ids the fake canvas hands out.
 * `run.test.ts` breaks it one way per test; `run.ts --dry-run` replays it against the real tool
 * schemas, so a schema change that would reject these shapes shows up there.
 */
const ids = { workId: "work_1", pageId: "page_1" };

const row = (label: string, value: string) =>
  `<div layer-name="${label} row" style="display: flex; align-items: center; gap: 24px; padding: 16px 0; border-bottom: 1px solid #E6E6E6;"><span style="width: 200px; flex-shrink: 0; font-size: 15px; color: #6B6B6B;">${label}</span><span style="font-size: 15px; color: #111111;">${value}</span></div>`;

const toggleRow = (label: string) =>
  `<div layer-name="${label}" style="display: flex; align-items: center; justify-content: space-between; padding: 16px 0;"><span style="font-size: 15px; color: #111111;">${label}</span><div layer-name="Toggle" style="display: flex; justify-content: flex-end; width: 40px; height: 24px; padding: 2px; border-radius: 12px; background: #1A4DFF;"><div style="width: 20px; height: 20px; border-radius: 10px; background: #FFFFFF;"></div></div></div>`;

export const passingRun: ReadonlyArray<Step> = [
  { kind: "call", tool: "design_guide", input: { topic: "guide" } },
  {
    kind: "text",
    text: [
      "- **Mood candidates**: ledger, alpine, overcast, hypertext",
      "- **Mood chosen**: hypertext — a calm, link-blue settings page; my first instinct was ledger.",
      "- **Palette**: ground #FFFFFF, ink #111111, muted #6B6B6B, hairline #E6E6E6, accent #1A4DFF, danger #C62828",
      "- **Type**: Inter 600 at 40/20, 400 at 15/13",
      "- **Direction**: a quiet single column where only the switches carry colour.",
    ].join("\n"),
  },
  {
    kind: "call",
    tool: "design_create_canvas",
    input: { id: "budget-settings", title: "Budgeting settings" },
  },
  {
    kind: "call",
    tool: "design_put_frame",
    input: {
      ...ids,
      frame: {
        id: "frame_1",
        title: "Settings",
        width: 1440,
        height: 900,
        expectedRevision: 0,
        style: "display:flex;flex-direction:column;background:#FFFFFF",
        html: `<div layer-name="Page" style="display: flex; flex-direction: column; gap: 48px; padding: 64px 96px;"><h1 style="margin: 0; font: 600 40px/48px Inter; letter-spacing: -0.02em; color: #111111;">Settings</h1></div>`,
      },
    },
  },
  {
    kind: "call",
    tool: "design_edit_layers",
    input: {
      ...ids,
      edit: {
        frameId: "frame_1",
        mutationId: "profile",
        operations: [
          {
            type: "insert_html",
            parentId: "n1",
            html: `<section layer-name="Profile" style="display: flex; flex-direction: column;"><div style="display: flex; align-items: baseline; justify-content: space-between;"><h2 style="margin: 0; font: 600 20px/28px Inter; color: #111111;">Profile</h2><span style="font-size: 15px; color: #1A4DFF;">Edit</span></div>${row("Name", "Dana Okafor")}${row("Currency", "USD")}</section>`,
          },
        ],
      },
    },
  },
  { kind: "call", tool: "design_screenshot", input: { ...ids, frameId: "frame_1" } },
  { kind: "text", text: "Spacing, type and alignment read well. Next: notifications." },
  {
    kind: "call",
    tool: "design_edit_layers",
    input: {
      ...ids,
      edit: {
        frameId: "frame_1",
        mutationId: "notifications",
        operations: [
          {
            type: "insert_html",
            parentId: "n1",
            html: `<section layer-name="Notifications" style="display: flex; flex-direction: column;"><h2 style="margin: 0; font: 600 20px/28px Inter; color: #111111;">Notifications</h2>${toggleRow("Weekly summary")}</section>`,
          },
        ],
      },
    },
  },
  {
    kind: "call",
    tool: "design_edit_layers",
    input: {
      ...ids,
      edit: {
        frameId: "frame_1",
        mutationId: "alerts",
        operations: [
          { type: "insert_html", parentId: "n13", html: toggleRow("Over-budget alerts") },
        ],
      },
    },
  },
  { kind: "call", tool: "design_screenshot", input: { ...ids, frameId: "frame_1" } },
  {
    kind: "call",
    tool: "design_edit_layers",
    input: {
      ...ids,
      edit: {
        frameId: "frame_1",
        mutationId: "danger",
        operations: [
          {
            type: "insert_html",
            parentId: "n1",
            html: `<section layer-name="Danger zone" style="display: flex; align-items: center; justify-content: space-between;"><span style="font-size: 15px; color: #111111;">Delete all budgets and history</span><button style="padding: 10px 16px; border: 1px solid #C62828; border-radius: 8px; background: #FFFFFF; color: #C62828; font: 600 14px Inter;">Delete account</button></section>`,
          },
          { type: "set_frame_styles", styles: { height: "fit-content" } },
        ],
      },
    },
  },
  { kind: "call", tool: "design_screenshot", input: { ...ids, frameId: "frame_1" } },
  { kind: "text", text: "Verdict: clear hierarchy, aligned lanes, one accent. Done." },
  { kind: "call", tool: "design_finish", input: { ...ids } },
  { kind: "text", text: "The settings page is on the canvas." },
];
