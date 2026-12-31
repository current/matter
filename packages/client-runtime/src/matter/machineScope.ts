import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

type Machine = { readonly environmentId: EnvironmentId };

/**
 * The machines a picker holds after a tap on one: where Settings changes apply, or what Usage adds
 * up. `null` is All Machines, a choice of its own as in the web's Settings and iOS's menus: a tap
 * on a machine then picks just that one. Further taps add and remove machines, never the last, since
 * a scope that quietly grew back to All would write to every one. An offline machine keeps its place.
 */
export function pickMachine(
  selected: ReadonlySet<EnvironmentId> | null,
  available: readonly Machine[],
  picked: EnvironmentId,
  known: readonly Machine[] = available,
): ReadonlySet<EnvironmentId> | null {
  if (!available.some((entry) => entry.environmentId === picked)) return selected;
  if (selected === null) return new Set([picked]);
  const next = new Set(selected);
  if (next.has(picked)) next.delete(picked);
  else next.add(picked);
  if (!available.some((entry) => next.has(entry.environmentId))) return selected;
  return known.every((entry) => next.has(entry.environmentId)) ? null : next;
}
