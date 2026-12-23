import type { DesktopMatterLiveUiState } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useState } from "react";

import { Switch } from "../ui/switch";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

type Listener = (state: DesktopMatterLiveUiState) => void;

let cachedState: DesktopMatterLiveUiState | null = null;
const listeners = new Set<Listener>();

function publishMatterLiveUiState(state: DesktopMatterLiveUiState): void {
  cachedState = state;
  for (const listener of listeners) {
    listener(state);
  }
}

export function useMatterLiveUiState(): {
  readonly state: DesktopMatterLiveUiState | null;
  readonly busy: boolean;
  readonly setEnabled: (enabled: boolean) => void;
} {
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge?.matterLiveUi;
  const [state, setState] = useState<DesktopMatterLiveUiState | null>(cachedState);
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Sync with Electron main process Live UI state on mount.
  useEffect(() => {
    if (!bridge) return;
    let mounted = true;
    const onUpdate: Listener = (next) => {
      if (mounted) setState(next);
    };
    listeners.add(onUpdate);
    void bridge().then(
      (next) => {
        if (mounted) publishMatterLiveUiState(next);
      },
      () => undefined,
    );
    return () => {
      mounted = false;
      listeners.delete(onUpdate);
    };
  }, [bridge]);

  const setEnabled = (enabled: boolean) => {
    if (!bridge || busy) return;
    setBusy(true);
    void bridge(enabled)
      .then(publishMatterLiveUiState, () => undefined)
      .finally(() => setBusy(false));
  };

  return { state: bridge ? state : null, busy, setEnabled };
}

export function MatterLiveUiBadge() {
  const { state } = useMatterLiveUiState();
  if (!state?.active) return null;
  return (
    <span
      className="rounded-sm bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground"
      data-matter-live-ui-badge=""
    >
      <T>Live UI</T>
    </span>
  );
}

export function MatterLiveUiSettingsRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { state, busy, setEnabled } = useMatterLiveUiState();
  if (!state?.supported) return null;

  return (
    <SettingsRow
      {...setting("matter-live-ui")}
      devicePreference
      description={gt`Serve the interface from a local server on this computer after you reload.`}
      control={
        <Switch
          checked={state.enabled}
          disabled={busy}
          onCheckedChange={setEnabled}
          aria-label={gt`Load the interface from a local copy`}
        />
      }
    />
  );
}
