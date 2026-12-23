import { HOSTED_PAGE_MAX_BYTES } from "@t3tools/shared/matterHostedPage";
import type { Account } from "./Account.ts";
import type { Desk } from "./Desk.ts";
import type { Page } from "./Page.ts";
import type { Space } from "./Space.ts";

export interface Env {
  readonly ACCOUNTS: DurableObjectNamespace<Account>;
  readonly PAGES: DurableObjectNamespace<Page>;
  readonly DESK: DurableObjectNamespace<Desk>;
  readonly SPACE: DurableObjectNamespace<Space>;
  /** Counted per address. Missing in local runs, where the account limits still hold. */
  readonly VISITS?: RateLimit;
  readonly WRITES?: RateLimit;
  readonly REPORTS?: RateLimit;
  readonly SHARE_ORIGIN: string;
  readonly RELAY_ISSUER: string;
  /** One or more SPKI PEM keys, so the relay's key can change without a gap. */
  readonly RELAY_MINT_PUBLIC_KEYS: string;
  readonly ADMIN_TOKEN?: string;
  readonly ABUSE_EMAIL: string;
  /** What all pages together may take, in bytes. Less than the plan has, so that ending one works. */
  readonly SPACE_BYTES: string;
}

/** Sized for Cloudflare's free plan; docs/operations/matter-share.md has the arithmetic. */
export const LIMITS = {
  pages: 100,
  /** As stored: the page, its source and its download. */
  bytes: 50 * 1024 * 1024,
  /** For an account that first shared something less than `newMilliseconds` ago. */
  newBytes: 20 * 1024 * 1024,
  newMilliseconds: 7 * 24 * 60 * 60 * 1000,
  /** How long the pages of an account that was turned off are kept, in case that was a mistake. */
  disabledMilliseconds: 30 * 24 * 60 * 60 * 1000,
  publishesPerHour: 120,
  publishesPerDay: 600,
  /** What is left of a page that ended. */
  markerBytes: 8 * 1024,
  requestsPerMinute: 120,
  requestBytes: HOSTED_PAGE_MAX_BYTES,
  /** As long as Matter waits for its answer. */
  uploadMilliseconds: 60_000,
  reportBytes: 16 * 1024,
  reportsPerPage: 20,
  reportsPerAccount: 200,
  reports: 2_000,
} as const;
