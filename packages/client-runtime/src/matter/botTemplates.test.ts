import { describe, expect, it } from "vite-plus/test";

import { botPreviewLine, botRestingLine } from "./botRestingLine.ts";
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

  it("still knows every preset that bots were made from before the first public release", () => {
    const shipped =
      "2t-1t2j3lu 3d-8u1nmr 3d-1ethcuh 31-j3iqt8 3e-1cg0bin 3p-8bpg0b 3h-1hm6fvt 3i-1et105r 3m-vomox2 3q-ltsl93 3l-1pgb7b6 41-b5mn1z 3w-t0vh4y 3r-zr14gp 3q-pf32u1 43-1d4fxnv 3x-1dpgob3 3w-1m5a8v4 3p-1yszh3l 43-rga8yc 40-15u7spw";
    const lost = shipped.split(" ").filter((key) => botRestingLine(null, key)?.kind !== "preset");
    expect(lost).toEqual([]);
  });
});

describe("botPreviewLine", () => {
  it("ends before a late colon or dash, and leaves no punctuation before the ellipsis", () => {
    expect(
      botPreviewLine("Version 2.4 is ready except for one thing: the notes. Tests pass."),
    ).toBe("Version 2.4 is ready except for one thing…");
    expect(botPreviewLine("I read through all of the notes, then:…")).toBe(
      "I read through all of the notes, then…",
    );
    expect(botPreviewLine("Run this:")).toBe("Run this…");
  });

  it("keeps an early colon, a time, a link and a whole sentence as written", () => {
    for (const text of [
      "Done: the build is green.",
      "The nightly build now starts at 10:30 and links to https://example.com.",
      "Shipped.",
    ])
      expect(botPreviewLine(text)).toBe(text);
  });
});
