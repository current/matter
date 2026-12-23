import type { ArtifactRevision } from "./matterArtifactReader.ts";

/** What Matter's page host (infra/share), the relay and a computer that publishes agree on. */

/** Minted by the relay: which account and computer this is. Good for a few minutes. */
export const SHARE_TOKEN_TYP = "t3-share+jwt";
/** Signed by the computer for one request, so a token someone else saw is of no use to them. */
export const SHARE_PROOF_TYP = "t3-share-proof+jwt";
/** Minted by the relay when an account is deleted. */
export const SHARE_ERASE_TYP = "t3-share-erase+jwt";
export const SHARE_PROOF_HEADER = "x-matter-proof";
/** Ends one page without an account: the computer that made it keeps the key. */
export const SHARE_PAGE_KEY_HEADER = "x-matter-page-key";
/** How long a proof is good for, and how long the host remembers it was used. */
export const SHARE_PROOF_SECONDS = 60;

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
const ID_LENGTH = 26;
const ID = `[a-z2-7]{${ID_LENGTH}}`;
const PAGE_ID = new RegExp(`^${ID}$`);
const PAGE_PATH = new RegExp(`^/(?:([a-z0-9][a-z0-9-]{1,62}[a-z0-9])-)?(${ID})$`);

/** 130 random bits, in letters that survive being read aloud or retyped. */
export function makeHostedPageId() {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(ID_LENGTH)),
    (byte) => ID_ALPHABET[byte & 31],
  ).join("");
}

export const isHostedPageId = (value: string) => PAGE_ID.test(value);

export const hostedPagePath = (id: string, name: string | null) =>
  name ? `/${name}-${id}` : `/${id}`;

export function parseHostedPagePath(path: string) {
  const [, name, id] = PAGE_PATH.exec(path) ?? [];
  return id ? { id, name: name ?? null } : null;
}

export interface HostedPageRequest extends ArtifactRevision {
  readonly name: string | null;
  readonly expiresAt: string | null;
  /** Ends the page later without signing in. The host keeps only its hash. */
  readonly key: string;
}

export interface HostedPage {
  readonly id: string;
  readonly name: string | null;
  readonly title: string;
  readonly environmentId: string;
  readonly version: number;
  readonly updatedAt: string;
  readonly expiresAt: string | null;
}

/** Why the page host refused, as it says it in `{ "error": … }`. */
export type HostedPageRefusal =
  | "invalid"
  | "sign_in"
  | "not_yours"
  | "ended"
  | "stale"
  | "full"
  | "too_often"
  | "too_large"
  | "disabled";
