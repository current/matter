import { describe, expect, it } from "vite-plus/test";
import { learnedLines } from "./matterBotLearned.ts";

describe("learnedLines", () => {
  it("lists added and changed lines of curated memory, pairing a change with the line it replaced", () => {
    const { items, more } = learnedLines(
      "rex",
      {
        "MEMORY.md": "# Memory\n\n- Sam prefers email\n- Deploys run Fridays\n",
        "journal/2026-12-14.md": "- a run\n",
      },
      {
        "MEMORY.md":
          "# Memory\n\n- Sam prefers Slack after 5pm\n- Deploys run Fridays\n\n## Clients\n- Acme renews in March\n",
        "topics/acme.md": "# Acme\n\n- Contact: Dana Ruiz\n",
        "IDENTITY.md": "# Rex\n\nA new role line\n",
        "journal/2026-12-14.md": "- a run\n- another run\n",
      },
    );
    expect(more).toBe(0);
    expect(items.map(({ path, part, line, previous }) => ({ path, part, line, previous }))).toEqual(
      [
        {
          path: "MEMORY.md",
          part: 2,
          line: "- Sam prefers Slack after 5pm",
          previous: "- Sam prefers email",
        },
        { path: "MEMORY.md", part: 6, line: "- Acme renews in March", previous: undefined },
        { path: "topics/acme.md", part: 2, line: "- Contact: Dana Ruiz", previous: undefined },
      ],
    );
    expect(items[0]).toMatchObject({
      id: "l1",
      state: "open",
      link: "/bots/matter/rex?tab=memory&file=MEMORY.md&line=3",
    });
  });

  it("pairs a changed line with the line it restates, not the one beside it", () => {
    const { items } = learnedLines(
      "rex",
      {
        "MEMORY.md":
          "- Dana leads ops.\n- Priya approves invoices over $5,000.\n- Deploys Tuesdays.\n",
      },
      {
        "MEMORY.md":
          "- Dana leads ops.\n- Marco Bell is Acme's QA lead.\n- Priya approves invoices over $7,500.\n- Deploys Tuesdays.\n",
      },
    );
    expect(items.map(({ line, previous }) => ({ line, previous }))).toEqual([
      { line: "- Marco Bell is Acme's QA lead.", previous: undefined },
      {
        line: "- Priya approves invoices over $7,500.",
        previous: "- Priya approves invoices over $5,000.",
      },
    ]);
  });

  it("lists nothing when only structure or uncurated files changed", () => {
    expect(
      learnedLines(
        "rex",
        { "MEMORY.md": "# Memory\n- one\n" },
        {
          "MEMORY.md": "# Memory\n\n## New section\n---\n- one\n",
          "journal/2026-12-14.md": "- x\n",
        },
      ).items,
    ).toEqual([]);
  });

  it("lists the first 50 lines and counts the rest", () => {
    const lines = Array.from({ length: 60 }, (_, i) => `- fact ${i}`).join("\n");
    const { items, more } = learnedLines("rex", {}, { "topics/facts.md": lines });
    expect(items).toHaveLength(50);
    expect(more).toBe(10);
  });
});
