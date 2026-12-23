import {
  MATTER_LICENSE_PAGE_URL,
  MATTER_PRIVACY_PAGE_URL,
  MATTER_SECURITY_PAGE_URL,
} from "@t3tools/shared/matterLinks";

/** The privacy page links to the security policy and the license. */
export const LEGAL_URL = MATTER_PRIVACY_PAGE_URL;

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

const ALLOWED_LEGAL_DOCUMENT_IDENTITIES = new Set(
  [MATTER_PRIVACY_PAGE_URL, MATTER_SECURITY_PAGE_URL, MATTER_LICENSE_PAGE_URL].map(
    webDocumentIdentity,
  ),
);

export function isLegalDocumentUrl(value: string): boolean {
  const identity = webDocumentIdentity(value);
  return identity !== null && ALLOWED_LEGAL_DOCUMENT_IDENTITIES.has(identity);
}
