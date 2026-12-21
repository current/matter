export function normalizeSecureRelayUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (
      url.protocol !== "https:" ||
      url.username.length > 0 ||
      url.password.length > 0 ||
      url.search.length > 0 ||
      url.hash.length > 0 ||
      !/^\/+$/u.test(url.pathname)
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function isSecureRelayUrl(value: string): boolean {
  return normalizeSecureRelayUrl(value) !== null;
}

export function isRelayUrlMismatch(
  linkStateRelayUrl: string | null | undefined,
  configuredRelayUrl: string | null | undefined,
): boolean {
  if (!linkStateRelayUrl || !configuredRelayUrl) return false;
  const linkedOrigin = normalizeSecureRelayUrl(linkStateRelayUrl);
  const configuredOrigin = normalizeSecureRelayUrl(configuredRelayUrl);
  return linkedOrigin !== null && configuredOrigin !== null && linkedOrigin !== configuredOrigin;
}

export function relayUrlHost(relayUrl: string | null | undefined): string | null {
  if (!relayUrl) return null;
  const normalized = normalizeSecureRelayUrl(relayUrl);
  return normalized === null ? null : new URL(normalized).host;
}
