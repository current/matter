import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import { useEnvironmentsWithScope } from "../../../../state/session";
import { useFailedShellEnvironments, useWorkspaceEnvironments } from "../../../../state/workspace";
import { useMatterBots } from "../api/matterBots";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { groupZenChats, type ZenGroup } from "./zenChats";

/** The machines whose list failed to sync, so no chats of `owner` (or at all) doesn't mean none. */
export function useZenChatsNotLoaded(owner: ZenGroup["owner"]): ReadonlyArray<EnvironmentId> {
  const failed = useFailedShellEnvironments();
  return owner ? failed.filter((id) => id === owner.environmentId) : failed;
}

export function useZenChats() {
  const gt = useGT();
  const roster = useMatterBots();
  const environments = useWorkspaceEnvironments();
  const readable = useEnvironmentsWithScope(environments, AuthOrchestrationReadScope);
  const writable = useEnvironmentsWithScope(environments, AuthOrchestrationOperateScope);
  const machines = environments.filter(
    (env) =>
      env.isEnabled && env.connectionState === "connected" && readable.has(env.environmentId),
  );
  const labels = new Map(
    environments.map(({ environmentId, environmentLabel }) => [environmentId, environmentLabel]),
  );
  const connected = new Set(machines.map(({ environmentId }) => environmentId));
  const online = (id: EnvironmentId) => connected.has(id) && !roster.failedIds.includes(id);
  const bots = roster.bots.filter(({ environmentId }) => online(environmentId));
  const { items, shellByKey, nowMs } = useChatsTimeline(undefined, { pageArchived: false });
  const { groups, recent } = groupZenChats({
    items,
    shellByKey,
    bots,
    labels,
    online: connected,
    writable,
    main: gt({ context: "a bot’s primary conversation" })`Main`,
    chats: gt`Chats`,
    untitled: gt`New Chat`,
    canStartChat: machines.some(({ environmentId }) => writable.has(environmentId)),
  });
  return {
    groups,
    recent,
    nowMs,
    offline: !environments.some((env) => env.isEnabled && env.connectionState === "connected"),
    canAddBot: roster.machines.some(
      ({ environmentId }) => online(environmentId) && writable.has(environmentId),
    ),
  };
}
