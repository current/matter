/** What a page with no bots to list says: still reading, out of reach, failed, or really none. */
export type BotsEmpty = "loading" | "away" | "unavailable" | "failed" | "none";

export function botsEmpty(input: {
  readonly bots: number;
  /** The machines hosting bots that can be read now. */
  readonly online: number;
  readonly loaded: boolean;
  readonly failed: boolean;
  readonly reach: { readonly connected: ReadonlyArray<unknown>; readonly connecting: boolean };
  /** Which connected machines host bots isn't known yet. */
  readonly addonsLoading: boolean;
}): BotsEmpty | null {
  if (input.bots > 0) return null;
  if (input.reach.connected.length === 0) return "away";
  if (input.failed) return "failed";
  if (input.online > 0) return input.loaded ? "none" : "loading";
  return input.reach.connecting || input.addonsLoading ? "loading" : "unavailable";
}
