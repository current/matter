import { MatterArtifactSlug } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  isPrivateNetworkHost,
  listensOnLoopback,
  normalizeHostname,
} from "./hostClassification.ts";

const decodeSlug = Schema.decodeUnknownOption(MatterArtifactSlug);
const TOKEN_SHARE_PATH = /^\/api\/mattr\/shared-artifact\?token=[A-Za-z0-9_-]{43}$/;

/**
 * Returns `undefined` for an empty string (no custom slug), the normalized lowercase slug when
 * valid, or `null` when the input violates the slug rules or uses a reserved path.
 */
export function parseArtifactSlug(value: string): string | null | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  return Option.getOrNull(decodeSlug(trimmed));
}

export function artifactShareOrigin(base: string): string | null {
  try {
    const url = new URL(base);
    const host = normalizeHostname(url.hostname);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      listensOnLoopback(host) ||
      host.endsWith(".localhost") ||
      host === "localhost.localdomain" ||
      /^::ffff:(?:127\.|7f[\da-f]{2}:|0:0$)/i.test(host)
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function isPrivateArtifactShareOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol !== "https:" || isPrivateNetworkHost(url.hostname);
  } catch {
    return true;
  }
}

export function artifactShareUrlForSlug(
  origin: string,
  customDomain: string | null,
  slug: string,
): string {
  return customDomain
    ? `${new URL(customDomain).origin}/${slug}`
    : `${new URL(origin).origin}/a/${slug}`;
}

function isValidArtifactSharePath(path: string, slug?: string): boolean {
  return slug ? path === `/a/${slug}` : TOKEN_SHARE_PATH.test(path);
}

/**
 * Resolves the canonical share URL from a server publish/status response, preferring the server's
 * canonical `url` (including custom share domains) when valid and public, and falling back to
 * `customDomain` or the verified host `origin` for older servers.
 */
export interface ThreadShareSummary {
  readonly artifactLinks: number;
  readonly guestLink: boolean;
}

export const EMPTY_THREAD_SHARE_SUMMARY: ThreadShareSummary = {
  artifactLinks: 0,
  guestLink: false,
};

export function threadShareSummaryPath(threadId: string): string {
  return `/api/mattr/threads/${encodeURIComponent(threadId)}/share-summary`;
}

export function parseThreadShareSummary(raw: unknown): ThreadShareSummary {
  if (typeof raw !== "object" || raw === null) return EMPTY_THREAD_SHARE_SUMMARY;
  const candidate = raw as { readonly artifactLinks?: unknown; readonly guestLink?: unknown };
  const artifactLinks =
    typeof candidate.artifactLinks === "number" &&
    Number.isInteger(candidate.artifactLinks) &&
    candidate.artifactLinks > 0
      ? candidate.artifactLinks
      : 0;
  const guestLink = candidate.guestLink === true;
  return { artifactLinks, guestLink };
}

export function resolveCanonicalArtifactShareUrl(input: {
  readonly url?: string | null | undefined;
  readonly path?: string | null | undefined;
  readonly slug?: string | undefined;
  readonly origin: string | null;
  readonly customDomain?: string | null | undefined;
}): string | null {
  const customOrigin = input.customDomain ? artifactShareOrigin(input.customDomain) : null;
  const hostOrigin = input.origin ? artifactShareOrigin(input.origin) : null;
  const slug = input.slug;
  if (input.path !== undefined && input.path !== null) {
    if (!isValidArtifactSharePath(input.path, slug)) return null;
  }
  const serverUrl = input.url?.trim();
  if (serverUrl) {
    try {
      const parsed = new URL(serverUrl);
      const serverOrigin = artifactShareOrigin(parsed.origin);
      if (serverOrigin) {
        const relative = `${parsed.pathname}${parsed.search}`;
        const matchesCustomSlug = Boolean(slug && parsed.pathname === `/${slug}` && !parsed.search);
        const matchesPath = input.path
          ? relative === input.path
          : isValidArtifactSharePath(relative, slug);
        if (matchesCustomSlug || matchesPath) {
          return parsed.href;
        }
      }
    } catch {
      // Fall through to origin fallback.
    }
  }
  if (slug) {
    if (customOrigin) return `${customOrigin}/${slug}`;
    if (hostOrigin) return `${hostOrigin}/a/${slug}`;
    return null;
  }
  if (!input.path || !TOKEN_SHARE_PATH.test(input.path)) return null;
  const fallbackOrigin = customOrigin ?? hostOrigin;
  return fallbackOrigin ? `${fallbackOrigin}${input.path}` : null;
}
