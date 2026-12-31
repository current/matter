// oxlint-disable effecttsgo/global-date -- The end is shown in local time, outside an Effect runtime.
import type { GuestShareDays, ThreadGuestShare } from "@t3tools/contracts/guestShare";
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

export const guestLinkHideEarlierLabel = (m: M): string => m(msg("Hide earlier messages"));

export const guestLinkHideEarlierNote = (m: M): string =>
  m(
    msg(
      "Guests see only what comes after you make the link. The agent still knows everything before it and may mention it.",
    ),
  );

/** What the dialog says a guest gets, on a link that hides what came before it. */
export const guestLinkHideEarlierAbout = (m: M): string =>
  m(
    msg(
      "Anyone with the link sees what comes after it was made, including command output and reasoning. Stop sharing anytime.",
    ),
  );

/** Which kind of link is live, beside its access and its end. */
export const guestLinkKindText = (
  share: Pick<ThreadGuestShare, "hidesBefore">,
  m: M,
): string | null => (share.hidesBefore === undefined ? null : m(msg("Earlier messages hidden")));

/** An older Matter drops the choice and would make a link that shows everything. */
export const guestLinkHideEarlierRefusal = (host: string) =>
  msg`${{ host }} needs a newer Matter to hide earlier messages, so no link was made. Update it and try again.`;
