import { moveRow } from "../../../chat/chatRowMotion";

/** What a live row and the reply it becomes both show: it glides across instead of fading. */
const PARTS = [
  [".mbr-meta", ".mbr-meta"],
  [".mbc-typing-face", ".mbr-face"],
] as const;

/** Where a room's live row draws each part, from the top of its cell. */
export function livePartTops(row: Element, cellTop: number): readonly (number | null)[] {
  return PARTS.map(([live]) => {
    const part = row.querySelector(live);
    return part ? part.getBoundingClientRect().top - cellTop : null;
  });
}

/** Starts the reply's parts where the live row had them, and hides them in the row's fading copy. */
export function carryParts(
  reply: Element,
  copy: Element,
  tops: readonly (number | null)[],
  /** From the reply's cell to the live row's, as both are drawn. */
  by: number,
): ReadonlySet<Element> {
  const carried = new Set<Element>();
  const cellTop = reply.parentElement!.getBoundingClientRect().top;
  for (const [index, [live, landed]] of PARTS.entries()) {
    const was = tops[index];
    const part = reply.querySelector<HTMLElement>(landed);
    if (was == null || !part) continue;
    carried.add(part);
    moveRow(part, was + by - (part.getBoundingClientRect().top - cellTop));
    const left = copy.querySelector<HTMLElement>(live);
    if (left) left.style.visibility = "hidden";
  }
  return carried;
}

/** The reply's elements that fade in: all but the carried ones. */
export function fadingParts(reply: Element, carried: ReadonlySet<Element>): Element[] {
  if (carried.size === 0) return [reply];
  return [...reply.querySelectorAll(".mbr-msg > *, .mbr-line > *")].filter(
    (part) => !carried.has(part) && !part.matches(".mbr-line"),
  );
}
