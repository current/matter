import { useEffect, useState, useSyncExternalStore } from "react";

import { useVoiceAssistantSelector } from "./voiceAssistantStore";

interface VoiceModeHost {
  readonly id: symbol;
  readonly threadKey: string | null;
}

let hosts: ReadonlyArray<VoiceModeHost> = [];
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getHosts = () => hosts;

function setHosts(next: ReadonlyArray<VoiceModeHost>) {
  hosts = next;
  for (const listener of listeners) listener();
}

export function voiceModeThreadKey(environmentId: string, threadId: string) {
  return `${environmentId}:${threadId}`;
}

/**
 * Only the scoped thread's composer hosts Voice Mode, since its turns land in that timeline; in any
 * other chat the floating overlay shows instead. A session with no thread takes the first composer.
 */
export function electVoiceModeHost(
  candidates: ReadonlyArray<VoiceModeHost>,
  scopedThreadKey: string | null,
  origin?: "global" | "thread" | null,
): symbol | null {
  if (origin === "global") return null;
  if (scopedThreadKey === null) return candidates[0]?.id ?? null;
  return candidates.find((host) => host.threadKey === scopedThreadKey)?.id ?? null;
}

function useScopedThreadKey() {
  return useVoiceAssistantSelector(({ scopedThread }) =>
    scopedThread ? voiceModeThreadKey(scopedThread.environmentId, scopedThread.threadId) : null,
  );
}

/** Registers an on-screen composer that can host Voice Mode; true while it does. */
export function useIsVoiceModeHost(threadKey: string | null, enabled: boolean): boolean {
  const sessionOpen = useVoiceAssistantSelector(
    (state) => state.origin !== "global" && state.sessionOpen,
  );
  const [id] = useState(() => Symbol("voice-mode-host"));
  const registered = useSyncExternalStore(subscribe, getHosts, getHosts);
  const scopedThreadKey = useScopedThreadKey();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this composer in the module-level Voice Mode host list
  useEffect(() => {
    if (!enabled) return;
    setHosts([...hosts, { id, threadKey }]);
    return () => setHosts(hosts.filter((host) => host.id !== id));
  }, [enabled, id, threadKey]);

  return sessionOpen && enabled && electVoiceModeHost(registered, scopedThreadKey) === id;
}

/** True while a composer on screen hosts Voice Mode. */
export function useHasVoiceModeHost(): boolean {
  const registered = useSyncExternalStore(subscribe, getHosts, getHosts);
  return (
    electVoiceModeHost(
      registered,
      useScopedThreadKey(),
      useVoiceAssistantSelector((s) => s.origin),
    ) !== null
  );
}
