/**
 * A new chat's Orchestrate is a choice its draft holds until the send names the thread; the send
 * then saves it on the machine before the message goes out (`useApplyDraftOrchestrate`).
 */
const drafts = new Set<string>();
const listeners = new Set<() => void>();

export function subscribeDraftOrchestrate(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const draftOrchestrates = (draftKey: string) => drafts.has(draftKey);

export function setDraftOrchestrate(draftKey: string, enabled: boolean) {
  if (drafts.has(draftKey) === enabled) return;
  if (enabled) drafts.add(draftKey);
  else drafts.delete(draftKey);
  for (const listener of listeners) listener();
}
