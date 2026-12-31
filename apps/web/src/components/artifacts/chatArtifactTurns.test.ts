import { RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { MessagesTimelineRow } from "../chat/MessagesTimeline.logic";
import { strayArtifactRows } from "./artifactCardRows";
import {
  chatArtifactCardsByRun,
  extractArtifactExcerpt,
  type ChatArtifactTurnItemRow,
} from "./chatArtifactTurns";

const THREAD_ID = ThreadId.make("thread-1");
const OTHER_THREAD_ID = ThreadId.make("thread-2");
const ART_1_ID = "11111111-1111-4111-8111-111111111111";
const ART_2_ID = "22222222-2222-4222-8222-222222222222";
const ART_TRASHED_ID = "33333333-3333-4333-8333-333333333333";
const NOW = DateTime.makeUnsafe("2026-12-20T00:00:00.000Z");

function makeArtifact(overrides: Partial<MatterChatArtifact> = {}): MatterChatArtifact {
  return {
    id: ART_1_ID,
    threadId: THREAD_ID,
    kind: "html",
    title: "Q4 Architecture Review",
    version: 2,
    createdAt: "2026-12-20T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
    trashedAt: null,
    ...overrides,
  };
}

function makeToolRow({
  position,
  runId,
  toolName,
  output,
  status = "completed",
  visibility = "local",
  threadId = THREAD_ID,
}: {
  position: number;
  runId: string | null;
  toolName: string;
  output: unknown;
  status?: "completed" | "running" | "failed";
  visibility?: "local" | "inherited" | "synthetic";
  threadId?: ThreadId;
}): ChatArtifactTurnItemRow {
  return {
    position,
    visibility,
    sourceThreadId: threadId,
    sourceItemId: TurnItemId.make(`item-${position}`),
    item: {
      id: TurnItemId.make(`item-${position}`),
      threadId,
      runId: runId ? RunId.make(runId) : null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: position,
      status,
      title: null,
      startedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
      type: "dynamic_tool",
      toolName,
      input: {},
      output,
    },
  };
}

describe("chatArtifactCardsByRun", () => {
  it("anchors each artifact write to its turn and deduplicates create + update within the same turn", () => {
    const items = [
      makeArtifact({ id: ART_1_ID, title: "Spec v2", version: 2, kind: "doc" }),
      makeArtifact({ id: ART_2_ID, title: "Dashboard", version: 1, kind: "html" }),
    ];
    const rows: ChatArtifactTurnItemRow[] = [
      makeToolRow({
        position: 1,
        runId: "run-1",
        toolName: "mcp__t3-code__matter_artifact_create",
        output: {
          artifact: {
            id: ART_1_ID,
            threadId: THREAD_ID,
            version: 1,
            title: "Spec v1",
            kind: "doc",
          },
        },
      }),
      makeToolRow({
        position: 2,
        runId: "run-1",
        toolName: "mcp__t3-code__matter_artifact_update",
        output: {
          artifact: {
            id: ART_1_ID,
            threadId: THREAD_ID,
            version: 2,
            title: "Spec v2",
            kind: "doc",
          },
        },
      }),
      makeToolRow({
        position: 3,
        runId: "run-2",
        toolName: "t3-code.matter_artifact_create",
        output: {
          artifact: {
            id: ART_2_ID,
            threadId: THREAD_ID,
            version: 1,
            title: "Dashboard",
            kind: "html",
          },
        },
      }),
    ];

    const byRun = chatArtifactCardsByRun(rows, THREAD_ID, items);
    expect(byRun.get("run-1")).toHaveLength(1);
    expect(byRun.get("run-1")?.[0]).toMatchObject({ id: ART_1_ID, version: 2, title: "Spec v2" });
    expect(byRun.get("run-2")).toHaveLength(1);
    expect(byRun.get("run-2")?.[0]).toMatchObject({
      id: ART_2_ID,
      version: 1,
      title: "Dashboard",
    });
    expect(byRun.get("run-3")).toBeUndefined();
  });

  it("ignores errored writes, other threads, and trashed artifacts absent from the active list", () => {
    const items = [makeArtifact({ id: ART_1_ID, version: 1 })];
    const rows: ChatArtifactTurnItemRow[] = [
      makeToolRow({
        position: 1,
        runId: "run-1",
        toolName: "mcp__t3-code__matter_artifact_create",
        output: {
          isError: true,
          artifact: {
            id: ART_1_ID,
            threadId: THREAD_ID,
            version: 1,
            title: "Bad",
            kind: "html",
          },
        },
      }),
      makeToolRow({
        position: 2,
        runId: "run-1",
        toolName: "mcp__t3-code__matter_artifact_create",
        output: {
          artifact: {
            id: ART_TRASHED_ID,
            threadId: THREAD_ID,
            version: 1,
            title: "Trashed",
            kind: "html",
          },
        },
      }),
      makeToolRow({
        position: 3,
        runId: "run-1",
        threadId: OTHER_THREAD_ID,
        toolName: "mcp__t3-code__matter_artifact_create",
        output: {
          artifact: {
            id: ART_1_ID,
            threadId: OTHER_THREAD_ID,
            version: 1,
            title: "Other thread",
            kind: "html",
          },
        },
      }),
    ];

    const byRun = chatArtifactCardsByRun(rows, THREAD_ID, items);
    expect(byRun.size).toBe(0);
  });
});

it("keeps the host's record of a save when no tool call names it", () => {
  const runId = RunId.make("run-1");
  const items = [
    makeArtifact({ turns: [{ runId, version: 1, title: "First title", excerpt: "Hello" }] }),
  ];
  expect(chatArtifactCardsByRun([], THREAD_ID, items).get(runId)).toMatchObject([
    { id: ART_1_ID, version: 1, title: "First title", excerpt: "Hello" },
  ]);
});

it("puts the cards of a run that ended without a reply on its last row, once it has ended", () => {
  const row = (id: string, runId: string, role: "user" | "assistant") =>
    ({
      kind: "message",
      id,
      message: { runId, role },
      showAssistantMeta: role === "assistant",
    }) as unknown as MessagesTimelineRow;
  const rows = [
    row("ask-1", "run-1", "user"),
    row("reply-1", "run-1", "assistant"),
    row("ask-2", "run-2", "user"),
    { kind: "turn-fold", id: "fold-2", runId: "run-2" } as MessagesTimelineRow,
  ];
  const runs = new Set(["run-1", "run-2"]);
  expect([...strayArtifactRows(rows, runs, null)]).toEqual([["fold-2", "run-2"]]);
  expect([...strayArtifactRows(rows, runs, "run-2")]).toEqual([]);
});

describe("extractArtifactExcerpt", () => {
  it("strips style/script blocks, comments, and duplicate title, and decodes HTML entities", () => {
    const paddingCss = "body { color: #111; }\n".repeat(80);
    const html = `<!doctype html>
<html>
  <head>
    <!-- internal build banner -->
    <title>Q4 Architecture &amp; Plan</title>
    <style>
      /* =========================================
         Global design tokens
         ========================================= */
      ${paddingCss}
    </style>
    <script>console.log("should not leak");</script>
  </head>
  <body>
    <main>
      <h1>Latency &amp; Throughput &mdash; Q4 Summary</h1>
      <p>Cut p95 from 420ms &ndash; 110ms with &quot;zero&quot; regressions &amp; &lt;2%&gt; overhead &#39;verified&#39;&nbsp;in prod.</p>
    </main>
  </body>
</html>`;

    const excerpt = extractArtifactExcerpt(html, "html", "Q4 Architecture & Plan", 180);
    expect(excerpt).not.toContain("/* ==");
    expect(excerpt).not.toContain("Global design tokens");
    expect(excerpt).not.toContain("console.log");
    expect(excerpt).not.toContain("&amp;");
    expect(excerpt).not.toContain("Q4 Architecture & Plan");
    expect(excerpt).toContain("Latency & Throughput — Q4 Summary");
    expect(excerpt).toContain('Cut p95 from 420ms – 110ms with "zero" regressions');
  });

  it("avoids leaking import or banner comment boilerplate for React artifacts", () => {
    const tsx = `/* ========================================
   Interactive Budget Calculator
   ======================================== */
import React, { useState } from "react";
import { Card } from "./ui";

// Helper state
export default function BudgetApp() {
  const [total, setTotal] = useState(0);
  return (
    <section>
      <h1>Budget Planner</h1>
      <p>Compare Q3 &amp; Q4 spending across teams.</p>
    </section>
  );
}`;

    const excerpt = extractArtifactExcerpt(tsx, "react", "Budget Planner", 160);
    expect(excerpt).not.toContain("import React");
    expect(excerpt).not.toContain("/* ==");
    expect(excerpt).toBe("Compare Q3 & Q4 spending across teams.");
  });

  it("returns empty string for React artifacts with no literal JSX copy", () => {
    const tsx = `/* == Canvas only == */
import { useEffect, useRef } from "react";
export default function CanvasView() {
  const ref = useRef<HTMLCanvasElement>(null);
  return <canvas ref={ref} />;
}`;

    expect(extractArtifactExcerpt(tsx, "react", "Canvas", 160)).toBe("");
  });

  it("cleans Markdown headings and entities", () => {
    const md = `# Release Notes

## Highlights &amp; Fixes
Faster startup &mdash; down 40%.`;

    const excerpt = extractArtifactExcerpt(md, "doc", "Release Notes", 160);
    expect(excerpt).toContain("Highlights & Fixes");
    expect(excerpt).toContain("Faster startup — down 40%.");
    expect(excerpt).not.toContain("##");
  });
});
