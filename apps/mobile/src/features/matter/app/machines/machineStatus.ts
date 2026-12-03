import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { ConnectedEnvironmentSummary } from "../../../../state/remote-runtime-types";
import type { MatterStatusTone } from "../ui/MStatusDot";

const PHASE_LABEL: Record<EnvironmentConnectionPhase, string> = {
  available: msg("Available", { $context: "machine connection state" }),
  offline: msg("Offline", { $context: "machine connection state" }),
  connecting: msg("Connecting…", { $context: "machine connection state" }),
  reconnecting: msg("Reconnecting…", { $context: "machine connection state" }),
  connected: msg("Connected", { $context: "machine connection state" }),
  error: msg("Can't connect", { $context: "machine connection state" }),
  unsupported: msg("Needs an update", {
    $context: "machine connection state, the machine runs a version this app can't use",
  }),
};

const OFF = msg("Off", { $context: "machine connection state, switched off on this device" });

/** What a machine row says about its connection, in words and as a status light. */
export function machineStatus(
  machine: Pick<ConnectedEnvironmentSummary, "isEnabled" | "connectionState">,
  resolve: MessageResolver,
): { readonly label: string; readonly tone: MatterStatusTone } {
  if (!machine.isEnabled) return { label: resolve(OFF), tone: "offline" };
  const label = resolve(PHASE_LABEL[machine.connectionState]);
  switch (machine.connectionState) {
    case "connected":
      return { label, tone: "running" };
    case "connecting":
    case "reconnecting":
      return { label, tone: "needs" };
    case "error":
    case "unsupported":
      return { label, tone: "failed" };
    case "available":
    case "offline":
      return { label, tone: "offline" };
  }
}
