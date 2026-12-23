// oxlint-disable effecttsgo/global-date -- The end is shown in local time, outside an Effect runtime.
import type { GuestShareDays } from "@t3tools/contracts";
import { type M, msg } from "gt-i18n";

/** How long a new guest link can last; null until the owner stops sharing. */
export const GUEST_LINK_LASTS: ReadonlyArray<GuestShareDays | null> = [1, 7, 30, null];

export function guestLinkLastsLabel(days: GuestShareDays | null, m: M): string {
  switch (days) {
    case 1:
      return m(msg("1 day"));
    case 7:
      return m(msg("7 days"));
    case 30:
      return m(msg("30 days"));
    case null:
      return m(msg("Until I stop it"));
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Ends Dec 30", with the time in its last day or when `withTime` asks for it. */
export function guestLinkEndsText(
  expiresAt: string,
  m: M,
  {
    locale,
    withTime = false,
  }: { readonly locale?: string | undefined; readonly withTime?: boolean },
): string {
  const end = new Date(expiresAt);
  const day = end.toLocaleDateString(locale, { month: "short", day: "numeric" });
  const time = end.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const when = withTime || end.getTime() - Date.now() < DAY_MS ? `${day}, ${time}` : day;
  return m(msg`Ends ${{ when }}`);
}

export function guestLinkNote(m: M, full: boolean, ends: boolean): string {
  if (full)
    return ends
      ? m(
          msg(
            "Anyone with this link can collaborate in this thread until it ends or you stop sharing.",
          ),
        )
      : m(msg("Anyone with this link can collaborate in this thread until you stop sharing."));
  return ends
    ? m(msg("Anyone with this link can view this thread until it ends or you stop sharing."))
    : m(msg("Anyone with this link can view this thread until you stop sharing."));
}
