export type MatterCrewIdleService = "cloud" | "aside";

export type MatterCrewIdleVisibility = Readonly<Record<string, boolean>>;

export interface CrewServicePresence {
  readonly waiting: number;
  readonly running: number;
  readonly unread: number;
  readonly active: boolean;
  readonly hasError?: boolean;
}

export type CrewServiceDisplayMode = "hidden" | "minimized" | "expanded";

/** True whenever a Crew service has active work, user attention, unread completions, an error, or is open. */
export function crewServiceHasActivity(presence: CrewServicePresence): boolean {
  return (
    presence.waiting > 0 ||
    presence.running > 0 ||
    presence.unread > 0 ||
    presence.active ||
    presence.hasError === true
  );
}

/**
 * Resolves how an enabled Crew service (Claude Cloud or Aside) should appear in the sidebar:
 * - Under the `Needs you` filter, only waiting attention reveals; everything else stays out of the way.
 * - Live work, attention, unread completions, errors, or viewing the service always reveal the full row.
 * - Completely idle services default to minimized unless the user restored them on this device.
 */
export function resolveCrewServiceDisplay({
  enabled,
  needsOnly,
  showWhenIdle,
  presence,
}: {
  readonly enabled: boolean;
  readonly needsOnly: boolean;
  readonly showWhenIdle: boolean;
  readonly presence: CrewServicePresence;
}): CrewServiceDisplayMode {
  if (!enabled) return "hidden";
  if (needsOnly) return presence.waiting > 0 ? "expanded" : "hidden";
  if (crewServiceHasActivity(presence)) return "expanded";
  return showWhenIdle ? "expanded" : "minimized";
}

export function isCrewIdleServiceShown(
  visibility: MatterCrewIdleVisibility,
  service: MatterCrewIdleService,
): boolean {
  return visibility[service] === true;
}

export function withCrewIdleServiceVisibility(
  current: MatterCrewIdleVisibility,
  service: MatterCrewIdleService,
  visible: boolean,
): MatterCrewIdleVisibility {
  if ((current[service] === true) === visible) return current;
  return { ...current, [service]: visible };
}
