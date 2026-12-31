import {
  buildMatterCloudChatItems,
  githubRepositoryOf,
  type MatterCloudChatProject,
} from "@t3tools/client-runtime/matter/cloud-chats";
import type {
  MatterProjectRef,
  MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  CLAUDE_CLOUD_ADDON_ID,
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
} from "@t3tools/contracts/matterClaudeCloud";
import { useEffect } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { retainClaudeCloudSessions, useClaudeCloudSessionsState } from "./claudeCloudStore";
import { carryCloudChatMarks, getCloudChatMarks } from "./cloudChatMarks";

const NO_ITEMS: ReadonlyArray<MatterThreadItem> = [];

type ProjectShell = ReturnType<typeof useProjects>[number];

function repositoryOfShell(shell: ProjectShell): string | null {
  const identity = shell.repositoryIdentity ?? null;
  if (identity === null) return null;
  return identity.owner && identity.name && identity.provider === "github"
    ? `${identity.owner}/${identity.name}`
    : githubRepositoryOf(identity.canonicalKey);
}

/**
 * Every Claude Cloud session that has no thread yet, as Timeline items, while the add-on is on.
 * The sidebar holds the accounts' list at its background pace.
 */
export function useMatterCloudChatItems(
  projects: ReadonlyArray<
    MatterProjectRef & { readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef> }
  >,
): ReadonlyArray<MatterThreadItem> {
  const enabled = useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID);
  const config = useMatterApiConfig();
  const state = useClaudeCloudSessionsState();
  const environmentId = usePrimaryEnvironmentId();
  const shells = useProjects();
  const threads = useQuietThreadShells();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's cloud session list fresh at the sidebar's background pace while the add-on is on
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainClaudeCloudSessions(config, { background: true });
  }, [enabled, config]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands this device's old pins and read marks to the server once the session list says which are left
  useEffect(() => {
    if (!enabled || config === null || state.sessions === null) return;
    const sessionIds = threads.flatMap((thread) =>
      thread.environmentId === environmentId && thread.id.startsWith(CLAUDE_CLOUD_THREAD_ID_PREFIX)
        ? [thread.id.slice(CLAUDE_CLOUD_THREAD_ID_PREFIX.length)]
        : [],
    );
    void carryCloudChatMarks(config, state.sessions, sessionIds);
  }, [enabled, config, state.sessions, threads, environmentId]);
  if (!enabled) return NO_ITEMS;
  const repositoryOf = new Map<string, string | null>();
  for (const shell of shells) {
    repositoryOf.set(`${shell.environmentId}:${shell.id}`, repositoryOfShell(shell));
  }
  const cloudProjects: MatterCloudChatProject[] = projects.map((project) => ({
    key: project.key,
    name: project.name,
    projectIds: project.memberProjectRefs
      .filter((ref) => ref.environmentId === environmentId)
      .map((ref) => ref.projectId),
    repositories: project.memberProjectRefs.flatMap((ref) => {
      const repository = repositoryOf.get(`${ref.environmentId}:${ref.projectId}`);
      return repository ? [repository] : [];
    }),
  }));
  const threadIds = new Set<string>();
  const listed = new Set<string>();
  for (const thread of threads) {
    if (thread.environmentId !== environmentId) continue;
    threadIds.add(thread.id);
    if (thread.archivedAt === null && thread.settledAt === null) listed.add(thread.id);
  }
  // A session just opened is a thread before the next read of the list leaves it out.
  return buildMatterCloudChatItems(state.sessions, {
    environmentId,
    projects: cloudProjects,
    marks: getCloudChatMarks(),
    isListedChat: (threadId) => listed.has(threadId),
  }).filter((item) => !threadIds.has(item.ref.threadId));
}
