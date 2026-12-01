import { describe, expect, it } from "vite-plus/test";

import { matterRecapMarkdown, matterRecapProblem } from "./matterThreadRecap.logic";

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
