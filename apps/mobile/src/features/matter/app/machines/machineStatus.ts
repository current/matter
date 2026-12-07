import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import { msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import type { ConnectedEnvironmentSummary } from "../../../../state/remote-runtime-types";
import type { MatterStatusTone } from "../ui/MStatusDot";

const PHASE_LABEL: Record<EnvironmentConnectionPhase, string | Msg> = {
  available: msg({ context: "machine connection state" })`Available`,
  offline: msg({ context: "machine connection state" })`Offline`,
  connecting: msg({ context: "machine connection state" })`Connecting…`,
  reconnecting: msg({ context: "machine connection state" })`Reconnecting…`,
  connected: msg({ context: "machine connection state" })`Connected`,
  error: msg({ context: "machine connection state" })`Can't connect`,
  unsupported: msg({
    context: "machine connection state, the machine runs a version this app can't use",
  })`Needs an update`,
};

const OFF = msg({ context: "machine connection state, switched off on this device" })`Off`;

/**
 * What a machine row says about its connection, in words and as a status light: green connected,
 * red failing, grey otherwise. Orange stays for chats that wait on you.
 */
export function machineStatus(
  machine: Pick<ConnectedEnvironmentSummary, "isEnabled" | "connectionState">,
  resolve: MessageResolver,
): { readonly label: string; readonly tone: MatterStatusTone } {
  if (!machine.isEnabled) return { label: resolve(OFF), tone: "offline" };
  const label = resolve(PHASE_LABEL[machine.connectionState]);
  switch (machine.connectionState) {
    case "connected":
      return { label, tone: "running" };
    case "error":
    case "unsupported":
      return { label, tone: "failed" };
    case "connecting":
    case "reconnecting":
    case "available":
    case "offline":
      return { label, tone: "offline" };
  }
}
