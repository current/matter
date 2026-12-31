import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterGlobalVoiceDestination } from "@t3tools/contracts/matterGlobalVoice";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import { voiceName } from "@t3tools/client-runtime/matter/global-voice";
import { matterApiConfigFor } from "../addons/matterApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironment } from "../state/environments";
import { environmentSummaries } from "../state/presentation";
import { environmentProjects } from "../state/projects";
import { readEnvironmentScope, readPreparedConnection } from "../state/session";
import { environmentShell } from "../state/shell";
import { environmentThreadShells } from "../state/threads";
import { isIslandMainThread } from "./islandThreadActivity";

export function voiceHosts() {
  const ids = appAtomRegistry.get(environmentSummaries.environmentIdsAtom);
  const labels = ids.map((id) => readEnvironment(id)?.label || id);
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  return ids.map((id, index) => {
    const machine = labels[index]!;
    const twins = ids.filter((_, i) => voiceName(labels[i]!) === voiceName(machine)).sort();
    const hostLabel = twins.length > 1 ? machine + " · " + (twins.indexOf(id) + 1) : machine;
    const connect = () =>
      appAtomRegistry.get(environmentShell.statusAtom(id)) === "live" &&
      readEnvironmentScope(id, AuthOrchestrationReadScope)
        ? readPreparedConnection(id)
        : null;
    const prepared = connect();
    return {
      id,
      machine,
      hostLabel,
      projects: projects.filter((p) => p.environmentId === id),
      config: prepared && matterApiConfigFor(prepared),
      current: (write = false) =>
        !!prepared &&
        connect() === prepared &&
        (!write || readEnvironmentScope(id, AuthOrchestrationOperateScope)),
    };
  });
}

export type VoiceHost = ReturnType<typeof voiceHosts>[number];

export function liveVoiceTargets(
  id: EnvironmentId,
  fresh: readonly MatterGlobalVoiceDestination[],
) {
  const shells = new Map(
    appAtomRegistry
      .get(environmentThreadShells.liveNavigationThreadShellsAtom)
      .filter(
        (t) =>
          t.environmentId === id &&
          isIslandMainThread(t) &&
          !t.workflowRun &&
          !isMatterBotFamilyThread(t),
      )
      .map((t) => [String(t.id), t]),
  );
  return fresh.flatMap((d) => {
    const shell = shells.get(d.threadId);
    return shell &&
      d.environmentId === id &&
      d.projectId === shell.projectId &&
      d.displayName === (shell.title || "Untitled")
      ? [{ ...d, updated: Date.parse(shell.updatedAt) || 0 }]
      : [];
  });
}
