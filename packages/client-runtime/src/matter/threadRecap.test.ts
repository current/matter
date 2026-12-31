import { describe, expect, it } from "vite-plus/test";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterThreadRecap } from "@t3tools/contracts/matterThreadRecap";

import {
  loadMatterThreadRecap,
  matterRecapMarkdown,
  matterRecapProblem,
  matterRecapProblemIsFinal,
  type MatterRecapView,
} from "./threadRecap.ts";

const labels = { goal: "Goal", done: "Done so far", state: "Where it stands", next: "Next" };

describe("matterRecapMarkdown", () => {
  it("renders every section, skipping empty ones", () => {
    expect(
      matterRecapMarkdown(
        "Dark mode",
        {
          goal: "Ship dark mode.",
          done: ["Toggle", "Tokens"],
          state: "In review.",
          next: "Merge.",
        },
        labels,
      ),
    ).toBe(
      [
        "## Dark mode",
        "",
        "**Goal:** Ship dark mode.",
        "",
        "**Done so far:**",
        "- Toggle",
        "- Tokens",
        "",
        "**Where it stands:** In review.",
        "",
        "**Next:** Merge.",
      ].join("\n"),
    );
    expect(matterRecapMarkdown(null, { goal: "G", done: [], state: "S", next: null }, labels)).toBe(
      "**Goal:** G\n\n**Where it stands:** S",
    );
  });
});

describe("matterRecapProblem", () => {
  it("keeps the server's reason and reads a missing route as unsupported", () => {
    expect(matterRecapProblem({ status: 422, code: "nothing_to_recap" })).toBe("nothing_to_recap");
    expect(matterRecapProblem({ status: 404, code: "not_found" })).toBe("not_found");
    expect(matterRecapProblem({ status: 404, code: "http_404" })).toBe("unsupported");
    expect(matterRecapProblem({ status: 500, code: "http_500" })).toBe("failed");
    expect(matterRecapProblem({})).toBe("offline");
  });
});

describe("matterRecapProblemIsFinal", () => {
  it("offers a retry only for failures", () => {
    expect(matterRecapProblemIsFinal("unsupported")).toBe(true);
    expect(matterRecapProblemIsFinal("nothing_to_recap")).toBe(true);
    expect(matterRecapProblemIsFinal("not_found")).toBe(true);
    expect(matterRecapProblemIsFinal("failed")).toBe(false);
    expect(matterRecapProblemIsFinal("offline")).toBe(false);
    expect(matterRecapProblemIsFinal("no_account")).toBe(false);
  });
});

const recap = (lastItemId: string): MatterThreadRecap => ({
  threadId: ThreadId.make("thread-1"),
  lastItemId,
  generatedAt: "2026-12-01T10:00:00.000Z",
  goal: "Ship it.",
  done: [],
  state: "Close.",
  next: null,
});

async function run(input: {
  readonly read: () => Promise<{ recap: MatterThreadRecap | null; current: boolean }>;
  readonly make?: () => Promise<{ recap: MatterThreadRecap | null; current: boolean }>;
  readonly abortAfterRead?: boolean;
}) {
  const views: MatterRecapView[] = [];
  const controller = new AbortController();
  let made = 0;
  await loadMatterThreadRecap({
    read: async () => {
      const value = await input.read();
      if (input.abortAfterRead) controller.abort();
      return value;
    },
    make: async () => {
      made += 1;
      return (await input.make?.()) ?? { recap: null, current: false };
    },
    toProblem: (error) => matterRecapProblem(error as { status?: number; code?: string }),
    signal: controller.signal,
    onView: (view) => views.push(view),
  });
  return { views, made };
}

describe("loadMatterThreadRecap", () => {
  it("shows a current cached recap without making one", async () => {
    const { views, made } = await run({
      read: async () => ({ recap: recap("a"), current: true }),
    });
    expect(made).toBe(0);
    expect(views).toEqual([{ phase: "ready", recap: recap("a") }]);
  });

  it("keeps a stale recap on screen while it makes a new one", async () => {
    const { views, made } = await run({
      read: async () => ({ recap: recap("a"), current: false }),
      make: async () => ({ recap: recap("b"), current: true }),
    });
    expect(made).toBe(1);
    expect(views).toEqual([
      { phase: "loading", stale: recap("a") },
      { phase: "ready", recap: recap("b") },
    ]);
  });

  it("reports the server's reason with the stale recap it had", async () => {
    const { views } = await run({
      read: async () => ({ recap: recap("a"), current: false }),
      make: async () => {
        throw { status: 503, code: "no_account" };
      },
    });
    expect(views.at(-1)).toEqual({ phase: "error", problem: "no_account", stale: recap("a") });
  });

  it("reads a server without the route as unsupported", async () => {
    const { views, made } = await run({
      read: async () => {
        throw { status: 404, code: null };
      },
    });
    expect(made).toBe(0);
    expect(views).toEqual([{ phase: "error", problem: "unsupported", stale: null }]);
  });

  it("drops the answer once the recap closes", async () => {
    const { views, made } = await run({
      read: async () => ({ recap: null, current: false }),
      abortAfterRead: true,
    });
    expect(made).toBe(0);
    expect(views).toEqual([]);
  });
});
