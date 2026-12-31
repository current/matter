import {
  buildMatterThreadItem,
  type MatterProjectRef,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";

import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";

export {
  workingDescendantSince,
  workingNativeSubagentKeys,
  withDescendantWork,
  withNativeSubagentWork,
  withOrchestratorAsks,
} from "@t3tools/client-runtime/matter/timeline-feed";
export type {
  MatterNeedsKind,
  MatterProjectRef,
  MatterPullRequestBadge,
  MatterPullRequestState,
  MatterThreadAttention,
  MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";

// A chat that hasn't changed keeps its object, and three models read the same list.
const built = new WeakMap<
  EnvironmentThreadShell,
  { readonly input: ReadonlyArray<unknown>; readonly item: MatterThreadItem }
>();

export function toMatterThreadItem(
  thread: EnvironmentThreadShell,
  project: MatterProjectRef | null,
  nowIso: string,
  driver: ProviderDriverKind | null = null,
  options?: {
    readonly preparingWorktree?: boolean;
    readonly launching?: boolean;
  },
): MatterThreadItem {
  const input = [
    project?.key,
    project?.name,
    nowIso,
    driver,
    options?.preparingWorktree,
    options?.launching === true,
  ] as const;
  const known = built.get(thread);
  if (known?.input.every((value, index) => value === input[index])) return known.item;
  const item = buildMatterThreadItem(thread, project, nowIso, {
    status: resolveThreadListRowStatus(thread),
    unread: hasUnseenCompletion(thread),
    driver,
    ...(options?.preparingWorktree === undefined
      ? {}
      : { preparingWorktree: options.preparingWorktree }),
    ...(options?.launching === true ? { launching: true } : {}),
  });
  built.set(thread, { input, item });
  return item;
}
