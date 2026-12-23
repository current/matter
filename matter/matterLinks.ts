/**
 * Single source of truth for Matter's public links and build-time link rebranding.
 * Kept free of Node-only imports so mobile, Nitro, server, and tests can share it.
 */

export const MATTER_REPOSITORY = "current/matter";
export const MATTER_REPO_URL = `https://github.com/${MATTER_REPOSITORY}`;
export const MATTER_ISSUES_URL = `${MATTER_REPO_URL}/issues`;
export const MATTER_DISCUSSIONS_URL = `${MATTER_REPO_URL}/discussions/categories/ideas`;
export const MATTER_RELEASES_URL = `${MATTER_REPO_URL}/releases`;
export const MATTER_DOCS_BASE_URL = `${MATTER_REPO_URL}/blob/main`;

export const MATTER_PRIVACY_URL = `${MATTER_DOCS_BASE_URL}/docs/user/telemetry.md`;
export const MATTER_SECURITY_URL = `${MATTER_DOCS_BASE_URL}/SECURITY.md`;
export const MATTER_SECURITY_ADVISORY_URL = `${MATTER_REPO_URL}/security/advisories/new`;
export const MATTER_LICENSE_URL = `${MATTER_DOCS_BASE_URL}/LICENSE`;
export const MATTER_INSTALL_GUIDE_URL = `${MATTER_DOCS_BASE_URL}/docs/user/install.md`;
export const MATTER_HOMEBREW_COMMAND = "brew install --cask current/tap/matter";

export const MATTER_LEGAL_DOCUMENT_URLS = [
  MATTER_PRIVACY_URL,
  MATTER_SECURITY_URL,
  MATTER_LICENSE_URL,
] as const;

function webDocumentIdentity(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    return `${url.origin}${pathname}`;
  } catch {
    return null;
  }
}

const MATTER_LEGAL_DOCUMENT_IDENTITIES = new Set(
  MATTER_LEGAL_DOCUMENT_URLS.map(webDocumentIdentity).filter(
    (value): value is string => value !== null,
  ),
);

export function isMatterLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && MATTER_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}

/**
 * Rewrites string literals in upstream `apps/mobile/src/features/settings/lib/legal-document-url.ts`
 * so classic/Android mobile legal views open Matter's own GitHub docs instead of `t3.codes`.
 */
export function rebrandMobileLegalUrlString(text: string): string {
  switch (text) {
    case "https://t3.codes":
      return MATTER_DOCS_BASE_URL;
    case "legal":
    case "privacy-policy":
      return "docs/user/telemetry.md";
    case "security-policy":
      return "SECURITY.md";
    case "terms-of-service":
      return "LICENSE";
    default:
      return text;
  }
}

/**
 * Rewrites upstream `t3.codes` legal/privacy URLs in `apps/mobile-nitro/src/features/settings/AboutScreens.tsx`
 * to Matter's own GitHub docs at bundle time.
 */
export function rebrandNitroLegalSource(code: string, filePath: string): string {
  if (!/\/AboutScreens\.tsx$/.test(filePath)) return code;
  return code
    .replaceAll("https://t3.codes/legal", MATTER_PRIVACY_URL)
    .replaceAll("https://t3.codes/privacy-policy", MATTER_PRIVACY_URL)
    .replaceAll("https://t3.codes/terms-of-service", MATTER_LICENSE_URL)
    .replaceAll("https://t3.codes/security-policy", MATTER_SECURITY_URL);
}
