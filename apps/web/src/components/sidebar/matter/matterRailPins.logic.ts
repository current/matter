/** A rail button and the gap under it (matter/sidebar-rail.css). */
const SLOT = 32;
/** A separator, its margins and the gap under it. */
const SEPARATOR = 11;
const MAX_SLOTS = 8;

/** How many buttons the pins' group can hold, its "+N" included, before the rail would scroll. */
export function railPinSlots({
  room,
  pageCount,
  crewSlots,
}: {
  /** The rail's height without its padding and Settings. */
  readonly room: number;
  readonly pageCount: number;
  readonly crewSlots: number;
}): number {
  const above =
    3 * SLOT +
    SEPARATOR +
    pageCount * SLOT +
    (crewSlots > 0 ? SEPARATOR + crewSlots * SLOT : 0) +
    SEPARATOR;
  return Math.max(0, Math.min(MAX_SLOTS, Math.floor((room - above + 2) / SLOT)));
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function initials(title: string): string[] {
  return title
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .map((word) => segmenter.segment(word)[Symbol.iterator]().next().value!.segment.toUpperCase());
}

/**
 * A letter for each pin that shares its project's icon with another: the initial of the first word
 * at which those titles all differ, else of the word that parts the most of them.
 */
export function railPinTags(
  pins: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly projectKey: string | null;
  }>,
): ReadonlyMap<string, string> {
  const tags = new Map<string, string>();
  for (const projectKey of new Set(pins.map((pin) => pin.projectKey))) {
    const group = pins.filter((pin) => pin.projectKey === projectKey);
    if (group.length < 2) continue;
    const letters = group.map((pin) => initials(pin.title));
    let best = 0;
    let bestCount = 0;
    for (let word = 0; word < Math.max(...letters.map((row) => row.length)); word++) {
      const count = new Set(letters.map((row) => row[word] ?? row[0])).size;
      if (count <= bestCount) continue;
      best = word;
      bestCount = count;
    }
    group.forEach((pin, index) => {
      const letter = letters[index]![best] ?? letters[index]![0];
      if (letter !== undefined) tags.set(pin.key, letter);
    });
  }
  return tags;
}
