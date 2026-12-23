import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import { getLocale, getMessages, type M, mSource, onLocaleChange } from "gt-react";

// Stores and callbacks word an error synchronously, so the active locale's messages are kept once
// loaded and dropped when the locale changes.
let loaded: { readonly locale: string; readonly resolve: M } | null = null;

const load = async () => {
  const locale = getLocale();
  const resolve = await getMessages();
  if (locale === getLocale()) loaded = { locale, resolve };
};

/** Once, at startup, after the translations are set up. */
export function startMatterErrorText() {
  void load();
  onLocaleChange(() => void load());
}

/** What to tell a person about a failed request, in their language. */
export function matterErrorText(error: unknown, fallback?: string): string {
  return plainErrorText(
    error,
    loaded !== null && loaded.locale === getLocale() ? loaded.resolve : mSource,
    fallback,
  );
}
