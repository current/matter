import {
  MATTER_UPDATE_CHECK_MS,
  type MatterUpdateWait,
  stepMatterUpdateWait,
} from "@t3tools/client-runtime/matter/update-wait";
import { type MatterWhatsNew } from "@t3tools/shared/matterWhatsNew";
import { useEffect, useEffectEvent, useState } from "react";

import { focusedThreadPopout } from "../../threadPopoutStore";
import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";
import { downloadLocalUpdate, installLocalUpdate } from "../sidebar/SidebarUpdatePill";
import { closeFinishedUpdateRun } from "../sidebar/updateEverything.logic";
import {
  clearSavedUpdateEverythingResult,
  saveUpdateEverythingResult,
  setUpdateEverythingRun,
  useUpdateEverythingRun,
  waitForUpdateRestart,
} from "../sidebar/updateEverythingRun";
import { saveMatterUpdateNotes, useMatterUpdateWait } from "./matterUpdate";
import { useMatterUnfinishedChats } from "./matterUpdateChats";

const RESTART_DELAY_MS = 5_000;

/** A preview page takes the focus from this document, and someone is still looking at it. */
const windowInUse = () =>
  document.hasFocus() ||
  document.activeElement?.localName === "webview" ||
  focusedThreadPopout() !== undefined;

/** Mounted while an update waits: restarts into it once nothing runs on this computer. */
export function useMatterUpdateRestart(notes: MatterWhatsNew): void {
  const [, setWaiting] = useMatterUpdateWait();
  const { read } = useMatterUnfinishedChats();
  const run = useUpdateEverythingRun();
  const othersUpdate = run?.machines.some((machine) => machine.result === null) ?? false;
  const [busy, setBusy] = useState(false);
  const isQuiet = () => read()?.length === 0;

  /** True once Matter is on its way out, so nothing looks again. */
  const restart = async (): Promise<boolean> => {
    const bridge = window.desktopBridge;
    if (!bridge) return false;
    const state = await bridge.getUpdateState();
    if (state.status === "downloading") return false;
    const action = resolveDesktopUpdateButtonAction(state);
    const version =
      action === "download"
        ? await downloadLocalUpdate(bridge, { notifyDownloaded: false })
        : action === "install"
          ? getDesktopUpdateDownloadedVersion(state)
          : null;
    if (version === null) setWaiting(false);
    if (version === null || !isQuiet()) return false;
    setUpdateEverythingRun((current) => ({
      machines: current?.machines ?? [],
      localVersion: version,
      phase: "updating",
      restartAt: null,
    }));
    const goes = await waitForUpdateRestart(RESTART_DELAY_MS);
    // The last look before the restart. A chat that began meanwhile puts Matter back to waiting.
    if (goes && isQuiet()) {
      setUpdateEverythingRun((current) => current && { ...current, phase: "installing" });
      saveMatterUpdateNotes(version, notes);
      saveUpdateEverythingResult({
        localVersion: version,
        updatedServers: 0,
        updatedProviders: 0,
        failures: [],
        restarting: [],
      });
      if (await installLocalUpdate(bridge, version)) return true;
      clearSavedUpdateEverythingResult();
      setWaiting(false);
    } else if (!goes) {
      setWaiting(false);
    }
    setUpdateEverythingRun(
      (current) =>
        current &&
        closeFinishedUpdateRun({
          ...current,
          phase: "updating",
          restartAt: null,
          localVersion: null,
        }),
    );
    return false;
  };

  const look = useEffectEvent((previous: MatterUpdateWait | null) => {
    if (busy) return null;
    const { wait, restart: goes } = stepMatterUpdateWait(previous, {
      now: Date.now(),
      unfinished: othersUpdate ? null : (read()?.length ?? null),
      inUse: windowInUse(),
    });
    if (goes) {
      setBusy(true);
      void restart().then(setBusy, () => setBusy(false));
    }
    return goes ? null : wait;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a clock that runs only while an update waits
  useEffect(() => {
    let wait: MatterUpdateWait | null = null;
    const timer = setInterval(() => {
      wait = look(wait);
    }, MATTER_UPDATE_CHECK_MS);
    return () => clearInterval(timer);
  }, []);
}
