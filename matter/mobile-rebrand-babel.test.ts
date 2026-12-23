// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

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

  it("keeps Archive for bot rooms, which restore, unlike a hidden thread", () => {
    const source = `${header}export const a = msg\`Archive Room\`;\nexport const b = msg\`Archived Rooms\`;\n`;
    for (const file of [
      "src/features/matter/app/bots/BotsScreen.tsx",
      "src/features/matter/app/bots/routes.tsx",
      "src/features/matter/app/bots/rooms/ArchivedRoomsSheet.tsx",
    ])
      expect(compile(source, true, file)).toBe(compile(source, false, file));
    expect(compile(source, true)).toBe(
      compile(source.replace("Archive Room", "Hide Room").replace("Archived", "Hidden"), false),
    );
  });

  it("rewrites upstream mobile legal-document-url.ts to Matter docs", () => {
    const source = `const DEFAULT_MARKETING_SITE_URL = "https://t3.codes";
const PRIVACY_POLICY_URL = marketingSiteDocumentUrl("privacy-policy");
const SECURITY_POLICY_URL = marketingSiteDocumentUrl("security-policy");
const TERMS_OF_SERVICE_URL = marketingSiteDocumentUrl("terms-of-service");
export const LEGAL_URL = marketingSiteDocumentUrl("legal");
`;
    const compiled = compile(source, true, "src/features/settings/lib/legal-document-url.ts");
    expect(compiled).toContain("https://github.com/current/matter/blob/main");
    expect(compiled).toContain("docs/user/telemetry.md");
    expect(compiled).toContain("SECURITY.md");
    expect(compiled).toContain("LICENSE");
    expect(compiled).not.toContain("t3.codes");
  });

  it("rewrites upstream mobile useStartTriage.ts CLI fallback from npx t3 triage to t3 triage", () => {
    const source = `const CLI_COMMAND = "npx t3 triage";\n`;
    const compiled = compile(source, true, "src/features/triage/useStartTriage.ts");
    expect(compiled).toContain('"t3 triage"');
    expect(compiled).not.toContain('"npx t3 triage"');
  });
});
