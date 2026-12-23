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
 * Rewrites upstream `npx t3 triage` fallback commands in mobile clients to `t3 triage`,
 * since `npx t3` downloads upstream T3 Code instead of Matter.
 */
export function rebrandMobileTriageCliString(text: string): string {
  return text === "npx t3 triage" ? "t3 triage" : text;
}

/**
 * Rewrites upstream `t3.codes` legal/privacy URLs and upstream CLI commands in
 * `apps/mobile-nitro/src` at bundle time.
 */
export function rebrandNitroLinksSource(code: string, filePath: string): string {
  if (/\/AboutScreens\.tsx$/.test(filePath)) {
    return code
      .replaceAll("https://t3.codes/legal", MATTER_PRIVACY_URL)
      .replaceAll("https://t3.codes/privacy-policy", MATTER_PRIVACY_URL)
      .replaceAll("https://t3.codes/terms-of-service", MATTER_LICENSE_URL)
      .replaceAll("https://t3.codes/security-policy", MATTER_SECURITY_URL);
  }
  if (/\/useStartTriage\.ts$/.test(filePath)) {
    return code.replaceAll('"npx t3 triage"', '"t3 triage"');
  }
  return code;
}

/**
 * Rewrites upstream T3 Code install/update commands and repository URLs in
 * `apps/server/src` at bundle time so upstream files stay merge-clean and their tests pass.
 */
export function rebrandServerLinks(code: string, filePath: string): string {
  if (/\/cli\/install\.ts$/.test(filePath)) {
    return code
      .replace('"irm https://t3.codes/install.ps1 | iex"', JSON.stringify(MATTER_RELEASES_URL))
      .replace(
        '"curl -fsSL https://t3.codes/install.sh | sh"',
        JSON.stringify(`${MATTER_HOMEBREW_COMMAND} (macOS) or ${MATTER_RELEASES_URL}`),
      );
  }
  if (/\/cloud\/servicePreflight\.ts$/.test(filePath)) {
    return code.replace(
      "`On the server machine, install this exact CLI: \\`curl -fsSL https://t3.codes/install.sh | T3CODE_VERSION=${version} sh\\`.`",
      `\`On the server machine, install Matter \${version} from ${MATTER_RELEASES_URL} (see ${MATTER_INSTALL_GUIDE_URL}).\``,
    );
  }
  if (/\/cli\/update\.ts$/.test(filePath)) {
    return code.replaceAll("pingdotgg/t3code", MATTER_REPOSITORY);
  }
  if (/\/preview\/ServerBrowserStream\.ts$/.test(filePath)) {
    return code.replaceAll('"sudo npx t3 browser setup"', '"sudo t3 browser setup"');
  }
  if (/\/cli\/pair\.ts$/.test(filePath)) {
    return code.replace(
      "`npx t3@${target.descriptor.serverVersion} pair${baseDirArgs}`",
      "`t3 pair${baseDirArgs}`",
    );
  }
  if (/\/serverOwnership\.ts$/.test(filePath)) {
    return code.replace(
      "and use \\`npx t3@latest\\` if \\`t3\\` is not installed or is outdated.",
      `or update Matter from ${MATTER_RELEASES_URL} if \\\`t3\\\` is not installed or is outdated.`,
    );
  }
  if (/\/cli\/uninstall\.ts$/.test(filePath)) {
    return code.replace(
      "(`npm uninstall -g t3`, or delete the checkout)",
      "(uninstall the package or delete the checkout)",
    );
  }
  return code;
}

export { rebrandNitroLinksSource as rebrandNitroLegalSource };
