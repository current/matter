import {
  deriveMatterWhisperRows,
  deriveMatterWhisperSegments,
  matterWhisperAgentMarks,
  type MatterWhisperRow,
  type MatterWhisperSegmentKind,
} from "@t3tools/client-runtime/matter/whisper";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2PendingBackgroundTask,
} from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";
import { Keyboard } from "react-native";
import { useNavigation } from "@react-navigation/native";
import { useDescendantSubagentShells, useServerConfigs } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { previewEnvironment } from "../../../state/preview";
import { serverEnvironment } from "../../../state/server";
import { useMatterRootNavigation } from "../app/navigation/matterRoutes";
import { openSettings } from "../../settings/settings-navigation";

type WorkTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

export function useMatterWork(
  props: WorkTarget & {
    readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
    readonly backgroundTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
    readonly hidden?: boolean;
  },
) {
  const gt = useGT();
  const serversQuery = useEnvironmentQuery(
    props.hidden === true
      ? null
      : previewEnvironment.discoveredServers({ environmentId: props.environmentId, input: {} }),
  );
  const tasksQuery = useEnvironmentQuery(
    props.hidden === true
      ? null
      : serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const servers = (serversQuery.data?.servers ?? []).filter(
    (server) =>
      server.terminal?.threadId === props.threadId || server.agent?.threadId === props.threadId,
  );
  const runningAutomations = (tasksQuery.data?.tasks ?? []).filter(
    (task) => task.threadId === props.threadId && task.lastRunStatus === "running",
  ).length;
  const rows = deriveMatterWhisperRows({
    childShells: useDescendantSubagentShells({
      environmentId: props.environmentId,
      threadId: props.threadId,
    }),
    subagents: props.subagents,
    backgroundTasks: props.backgroundTasks,
    fallbackTitle: gt`Subagent`,
  });
  const summary = deriveMatterWhisperSegments({
    rows,
    serverCount: servers.length,
    runningAutomationCount: runningAutomations,
  });
  const segments = summary.agents.length > 0 ? (["agents"] as const) : summary.segments;
  return { summary: { ...summary, segments }, servers, runningAutomations };
}

/** The pill's provider marks; a linked machine's agents resolve against that machine's list. */
export function useMatterAgentMarks(
  rows: ReadonlyArray<MatterWhisperRow>,
  providers: ReadonlyArray<ServerProvider> | undefined,
) {
  const configs = useServerConfigs();
  return matterWhisperAgentMarks(rows, (row) =>
    row.remoteChild === null ? providers : configs.get(row.remoteChild.environmentId)?.providers,
  );
}

export function useOpenMatterWork(props: WorkTarget) {
  const navigation = useNavigation();
  const root = useMatterRootNavigation();
  const target = { environmentId: props.environmentId, threadId: props.threadId };
  const open = (segment: MatterWhisperSegmentKind) => {
    Keyboard.dismiss();
    if (segment === "agents") {
      navigation.navigate("ThreadAgents", target);
    } else if (segment === "commands") {
      navigation.navigate("ThreadBackgroundWork", target);
    } else if (segment === "servers") {
      navigation.navigate("ThreadBrowserPreview", target);
    } else if (root.getState().routeNames.includes("Main")) {
      root.navigate(
        "Main",
        {
          screen: "SettingsTab",
          params: { screen: "ScheduledTasks", initial: false },
        },
        { pop: true },
      );
    } else {
      openSettings(navigation, "SettingsScheduledTasks");
    }
  };
  return open;
}
