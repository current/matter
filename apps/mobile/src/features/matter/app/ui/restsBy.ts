/** The longest anything waits for its motion before it is drawn at rest: longer than any row's takes. */
export const REST_MS = 900;

/**
 * On the UI thread, runs `rest` once `REST_MS` have passed there. A motion can lose its start (the
 * commit it waits for never comes, or another takes its place), and what it brings must show anyway.
 */
export function restsBy(rest: () => void) {
  "worklet";
  setTimeout(rest, REST_MS);
}

/** Sends `place` to 0 on `motion`, and stands it there by `REST_MS` whatever became of that. */
export function movesToRest(
  place: { readonly get: () => number; readonly set: (value: number) => void },
  motion: number,
) {
  "worklet";
  if (place.get() === 0) return;
  place.set(motion);
  restsBy(() => place.set(0));
}
