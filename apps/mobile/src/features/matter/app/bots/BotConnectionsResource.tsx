import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "../../../../lib/useStableCallback";
import { isUnsupportedConnections } from "../api/matterBotConnections";
import { isMatterBotsRequestError } from "../api/matterBots";
import { MRow, MSection } from "../ui/MList";
import { describeBotError } from "./botErrors";

// One writer per list. Only the host's answer changes the displayed permissions.
// After an uncertain write, Retry reads the host instead of repeating the change.
export function useConnectionResource<T>(read: () => Promise<T>, enabled = true) {
  const [value, setValue] = useState<T | null>(null);
  const [operation, setOperation] = useState<"read" | "write" | null>(null);
  const [failure, setFailure] = useState<{ error: unknown; writing: boolean } | null>(null);
  const active = useRef(false);
  const pending = useRef(false);
  const run = useStableCallback(async (write?: () => Promise<T>, expected?: T | null) => {
    if (!enabled || !active.current || pending.current || (write && (!value || value !== expected)))
      return;
    pending.current = true;
    setOperation(write ? "write" : "read");
    const request = write ?? read;
    try {
      const next = await request();
      setValue(next);
      setFailure(null);
    } catch (error) {
      setValue(null);
      setFailure({ error, writing: write !== undefined });
    }
    pending.current = false;
    setOperation(null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetch the saved grants once for this host, bot and session
  useEffect(() => {
    active.current = true;
    void run();
    return () => {
      active.current = false;
    };
  }, [run]);
  return {
    value,
    busy: operation !== null,
    refreshing: operation === "read" && value !== null,
    failure,
    save: (write: () => Promise<T>) => run(write, value),
    reload: () => void run(),
  };
}

export function connectionErrorText(error: unknown, gt: ReturnType<typeof useGT>) {
  if (isMatterBotsRequestError(error)) {
    if (error.code === "disabled") return gt`Matter Bots is off on this machine.`;
    if (error.code === "not_found") return gt`The bot or connection is no longer available.`;
    if (error.status === 401) return gt`Reconnect to this machine to check access.`;
    if (error.status === 403)
      return gt`This device doesn’t have permission for that on this machine.`;
    if (error.code === "sign_in") return gt`Check the Gmail connection on this machine.`;
    if (error.code === "unavailable")
      return gt`The machine couldn’t reach the connector. Try again.`;
    if (error.code === "storage")
      return gt`The machine couldn’t save the change. Reload to check access.`;
    if (error.code === "invalid_request")
      return gt`The machine rejected the change. Reload to check the current connection.`;
    if (error.status === 404 || error.status === 405)
      return gt`Update Matter on this machine to manage these connections.`;
  }
  if (isUnsupportedConnections(error))
    return gt`Check that this machine is running the latest version of Matter.`;
  return describeBotError(error, gt);
}

export function BotConnectionsStatus(props: {
  readonly header: string;
  readonly failure: { error: unknown; writing: boolean } | null;
  readonly busy: boolean;
  readonly reload: () => void;
}) {
  const gt = useGT();
  const { failure } = props;
  if (!failure)
    return (
      <MSection header={props.header}>
        <MRow title={gt`Loading…`} accessory="spinner" />
      </MSection>
    );
  return (
    <MSection header={props.header}>
      <MRow
        title={failure.writing ? gt`Couldn’t Confirm the Change` : gt`Couldn’t Load Connections`}
        subtitle={connectionErrorText(failure.error, gt)}
      />
      <MRow
        action
        title={gt`Reload`}
        accessory={props.busy ? "spinner" : "none"}
        disabled={props.busy}
        onPress={props.reload}
      />
    </MSection>
  );
}
