import { useAtomValue } from "@effect/atom-react";
import { plainErrorText } from "@t3tools/client-runtime/matter/plain-error";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";

import { environmentCatalog } from "../../../../connection/catalog";
import { useEnvironmentConnection } from "../../../../state/presentation";
import { useSavedRemoteConnection } from "../../../../state/use-remote-environment-registry";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";

/** A server that restarts, or an app coming back, is connected again within a moment. */
const RECONNECT_GRACE_MS = 2_000;

export interface MachineAway {
  readonly name: string;
  /** What is wrong, and what that means for a message sent now. */
  readonly title: string;
  readonly detail: string;
  /** Under a message that waits for the machine. */
  readonly pending: string;
  readonly retry: { readonly label: string; readonly run: () => void } | null;
}

/** Why a chat's machine can't be reached, as the Mac's chat tells it; null while it can. */
export function useMachineAway(environmentId: EnvironmentId | null): MachineAway | null {
  const gt = useGT();
  const m = useMessages();
  const { isReady, connection } = useEnvironmentConnection(environmentId);
  const saved = useSavedRemoteConnection(environmentId);
  const enabled = useAtomValue(environmentCatalog.catalogValueAtom, (catalog) =>
    environmentId === null ? undefined : catalog.entries.get(environmentId)?.enabled,
  );
  const deviceOffline = useAtomValue(environmentCatalog.networkStatusValueAtom) === "offline";
  const retry = useRetryEnvironment();
  const phase = connection?.phase;
  const lost = useHeld(phase === "reconnecting" ? environmentId : null);
  if (!isReady || environmentId === null || phase === undefined || phase === "connected")
    return null;
  const name = saved?.environmentLabel ?? gt`This machine`;
  const back = gt`Sends when ${{ machine: name }} is back`;
  const tryAgain = { label: gt`Try Again`, run: () => void retry(environmentId) };
  if (enabled === false) {
    return {
      name,
      title: gt`${{ machine: name }} is turned off here`,
      detail: gt`Turn it back on to send your messages.`,
      pending: gt`Sends when ${{ machine: name }} is back on`,
      retry: { ...tryAgain, label: gt({ context: "use a machine on this device again" })`Turn On` },
    };
  }
  if (deviceOffline || phase === "offline") {
    return {
      name,
      title: gt`This device is offline`,
      detail: gt`Messages you send go out when it’s back online.`,
      pending: gt`Sends when this device is back online`,
      retry: null,
    };
  }
  if (connection?.awaitingApproval) {
    return {
      name,
      title: gt`${{ machine: name }} is waiting to approve this device`,
      detail: gt`Messages you send go out once it does.`,
      pending: gt`Sends when ${{ machine: name }} approves this device`,
      retry: null,
    };
  }
  if (phase === "error" || phase === "unsupported") {
    return {
      name,
      title: gt`Couldn’t connect to ${{ machine: name }}`,
      detail: plainErrorText(connection?.error, m),
      pending: back,
      retry: tryAgain,
    };
  }
  if (phase !== "reconnecting" || !lost) return null;
  return {
    name,
    title: gt`${{ machine: name }} can’t be reached`,
    detail: gt`It may be asleep or offline. Messages you send go out when it’s back.`,
    pending: back,
    retry: tryAgain,
  };
}

/** Whether `key` has stayed the same non-null value for the grace period. */
function useHeld(key: string | null): boolean {
  const [held, setHeld] = useState<string | null>(null);
  if (key === null && held !== null) setHeld(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: a short drop never shows
  useEffect(() => {
    if (key === null) return;
    const timer = setTimeout(() => setHeld(key), RECONNECT_GRACE_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return key !== null && held === key;
}
