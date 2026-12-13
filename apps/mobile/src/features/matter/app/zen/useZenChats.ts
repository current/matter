import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { useEnvironmentsWithScope } from "../../../../state/session";
import { useWorkspaceEnvironments } from "../../../../state/workspace";
import { useMatterBots } from "../api/matterBots";
import { useChatsTimeline } from "../chats/useChatsTimeline";
import { groupZenChats } from "./zenChats";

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
    machines.map(({ environmentId, environmentLabel }) => [environmentId, environmentLabel]),
  );
  const online = (id: EnvironmentId) => labels.has(id) && !roster.failedIds.includes(id);
  const bots = roster.bots.filter(({ environmentId }) => online(environmentId));
  const { items, shellByKey, nowMs } = useChatsTimeline(undefined, { pageArchived: false });
  const { groups, recent } = groupZenChats({
    items,
    shellByKey,
    bots,
    labels,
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
