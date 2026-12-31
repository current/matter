import { useAtomValue } from "@effect/atom-react";
import { asideSessionIdOfThread } from "@t3tools/client-runtime/matter/aside";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { environmentCatalog } from "../../../../connection/catalog";
import { useThreadShell } from "../../../../state/entities";
import { useEnvironmentShellReadiness } from "../../../../state/shell";
import {
  endLastChatReopening,
  lastChatRestoreStep,
  pendingLastChat,
  setLastChat,
  settleLastChatRestore,
  useLastChat,
} from "./lastChatStore";
import { preopenLastChat } from "./launchChat";
import type { ChatParams } from "./matterRoutes";
import type { ShellChrome } from "./shellChrome";

/** How long after launch a stored chat may still take Home's place. */
const RESTORE_WINDOW_MS = 8_000;

/**
 * Reopens, on launch, the chat that was showing in Home's place, then keeps recording it. Under
 * the phone's Tab Bar a chat never takes Home's place, so nothing is kept there.
 */
export function useRestoreLastChat(
  chrome: Pick<ShellChrome, "chat" | "openChat" | "section">,
): void {
  const stored = useLastChat();
  const settled = stored.settled;
  const [expired, setExpired] = useState(false);
  // The reopened chat reaches Home a render after the restore settles; until then Home's empty
  // page is not a choice to record.
  const reopening = useRef(false);
  const pending = settled ? null : stored.value;
  const enabled = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalog) =>
      pending !== null &&
      catalog.entries.get(pending.environmentId as EnvironmentId)?.enabled === true,
  );
  const environmentId = enabled ? (pending?.environmentId ?? null) : null;
  const threadId = pending?.threadId ?? null;
  const ref = useMemo(
    () =>
      environmentId === null || threadId === null || asideSessionIdOfThread(threadId) !== null
        ? null
        : { environmentId: EnvironmentId.make(environmentId), threadId: ThreadId.make(threadId) },
    [environmentId, threadId],
  );
  const thread = useThreadShell(ref);
  const machine = useEnvironmentShellReadiness(ref?.environmentId ?? null);
  const inPage = chrome.openChat !== null;
  const step = settled
    ? null
    : lastChatRestoreStep({
        inPage,
        onHome: chrome.section === "HomeTab",
        open: chrome.chat,
        loaded: stored.loaded,
        stored: enabled ? stored.value : null,
        threadKnown: thread !== null,
        machineLive: machine.status === "live",
        expired,
      });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the launch window on a timer, so a late machine never swaps the page
  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => setExpired(true), RESTORE_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [settled]);

  const act = useEffectEvent((next: "restore" | "give-up") => {
    const chat = stored.value;
    let opened: ChatParams | null = null;
    if (next === "restore" && chat && chrome.openChat && pendingLastChat() === chat) {
      reopening.current = true;
      preopenLastChat(chat);
      chrome.openChat(chat);
      opened = chat;
    }
    settleLastChatRestore(opened);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the chat is a navigation, once the shell's thread arrives from the cache or the machine
  useEffect(() => {
    if (step === "restore" || step === "give-up") act(step);
  }, [step]);

  const showing = inPage ? chrome.chat : null;
  const record = useEffectEvent((chat: ChatParams | null) => {
    if (reopening.current && chat === null) return;
    reopening.current = false;
    endLastChatReopening();
    setLastChat(chat);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the chat in Home's place to this device's file; only after the launch's restore settled, so it never clears what it is about to reopen
  useEffect(() => {
    if (settled) record(showing);
  }, [settled, showing]);
}
