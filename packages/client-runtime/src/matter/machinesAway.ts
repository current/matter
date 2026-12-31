import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { EnvironmentCatalogState } from "../state/connections.ts";

/** A server that restarts, or an app coming back, is connected again within a moment. */
const RECONNECT_GRACE_MS = 2_000;

/**
 * `dropped` is away only once it lasts. A machine still on its first way in is neither: nothing
 * says yet that it won't answer.
 */
function machineReach(
  presentation: Pick<EnvironmentPresentation, "connection" | "entry"> | null,
): "there" | "dropped" | "away" {
  if (presentation === null) return "there";
  if (!presentation.entry.enabled) return "away";
  const { phase, awaitingApproval } = presentation.connection;
  if (phase === "connected" || phase === "connecting" || phase === "available") return "there";
  return phase === "reconnecting" && awaitingApproval !== true ? "dropped" : "away";
}

/** The machines that can't be reached. It keeps its identity while they are the same. */
export function createMachinesAwayAtom(input: {
  readonly catalogValueAtom: Atom.Atom<EnvironmentCatalogState>;
  readonly presentationAtom: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<EnvironmentPresentation | null>;
}): Atom.Atom<ReadonlySet<EnvironmentId>> {
  // A word of its own, so a retry that fails anew doesn't start the grace over.
  const reachAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => machineReach(get(input.presentationAtom(environmentId)))),
  );
  const awayAtom = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): boolean => {
      const reach = get(reachAtom(environmentId));
      if (reach !== "dropped") return reach === "away";
      // oxlint-disable-next-line effecttsgo/global-timers -- an atom read by clients outside an Effect runtime
      const timer = setTimeout(() => get.setSelf(true), RECONNECT_GRACE_MS);
      get.addFinalizer(() => clearTimeout(timer));
      return false;
    }),
  );
  return Atom.make((get): ReadonlySet<EnvironmentId> => {
    const next = new Set(
      [...get(input.catalogValueAtom).entries.keys()].filter((id) => get(awayAtom(id))),
    );
    const previous = Option.getOrNull(get.self<ReadonlySet<EnvironmentId>>());
    return previous !== null &&
      previous.size === next.size &&
      [...next].every((id) => previous.has(id))
      ? previous
      : next;
  }).pipe(Atom.keepAlive, Atom.withLabel("matter:machines-away"));
}
