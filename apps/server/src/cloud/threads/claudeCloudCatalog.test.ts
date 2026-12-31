import { expect, it } from "@effect/vitest";
import type { ServerProviderSkill } from "@t3tools/contracts/server";

import { claudeCloudCatalog } from "./claudeCloudCatalog.ts";

const skill = (name: string, path: string, scope: string): ServerProviderSkill => ({
  name,
  path,
  scope,
  enabled: true,
});

it("offers a session only the skills and commands its container has", () => {
  const catalog = claudeCloudCatalog({
    skills: [
      skill("release", "/repo/.claude/skills/release/SKILL.md", "project"),
      skill("design:audit", "/home/me/.claude/plugins/synced/a/skills/audit/SKILL.md", "plugin"),
      skill("mine", "/home/me/.claude/skills/mine/SKILL.md", "user"),
    ],
    slashCommands: [
      { name: "compact", description: "Free up context" },
      { name: "release", description: "Cut a release (project)" },
      { name: "ops:deploy", description: "Deploy (project:ops)" },
      { name: "design:audit", description: "Audit a page" },
      { name: "design:colors", description: "Pick colors" },
      { name: "mine", description: "My own skill" },
      { name: "standup", description: "My own command (user)" },
      { name: "local-plugin:run", description: "Installed on this computer" },
    ],
  });
  expect(catalog.skills.map((entry) => entry.name)).toEqual(["release", "design:audit"]);
  expect(catalog.slashCommands.map((entry) => entry.name)).toEqual([
    "compact",
    "release",
    "ops:deploy",
    "design:audit",
    "design:colors",
  ]);
});
