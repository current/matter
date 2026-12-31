import type { PhoneCall } from "@t3tools/contracts/matterPhone";

/**
 * Development only: `EXPO_PUBLIC_MATTER_PHONE_FIXTURE_URL` names a JSON file shaped like
 * `GET /api/mattr/phone/calls`, read every second. Its calls (ids start `fixture-`) show as the
 * first phone machine's, and their controls act in place. Release builds carry none of this.
 */
const FIXTURE_URL = __DEV__ ? (process.env.EXPO_PUBLIC_MATTER_PHONE_FIXTURE_URL ?? "") : "";
const FIXTURE_PREFIX = "fixture-";
const POLL_MS = 1_000;

export const isFixtureCall = (id: string) => __DEV__ && id.startsWith(FIXTURE_PREFIX);

export function watchPhoneCallFixture(
  signal: AbortSignal,
  store: {
    readonly upsert: (call: PhoneCall) => void;
    readonly remove: (id: string) => void;
  },
) {
  if (FIXTURE_URL === "") return;
  // What the file last said of each call, so a control's effect stays until the file moves on.
  const seen = new Map<string, string>();
  const read = async () => {
    const response = await fetch(FIXTURE_URL, { headers: { "cache-control": "no-cache" } });
    const { calls } = (await response.json()) as { calls: ReadonlyArray<PhoneCall> };
    if (signal.aborted) return;
    const listed = new Set<string>();
    for (const call of calls) {
      if (!isFixtureCall(call.id)) continue;
      listed.add(call.id);
      const json = JSON.stringify(call);
      if (seen.get(call.id) === json) continue;
      seen.set(call.id, json);
      store.upsert(call);
    }
    for (const id of seen.keys()) {
      if (listed.has(id)) continue;
      seen.delete(id);
      store.remove(id);
    }
  };
  const timer = setInterval(() => void read().catch(() => {}), POLL_MS);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
}
