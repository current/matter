// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { CHAT_WORDING } from "./chatTerms.ts";

const MOBILE_ROOT = NodePath.resolve(import.meta.dirname, "../apps/mobile");
const requireFromMobile = NodeModule.createRequire(NodePath.join(MOBILE_ROOT, "package.json"));
const babel = requireFromMobile("@babel/core") as {
  transformSync(code: string, options: object): { code?: string | null } | null;
};
const { precomputeMessages, lowerTaggedTemplates } = requireFromMobile(
  "@generaltranslation/compiler/babel",
);
const requireFromHere = NodeModule.createRequire(import.meta.url);

function compile(source: string, withRebrand: boolean, file = "src/rebrandCheck.tsx"): string {
  const vitest = process.env.VITEST;
  delete process.env.VITEST;
  try {
    const rebrand = requireFromHere("./mobile-rebrand-babel.cjs");
    return babel.transformSync(source, {
      filename: NodePath.join(MOBILE_ROOT, file),
      babelrc: false,
      configFile: false,
      parserOpts: { plugins: ["jsx", "typescript"] },
      generatorOpts: { jsescOption: { minimal: true } },
      plugins: withRebrand
        ? [rebrand, precomputeMessages, lowerTaggedTemplates]
        : [precomputeMessages, lowerTaggedTemplates],
    })!.code!;
  } finally {
    process.env.VITEST = vitest;
  }
}

const header = `import { msg, part, plural, select, T, useGT } from "gt-react-native";\n`;

describe("matter/mobile-rebrand-babel", () => {
  it("rewrites every GT v12 message form before GT hashes it", () => {
    const upstream = `${header}export const a = msg\`Settled \${plural({ count }, { one: part\`\${{ count }} settled thread\`, other: "Settled threads" })}\`;
export const b = msg({ context: "thread action" })\`Archive\`;
export const c = msg({ context: "verb, archives a project" })\`Archive\`;
export const d = msg("Settle thread");
export const e = msg\`State: \${select({ settled }, { settled: "Settled", other: \`Archived\` })}\`;
export function Row({ archivedAt }: { archivedAt: string }) {
  const gt = useGT();
  return [<T>Settled in T3 Code</T>, gt\`Settled \${{ archivedAt }} in T3 Code\`];
}
`;
    const shown = `${header}export const a = msg\`Archived \${plural({ count }, { one: part\`\${{ count }} archived thread\`, other: "Archived threads" })}\`;
export const b = msg({ context: "thread action" })\`Hide\`;
export const c = msg({ context: "verb, archives a project" })\`Archive\`;
export const d = msg("Archive thread");
export const e = msg\`State: \${select({ settled }, { settled: "Archived", other: \`Hidden\` })}\`;
export function Row({ archivedAt }: { archivedAt: string }) {
  const gt = useGT();
  return [<T>Archived in Matter</T>, gt\`Archived \${{ archivedAt }} in Matter\`];
}
`;
    const compiled = compile(upstream, true);
    expect(compiled).toBe(compile(shown, false));
    expect(compiled).toContain('$_tree: ["Archived ", ["archivedAt"], " in Matter"]');
    expect(compiled).toContain("{\n  settled\n}");
    expect(compiled).not.toMatch(/Settl|T3 Code/);
  });

  it("names the settings page of hidden threads Hidden, not the verb", () => {
    const source = `${header}export const a = msg\`Archive\`;\n`;
    expect(compile(source, true, "src/features/settings/SettingsRouteScreen.tsx")).toBe(
      compile(source.replace("Archive", "Hidden"), false),
    );
  });

  it("calls a thread a chat in the sheets a chat's menu opens, as upstream writes them", () => {
    const sources = [
      "src/features/threads/ThreadGuestShareSheet.tsx",
      "src/features/threads/ThreadHandoffSheet.tsx",
      "src/features/threads/ThreadWorkspaceSheet.tsx",
      "src/features/threads/ThreadBackgroundWorkSheet.tsx",
      "src/features/threads/ThreadQueueControl.tsx",
      "src/features/threads/CustomSnoozeSheet.tsx",
      "../../packages/client-runtime/src/matter/guestLinkEnd.ts",
    ].map((file) => {
      const path = NodePath.join(MOBILE_ROOT, file);
      return compile(NodeFS.readFileSync(path, "utf8"), true, file);
    });
    for (const [upstream, { en }] of Object.entries(CHAT_WORDING)) {
      expect(sources.join("\n")).toContain(en);
      const source = `${header}export const a = msg(${JSON.stringify(upstream)});`;
      expect(compile(source, true)).toBe(compile(source, false));
    }
  });

  it("lists the projects a chat can continue in by name, never by path", () => {
    const file = "src/features/threads/useHandoffProject.tsx";
    const source = NodeFS.readFileSync(NodePath.join(MOBILE_ROOT, file), "utf8");
    expect(compile(source, true, file)).toContain(
      "description={__matterProjectFolder(candidate, candidates)}",
    );
  });

  it("calls a scheduled task an automation, a bare task only in the scheduled task screens", () => {
    const upstream = `${header}export const a = msg("Delete task");
export const b = msg\`Scheduled Tasks\`;`;
    const shown = (task: string) => `${header}export const a = msg("Delete ${task}");
export const b = msg\`Automations\`;`;
    const screen = "src/features/matter/app/settings/scheduled/ScheduledTaskScreen.tsx";
    expect(compile(upstream, true, screen)).toBe(compile(shown("automation"), false, screen));
    expect(compile(upstream, true)).toBe(compile(shown("task"), false));
  });

  it("says machine for an environment, in messages and in the server errors people see", () => {
    const code = compile(
      `${header}export const a = msg\`Remove \${{ environment }} from this environment\`;
export const b = msg("Add an environment");`,
      true,
    );
    expect(code).toBe(
      compile(
        `${header}export const a = msg\`Remove \${{ environment }} from this machine\`;
export const b = msg("Add a machine");`,
        false,
      ),
    );
    const errors = NodePath.join(
      MOBILE_ROOT,
      "../../packages/client-runtime/src/errors/translatable.ts",
    );
    const shown = compile(
      NodeFS.readFileSync(errors, "utf8"),
      true,
      "../../packages/client-runtime/src/errors/translatable.ts",
    );
    expect(shown).toContain("? __matterMachineText(error.message) : null");
    expect(shown).toContain("text === undefined ? __matterMachineText(error.message)");
    expect(shown.match(/__matterMachineText\(/g)).toHaveLength(2);
  });

  it("keeps Archive for rooms, projects and ZIP files, unlike a hidden thread", () => {
    const source = `${header}export const a = msg\`Archive Room\`;\nexport const b = msg\`Archived Rooms\`;\n`;
    for (const file of [
      "src/features/matter/app/bots/BotsScreen.tsx",
      "src/features/matter/app/bots/routes.tsx",
      "src/features/matter/app/bots/rooms/ArchivedRoomsSheet.tsx",
      "src/features/matter/app/botmode/BotModeRooms.tsx",
      "src/features/projects/AddProjectScreen.tsx",
      "../../packages/client-runtime/src/zip/zipErrorMessages.ts",
    ])
      expect(compile(source, true, file)).toBe(compile(source, false, file));
    expect(compile(source, true)).toBe(
      compile(source.replace("Archive Room", "Hide Room").replace("Archived", "Hidden"), false),
    );
  });
});
