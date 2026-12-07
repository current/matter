import type { Page } from "playwright-core";

/** Return only the site's hostname. Passwords, codes and redirect parameters stay in Chromium. */
export async function signInSite(page: Page) {
  if (!(await page.evaluate<boolean>('document.visibilityState === "visible"').catch(() => false)))
    return null;
  for (const frame of page.frames()) {
    const url = URL.parse(frame.url());
    if (!url || !["https:", "http:"].includes(url.protocol)) continue;
    const signingIn =
      /(?:^|\/)(?:login|log-in|signin|sign-in|challenge|mfa|2fa|authorize)(?:\/|$)/i.test(
        url.pathname,
      );
    const selector = [
      'input[autocomplete~="current-password"]:visible',
      'input[autocomplete~="one-time-code"]:visible',
      ...(signingIn
        ? [
            'input[type="password"]:visible',
            'input[autocomplete~="username"]:visible',
            'input[type="email"]:visible',
            'input[inputmode="numeric"]:visible',
          ]
        : []),
    ].join(",");
    if (
      await frame
        .locator(selector)
        .count()
        .catch(() => 0)
    )
      return url.hostname;
    const passwordForm = frame.locator("form").filter({
      has: frame.locator('input[type="password"]:not([autocomplete~="new-password"]):visible'),
    });
    if (
      await passwordForm
        .getByRole("button", { name: /^(sign in|log in|login)$/i })
        .filter({ visible: true })
        .count()
        .catch(() => 0)
    )
      return url.hostname;
    if (signingIn) {
      const choice = frame.getByRole("button", { name: /^(sign in|continue|log in) with /i });
      const challenge = frame.getByRole("heading", {
        name: /verify your identity|two.step verification|check your (phone|email)|use your (passkey|security key)/i,
      });
      if (
        await choice
          .or(challenge)
          .filter({ visible: true })
          .count()
          .catch(() => 0)
      )
        return url.hostname;
    }
  }
  return null;
}
