import { describe, expect, it } from "vite-plus/test";

import {
  matterSubagentBatchNames,
  matterSubagentCounts,
  matterSubagentDetail,
} from "./subagentRows.ts";

describe("matterSubagentDetail", () => {
  it("drops tables and emphasis markers from a result", () => {
    expect(
      matterSubagentDetail(
        [
          "18 of 25 surfaces pass the 8.5 bar. **Failing surfaces:**",
          "",
          "| Surface | Score |",
          "|---|---|",
          "| Sidebar | 7.9 |",
        ].join("\n"),
      ),
    ).toBe("18 of 25 surfaces pass the 8.5 bar. Failing surfaces:");
  });

  it("shortens absolute paths to their file name, leaving URLs and words alone", () => {
    expect(
      matterSubagentDetail(
        "Saved to /Users/chris/Library/Aside/report.pdf and ~/notes/a.md; see https://x.com/a/b and/or /tmp",
      ),
    ).toBe("Saved to report.pdf and a.md; see https://x.com/a/b and/or /tmp");
  });

  it("drops headings, quotes and single emphasis but keeps snake_case and globs", () => {
    expect(
      matterSubagentDetail("## Summary\n> The *new* card uses __bold__ and ~~old~~ text"),
    ).toBe("Summary The new card uses bold and old text");
    expect(matterSubagentDetail("Edited my_file_name.ts and src/*.ts")).toBe(
      "Edited my_file_name.ts and src/*.ts",
    );
  });

  it("drops the Running prefix of live progress", () => {
    expect(matterSubagentDetail("Running Wait until the sleep exits")).toBe(
      "Wait until the sleep exits",
    );
  });

  it("drops a step that only restates the title", () => {
    expect(matterSubagentDetail("Running Sleep for 75 seconds", "Sleep 75 seconds")).toBeNull();
    expect(matterSubagentDetail("Sleep for 75 seconds", "Sleep 75s then ok")).toBeNull();
    expect(matterSubagentDetail("There are 29 entries", "Count files")).toBe(
      "There are 29 entries",
    );
  });

  it("returns null for empty or placeholder text", () => {
    expect(matterSubagentDetail("")).toBeNull();
    expect(matterSubagentDetail("| a | b |\n|---|---|")).toBeNull();
    expect(matterSubagentDetail("Child task ended with status completed")).toBeNull();
  });
});

describe("matterSubagentCounts", () => {
  it("folds statuses into working, done, failed, stopped and idle", () => {
    expect(
      matterSubagentCounts(["running", "pending", "completed", "failed", "interrupted", "idle"]),
    ).toEqual({ running: 2, done: 1, failed: 1, stopped: 1, idle: 1 });
  });
});

describe("matterSubagentBatchNames", () => {
  it("joins two titles cleanly with zero overflow", () => {
    expect(
      matterSubagentBatchNames(["Teardown Rakazo repo", "Audit API"], {
        fallbackTitle: "Subagent",
      }),
    ).toEqual({ names: "Teardown Rakazo repo, Audit API", overflow: 0 });
  });

  it("caps visible titles at two and reports remaining overflow", () => {
    expect(
      matterSubagentBatchNames(
        ["Inspect web chat", "Review CSS", "Check dark mode", "Verify i18n"],
        {
          fallbackTitle: "Subagent",
        },
      ),
    ).toEqual({ names: "Inspect web chat, Review CSS", overflow: 2 });
  });

  it("trims long individual titles on word boundaries when showing multiple", () => {
    expect(
      matterSubagentBatchNames(
        ["Refactor the entire authentication middleware layer cleanly", "Audit API"],
        { fallbackTitle: "Subagent" },
      ),
    ).toEqual({ names: "Refactor the entire…, Audit API", overflow: 0 });
  });

  it("skips generic fallback titles and returns null when none are distinct", () => {
    expect(
      matterSubagentBatchNames(["Subagent", "Subagent"], { fallbackTitle: "Subagent" }),
    ).toBeNull();
    expect(
      matterSubagentBatchNames(["Audit API", "Subagent"], { fallbackTitle: "Subagent" }),
    ).toEqual({ names: "Audit API", overflow: 1 });
  });
});
