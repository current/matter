import type {
  MatterArtifactHosting,
  MatterArtifactLinkHost,
} from "@t3tools/contracts/matterArtifactLinks";
import type { MatterArtifactSharedItem } from "@t3tools/contracts/matterChatArtifacts";
import { type M, msg } from "gt-i18n";

import { guestLinkEndsText } from "./guestLinkEnd.ts";

/**
 * Where a new artifact link will open. A replacement stays where the current link is until the
 * person picks. Without a page host on offer it is always the computer's, and a computer nobody can
 * reach (`ownOrigin` null) never is while there is one.
 */
export function shareLinkHost(
  hosting: MatterArtifactHosting | undefined,
  picked: MatterArtifactLinkHost | null,
  current: { readonly hosted?: boolean | undefined } | null | undefined,
  ownOrigin: string | null,
): MatterArtifactLinkHost {
  if (!hosting) return "computer";
  if (ownOrigin === null) return "matter";
  return picked ?? (current ? (current.hosted ? "matter" : "computer") : hosting.preferred);
}

export const shareHostName = (origin: string) => new URL(origin).host;

/** The address a name will get. Its random end is only known once the page is up. */
export const hostedLinkPreview = (origin: string, name: string) => `${origin}/${name}-…`;

/** Said wherever a person is about to put a page on Matter's servers. */
export const hostedStorageNote = (m: M): string =>
  m(
    msg(
      "Matter stores a copy, with later edits, on its servers until the link ends. It opens even while your machine is off.",
    ),
  );

export const hostedSignInNote = (origin: string, m: M): string =>
  m(msg`Links on ${{ host: shareHostName(origin) }} need a Matter account.`);

/** Why the page host refused, in words; null for any other failure. */
export function hostedFailureText(
  code: string | undefined,
  action: "create" | "refresh" | "end",
  m: M,
): string | null {
  switch (code) {
    case "share_sign_in":
      return m(msg("Sign in to the Matter account that made this link, then try again."));
    case "share_full":
      return m(
        msg(
          "Your account has no room for another shared page. Stop sharing one in Settings → Sharing & access.",
        ),
      );
    case "share_too_often":
      return m(msg("Too many changes to shared pages for now. Try again later."));
    case "share_disabled":
      return m(msg("Matter turned this page off after a report. Write to abuse@matter.pm."));
    case "share_unreachable":
      return action === "end"
        ? m(msg("Matter’s servers didn’t answer, so the link still works. Try again."))
        : action === "create"
          ? m(msg("Matter’s servers didn’t answer, so no link was made. Try again."))
          : m(msg("Matter’s servers didn’t answer, so the page still shows the older version."));
    default:
      return null;
  }
}

/** Where a shared artifact comes from, where its link opens and when it ends, on one line. */
export function sharedItemText(
  { source, host, url, expiresAt }: MatterArtifactSharedItem,
  m: M,
  locale?: string,
): string {
  const from = source
    ? source.name
      ? m(msg`From ${{ name: source.name }}`)
      : null
    : m(msg("From another machine"));
  const opens = url && host !== "computer" ? shareHostName(url) : m(msg("Opens from this machine"));
  const ends = expiresAt ? guestLinkEndsText(expiresAt, m, { locale }) : m(msg("Never expires"));
  return [from, opens, ends].filter(Boolean).join(" · ");
}
