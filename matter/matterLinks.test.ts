// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node scripts, with no Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  isMatterLegalDocumentUrl,
  MATTER_LICENSE_URL,
  MATTER_PRIVACY_URL,
  MATTER_SECURITY_URL,
  rebrandMobileLegalUrlString,
  rebrandNitroLegalSource,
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

  it("rebrands all t3.codes legal URLs in mobile-nitro AboutScreens.tsx", () => {
    const aboutPath = NodePath.join(
      REPO_ROOT,
      "apps/mobile-nitro/src/features/settings/AboutScreens.tsx",
    );
    const source = NodeFS.readFileSync(aboutPath, "utf8");
    const transformed = rebrandNitroLegalSource(source, aboutPath);
    expect(transformed).toContain(MATTER_PRIVACY_URL);
    expect(transformed).toContain(MATTER_SECURITY_URL);
    expect(transformed).toContain(MATTER_LICENSE_URL);
    expect(transformed).not.toContain("t3.codes");
  });
});
