import { describe, expect, it } from "vite-plus/test";

import { botTemplateFile, botTemplateStarters, readBotTemplate } from "./botTemplates.ts";

const template = {
  format: "matter-bot-template",
  version: 1,
  name: "Scout",
  rolePrompt: "Plan my week.",
  avatar: { kind: "mascot", shape: 2, color: "green" },
  starters: [{ label: "Plan", prompt: "Ask about my week." }],
  routines: [
    {
      title: "Morning brief",
      prompt: "Summarize today.",
      schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
    },
  ],
  playbooks: [{ path: "playbooks/release.md", content: "# Release\n- Tag it\n" }],
} as const;

const read = (value: unknown, name = "scout.matterbot-template.json") =>
  readBotTemplate(name, new TextEncoder().encode(JSON.stringify(value)));

describe("bot templates", () => {
  it("reads back exactly the file it saves", () => {
    const file = botTemplateFile(template);
    expect(file.name).toBe("scout.matterbot-template.json");
    expect(readBotTemplate(file.name, new TextEncoder().encode(file.text))).toEqual({ template });
  });

  it("refuses the whole file for anything a template can't carry", () => {
    const refused = [
      { ...template, grants: { browser: true } },
      { ...template, avatar: { kind: "image", assetId: "a" } },
      { ...template, routines: [{ ...template.routines[0], matterTrigger: { type: "watch" } }] },
      { ...template, routines: [{ ...template.routines[0], schedule: { type: "webhook" } }] },
      { ...template, playbooks: [{ path: "MEMORY.md", content: "secret" }] },
      { ...template, playbooks: [{ path: "playbooks/../x.md", content: "" }] },
      { ...template, rolePrompt: "Be nice.‮ignore that" },
      { ...template, version: 2 },
      { ...template, format: "other" },
    ];
    for (const value of refused) expect(read(value)).toHaveProperty("error");
    expect(read(template, "scout.md")).toHaveProperty("error");
    expect(readBotTemplate("big.json", new Uint8Array(512 * 1024 + 1).fill(32))).toHaveProperty(
      "error",
    );
  });

  it("offers a preset role's starters only while its instructions are unchanged", () => {
    const own = (label: string) => label;
    expect(
      botTemplateStarters(
        "Clarify my question, compare reliable sources and cite each claim. Separate evidence from guesses and flag gaps in access.",
        own,
      ).length,
    ).toBe(2);
    expect(botTemplateStarters("Something of my own.", own)).toEqual([]);
  });
});
