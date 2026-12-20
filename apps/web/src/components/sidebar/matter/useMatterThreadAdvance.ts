import { scopedThreadKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { registerAdvanceToNextThread } from "../../../advanceToNextThread";
import { useNewThreadHandler } from "../../../hooks/useHandleNewThread";
import { useThreadActions } from "../../../hooks/useThreadActions";
import { registerSettleAndAdvance, registerSnoozeAndAdvance } from "../../../settleAndAdvance";
import { readThreadShell } from "../../../state/entities";
import { shouldNavigateAfterThreadPark } from "../../Sidebar.logic";
import { stackedThreadToast, toastManager } from "../../ui/toast";
import type { MatterThreadItem } from "./matterSidebar.logic";
import type { MatterSidebarModel } from "./useMatterSidebarModel";

export function useMatterThreadAdvance(
  model: MatterSidebarModel,
  order: ReadonlyArray<MatterThreadItem>,
  standInKey: string | null,
) {
  const gt = useGT();
  const messages = useMessages();
  const { settleThread, snoozeThread } = useThreadActions();
  const newThread = useNewThreadHandler();
  const current = useEffectEvent(() => ({ model, order, standInKey, newThread }));
  const park = useEffectEvent(async (ref: ScopedThreadRef, until?: string) => {
    const result = until === undefined ? await settleThread(ref) : await snoozeThread(ref, until);
    if (result._tag !== "Failure") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: until === undefined ? gt`Failed to settle thread` : gt`Failed to snooze thread`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
            gt`An error occurred.`,
        }),
      );
    }
    return false;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- bind composer and thread action registries to the mounted Timeline's visible rows
  useEffect(() => {
    let disposed = false;
    const pending = new Set<string>();
    const plan = (ref: ScopedThreadRef, wrap: boolean) => {
      const key = scopedThreadKey(ref);
      const snapshot = current();
      if (key !== snapshot.model.activeThreadKey) return () => {};
      const rows = snapshot.order;
      const index = rows.findIndex((row) => row.key === key);
      const anchor = index >= 0 ? index : rows.findIndex((row) => row.key === snapshot.standInKey);
      // Sending can reorder the list. Only settling and snoozing wrap around.
      const candidates = [
        ...rows.slice(anchor + 1),
        ...(wrap && anchor > 0 ? rows.slice(0, anchor) : []),
      ].filter((row) => !row.settled && !row.snoozed);
      const source = readThreadShell(ref);
      return () => {
        if (disposed) return;
        const latest = current();
        if (latest.model.activeThreadKey !== key) return;
        const visible = new Map(latest.order.map((row) => [row.key, row]));
        for (const candidate of candidates) {
          const row = visible.get(candidate.key);
          if (row && !row.settled && !row.snoozed) {
            latest.model.actions.openThread(row);
            return;
          }
        }
        if (source) void latest.newThread(scopeProjectRef(ref.environmentId, source.projectId));
        else latest.model.actions.newThread(rows[anchor]?.projectKey ?? null);
      };
    };
    const parkAndAdvance = async (ref: ScopedThreadRef, until?: string) => {
      const threadKey = scopedThreadKey(ref);
      if (pending.has(threadKey)) return;
      pending.add(threadKey);
      const advance = plan(ref, true);
      const parked = await park(ref, until).finally(() => pending.delete(threadKey));
      if (!parked || disposed) return;
      if (
        shouldNavigateAfterThreadPark({
          threadKey,
          currentThreadKey: current().model.activeThreadKey,
          action: until === undefined ? "settle" : "snooze",
          now: new Date().toISOString(),
          thread: readThreadShell(ref),
        })
      ) {
        advance();
      }
    };
    const removeSend = registerAdvanceToNextThread((ref) => plan(ref, false));
    const removeSettle = registerSettleAndAdvance((ref) => void parkAndAdvance(ref));
    const removeSnooze = registerSnoozeAndAdvance(
      (ref, choice) => void parkAndAdvance(ref, choice.snoozedUntil),
    );
    return () => {
      disposed = true;
      removeSend();
      removeSettle();
      removeSnooze();
    };
  }, []);
}
