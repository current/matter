const SETUP_RETURN_KEY = "mattr:agent-setup:return:v1";

/**
 * Setup ends on the home page, which starts a fresh draft. Setup opened from a refused send
 * remembers its chat, so the message typed there is still on screen afterwards. Session storage
 * outlives a sign-in that reloads the page.
 */
export function rememberSetupReturn(href: string) {
  try {
    sessionStorage.setItem(SETUP_RETURN_KEY, href);
  } catch {
    // Storage is blocked; the draft is still saved, only not reopened.
  }
}

export function takeSetupReturn(): string | null {
  try {
    const href = sessionStorage.getItem(SETUP_RETURN_KEY);
    if (href !== null) sessionStorage.removeItem(SETUP_RETURN_KEY);
    return href?.startsWith("/") ? href : null;
  } catch {
    return null;
  }
}
