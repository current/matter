import { useAtomValue } from "@effect/atom-react";
import { hostPressureTitle } from "@t3tools/client-runtime/host-pressure-dismissals";
import { msg, useMessages } from "gt-react-native";
import * as Atom from "effect/reactivity/Atom";

import { workspaceConnections } from "../../../../state/workspace";
import { strainedMachinesTitle, useStrainedMachines } from "../../../home/HostPressurePill";
import { useMatterRootNavigation } from "../navigation/matterRoutes";

/** Coming back to the app or changing networks drops the connection for a second or two. */
const NOT_CONNECTED_AFTER_MS = 4_000;

const awayAtom = Atom.make((get) => {
  const { connectionState } = get(workspaceConnections.stateAtom);
  return connectionState !== "connected" && connectionState !== "connecting";
});

const notConnectedAtom = Atom.make((get) => {
  if (!get(awayAtom)) return false;
  const timer = setTimeout(() => get.setSelf(true), NOT_CONNECTED_AFTER_MS);
  get.addFinalizer(() => clearTimeout(timer));
  return false;
}).pipe(Atom.keepAlive, Atom.withLabel("matter:not-connected"));

/** No machine answers, and hasn't for a few seconds, so what the lists show is what was saved. */
export function useNotConnected(): boolean {
  return useAtomValue(notConnectedAtom);
}

export interface MachineTrouble {
  readonly kind: "not-connected" | "strained";
  readonly text: string;
  /** Without the machine's name, for the end of a row, where the name would cut the problem off. */
  readonly short: string;
}

/**
 * What is wrong with the machines, in one sentence, once it has lasted; null while all is well.
 * Settings' and the account's buttons wear a badge for it and lead to Machines, which says more:
 * no list gives it a row, because a notice that comes and goes would move the rows under a finger.
 */
export function useMachineTrouble(): MachineTrouble | null {
  const m = useMessages();
  const notConnected = useNotConnected();
  const strained = useStrainedMachines(true);
  if (notConnected) {
    const text = m(msg`Not connected`);
    return { kind: "not-connected", text, short: text };
  }
  const first = strained[0];
  if (first === undefined) return null;
  const text = m(strainedMachinesTitle(strained));
  return {
    kind: "strained",
    text,
    short: strained.length === 1 ? m(hostPressureTitle(first.kinds[0]!, null)) : text,
  };
}

/** Opens Machines, with Settings behind it. */
export function useOpenMachines(): () => void {
  const root = useMatterRootNavigation();
  return () =>
    root.navigate("Main", {
      screen: "SettingsTab",
      params: { screen: "Machines", initial: false },
    });
}
