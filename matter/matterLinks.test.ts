// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  isMatterLegalDocumentUrl,
  MATTER_HOMEBREW_COMMAND,
  MATTER_LICENSE_URL,
  MATTER_PRIVACY_URL,
  MATTER_RELEASES_URL,
  MATTER_REPOSITORY,
  MATTER_SECURITY_URL,
  rebrandMobileLegalUrlString,
  rebrandNitroLinksSource,
  rebrandServerLinks,
} from "./matterLinks";

const REPO_ROOT = NodePath.resolve(import.meta.dirname, "..");

describe("matter/matterLinks (privacy and legal)", () => {
  it("allows only Matter legal document URLs", () => {
    expect(isMatterLegalDocumentUrl(MATTER_PRIVACY_URL)).toBe(true);
    expect(isMatterLegalDocumentUrl(MATTER_SECURITY_URL)).toBe(true);
    expect(isMatterLegalDocumentUrl(MATTER_LICENSE_URL)).toBe(true);
    expect(isMatterLegalDocumentUrl("https://t3.codes/privacy-policy")).toBe(false);
    expect(isMatterLegalDocumentUrl("https://example.com/legal")).toBe(false);
  });

  it("rewrites upstream mobile legal-document-url strings to Matter docs", () => {
    expect(rebrandMobileLegalUrlString("https://t3.codes")).toBe(
      "https://github.com/current/matter/blob/main",
    );
    expect(rebrandMobileLegalUrlString("privacy-policy")).toBe("docs/user/telemetry.md");
    expect(rebrandMobileLegalUrlString("legal")).toBe("docs/user/telemetry.md");
    expect(rebrandMobileLegalUrlString("security-policy")).toBe("SECURITY.md");
    expect(rebrandMobileLegalUrlString("terms-of-service")).toBe("LICENSE");
    expect(rebrandMobileLegalUrlString("https://example.com")).toBe("https://example.com");
  });

  it("rebrands all t3.codes legal URLs and npx triage command in mobile-nitro", () => {
    const aboutPath = NodePath.join(
      REPO_ROOT,
      "apps/mobile-nitro/src/features/settings/AboutScreens.tsx",
    );
    const aboutTransformed = rebrandNitroLinksSource(
      NodeFS.readFileSync(aboutPath, "utf8"),
      aboutPath,
    );
    expect(aboutTransformed).toContain(MATTER_PRIVACY_URL);
    expect(aboutTransformed).toContain(MATTER_SECURITY_URL);
    expect(aboutTransformed).toContain(MATTER_LICENSE_URL);
    expect(aboutTransformed).not.toContain("t3.codes");

    const triagePath = NodePath.join(
      REPO_ROOT,
      "apps/mobile-nitro/src/features/triage/useStartTriage.ts",
    );
    const triageTransformed = rebrandNitroLinksSource(
      NodeFS.readFileSync(triagePath, "utf8"),
      triagePath,
    );
    expect(triageTransformed).toContain('"t3 triage"');
    expect(triageTransformed).not.toContain('"npx t3 triage"');
  });

  it("rebrands server install, update, preflight, pair, ownership, and browser setup links", () => {
    const readAndTransform = (relPath: string) => {
      const fullPath = NodePath.join(REPO_ROOT, relPath);
      return rebrandServerLinks(NodeFS.readFileSync(fullPath, "utf8"), fullPath);
    };

    const installCode = readAndTransform("apps/server/src/cli/install.ts");
    expect(installCode).toContain(MATTER_HOMEBREW_COMMAND);
    expect(installCode).toContain(MATTER_RELEASES_URL);
    expect(installCode).not.toContain("t3.codes/install");

    const preflightCode = readAndTransform("apps/server/src/cloud/servicePreflight.ts");
    expect(preflightCode).toContain(MATTER_RELEASES_URL);
    expect(preflightCode).not.toContain("t3.codes/install.sh");

    const updateCode = readAndTransform("apps/server/src/cli/update.ts");
    expect(updateCode).toContain(MATTER_REPOSITORY);
    expect(updateCode).not.toContain("pingdotgg/t3code");

    const browserCode = readAndTransform("apps/server/src/preview/ServerBrowserStream.ts");
    expect(browserCode).toContain('"sudo t3 browser setup"');
    expect(browserCode).not.toContain('"sudo npx t3 browser setup"');

    const pairCode = readAndTransform("apps/server/src/cli/pair.ts");
    expect(pairCode).not.toContain("npx t3@");

    const ownershipCode = readAndTransform("apps/server/src/serverOwnership.ts");
    expect(ownershipCode).toContain(MATTER_RELEASES_URL);
    expect(ownershipCode).not.toContain("npx t3@latest");
  });
});
