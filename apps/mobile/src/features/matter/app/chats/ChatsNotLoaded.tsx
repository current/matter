import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import { useOpenMachines } from "../machines/useMachineTrouble";
import { useMachinesReach } from "../tasks/MachinesAway";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";

/**
 * An empty chat list while a connected machine's list failed to sync: says which, never that there
 * are none. The list asks again by itself, so the button leads to the machine.
 */
export function ChatsNotLoaded(props: { readonly failed: ReadonlyArray<EnvironmentId> }) {
  const gt = useGT();
  const reach = useMachinesReach();
  const openMachines = useOpenMachines();
  return (
    <MEmptyState
      symbol="exclamationmark.triangle"
      title={gt`Couldn’t Load Chats`}
      description={reach.missing(new Set(props.failed))}
    >
      <MButton
        title={gt`Open Machines`}
        variant="tinted"
        size="small"
        onPress={() => openMachines()}
      />
    </MEmptyState>
  );
}
