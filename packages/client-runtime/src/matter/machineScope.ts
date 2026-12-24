import type { EnvironmentId } from "@t3tools/contracts";

type Machine = { readonly environmentId: EnvironmentId };

/**
 * The machines Settings changes apply to after a tap on one in the picker; `null` is All Machines.
 * As in the web's picker and iOS's own menus, All is a choice of its own: a tap on a machine then
 * picks just that one. Further taps add and remove machines, never the last, since a scope that
 * quietly grew back to All would write to every machine. An offline machine keeps its place.
 */
export function pickSettingsMachine(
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
