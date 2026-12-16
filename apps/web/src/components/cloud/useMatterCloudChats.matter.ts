import {
  buildMatterCloudChatItems,
  cloudChatProject,
  githubRepositoryOf,
  type MatterCloudChatProject,
} from "@t3tools/client-runtime/matter/cloud-chats";
import type {
  MatterProjectRef,
  MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import {
  CLAUDE_CLOUD_ADDON_ID,
  type ClaudeCloudRemoteSession,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { useEffect } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { retainClaudeCloudSessions, useClaudeCloudSessionsState } from "./claudeCloudStore";
import { useCloudChatMarks } from "./cloudChatMarks";
import { useCloudRunChats } from "./useMatterCloudRuns.matter";

const NO_ITEMS: ReadonlyArray<MatterThreadItem> = [];

type ProjectShell = ReturnType<typeof useProjects>[number];

function repositoryOfShell(shell: ProjectShell): string | null {
  const identity = shell.repositoryIdentity ?? null;
  if (identity === null) return null;
  return identity.owner && identity.name && identity.provider === "github"
    ? `${identity.owner}/${identity.name}`
    : githubRepositoryOf(identity.canonicalKey);
}

/** The local project a cloud session belongs to, as its chat header and Bring it back show it. */
export function useCloudSessionProject(
  session: Pick<ClaudeCloudRemoteSession, "repository" | "tracked"> | null,
): ProjectShell | null {
  const environmentId = usePrimaryEnvironmentId();
  const shells = useProjects();
  if (session === null) return null;
  const candidates = shells
    .filter((shell) => shell.environmentId === environmentId)
    .map((shell) => {
      const repository = repositoryOfShell(shell);
      return {
        key: `${shell.environmentId}:${shell.id}`,
        name: shell.title,
        projectIds: [shell.id],
        repositories: repository === null ? [] : [repository],
        shell,
      };
    });
  return cloudChatProject(session, candidates)?.shell ?? null;
}

/**
 * Every Claude Cloud session that is a chat of its own, as Timeline items, while the add-on is
 * on. The sidebar holds the account's list at its background pace (what Crew's row read before).
 */
export function useMatterCloudChatItems(
  projects: ReadonlyArray<
    MatterProjectRef & { readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef> }
  >,
): ReadonlyArray<MatterThreadItem> {
  const enabled = useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID);
  const config = useMatterApiConfig();
  const state = useClaudeCloudSessionsState();
  const marks = useCloudChatMarks();
  const chatFor = useCloudRunChats();
  const environmentId = usePrimaryEnvironmentId();
  const shells = useProjects();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the server's cloud session list fresh at the sidebar's background pace while the add-on is on
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainClaudeCloudSessions(config, { background: true });
  }, [enabled, config]);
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
  return buildMatterCloudChatItems(state.sessions, {
    environmentId,
    projects: cloudProjects,
    marks,
    chatFor,
  });
}
