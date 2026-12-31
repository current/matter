import { useAtomValue } from "@effect/atom-react";
import {
  voiceModeKeys,
  voiceModeWorks,
  type VoiceModeKeys,
} from "@t3tools/client-runtime/matter/voice-runtime";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "../../../../state/atom-registry";
import { matterInterfaceShowing, useMatterInterface } from "../matterInterfaceStore";

type KeysByMachine = ReadonlyMap<string, VoiceModeKeys>;

const keysByMachineAtom = Atom.make<KeysByMachine>(new Map()).pipe(Atom.keepAlive);

export function publishVoiceModeKeys(
  machines: ReadonlyArray<{
    readonly environmentId: string;
    readonly value: Parameters<typeof voiceModeKeys>[0];
  }>,
): void {
  appAtomRegistry.set(
    keysByMachineAtom,
    new Map(machines.map((machine) => [machine.environmentId, voiceModeKeys(machine.value)])),
  );
}

/** The new interface runs the native runtime, which needs every key; the classic one doesn't. */
function works(keys: VoiceModeKeys | undefined, nativeRuntime: boolean): boolean {
  return voiceModeWorks({ keys: keys ?? null, nativeRuntime });
}

export function voiceModeReadyOn(environmentId: string): boolean {
  return works(appAtomRegistry.get(keysByMachineAtom).get(environmentId), matterInterfaceShowing());
}

/** Whether Voice Mode works in a chat on this machine. */
export function useVoiceModeReadyForMachine(environmentId: string | null): boolean {
  useMatterInterface();
  const nativeRuntime = matterInterfaceShowing();
  return useAtomValue(
    keysByMachineAtom,
    (machines) => environmentId !== null && works(machines.get(environmentId), nativeRuntime),
  );
}

/** Whether Voice Mode works with no chat open, where it picks a machine that is set up. */
export function useAnyVoiceModeReady(): boolean {
  useMatterInterface();
  const nativeRuntime = matterInterfaceShowing();
  return useAtomValue(keysByMachineAtom, (machines) =>
    [...machines.values()].some((keys) => works(keys, nativeRuntime)),
  );
}
