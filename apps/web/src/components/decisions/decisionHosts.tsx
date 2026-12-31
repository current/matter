import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import {
  resolveAutoSettleOnMerge,
  resolveMergeSettlePrompt,
} from "@t3tools/client-runtime/matter/merge-settle-prompt";
import { useMergeDismissals } from "../chat/MatterMergeSettlePrompt.matter";
import { useQuietThreadShells } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useNowMinute } from "../../hooks/useNowMinute";
import { createDecisionInbox } from "@t3tools/client-runtime/matter/decision-inbox";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useEnvironmentScopeDenied } from "../../state/session";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import { useEffect, useSyncExternalStore } from "react";
import { matterApiFetch, useMatterApiConfig } from "../../addons/matterApi";
import { useConnectedEnvironmentIds } from "../../state/environments";

const store = createDecisionInbox();
export const actOnDecision = store.act;
const settingsByHost = Atom.family((ids: string) =>
  Atom.make(
    (get) =>
      new Map(
        ids
          .split("\0")
          .filter(Boolean)
          .map((key) => {
            const id = key as EnvironmentId;
            return [id, get(serverEnvironment.settingsValueAtom(id))] as const;
          }),
      ),
  ),
);
function useEnabledHosts() {
  const ids = useConnectedEnvironmentIds();
  const settings = useAtomValue(settingsByHost(ids.join("\0")));
  return ids.filter((id) => settings.get(id)?.decisionInboxEnabled);
}
export function useDecisionHosts() {
  const hosts = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const threads = useQuietThreadShells();
  const dismissals = useMergeDismissals();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const settings = useAtomValue(settingsByHost(hosts.map((h) => h.environmentId).join("\0")));
  return hosts.map((host) => {
    const snapshot = host.snapshot;
    if (!snapshot?.decisions.some((d) => d.source.kind === "merge_settle")) return host;
    const config = settings.get(host.environmentId);
    return {
      ...host,
      snapshot: {
        ...snapshot,
        decisions: snapshot.decisions.filter((item) => {
          if (item.source.kind !== "merge_settle") return true;
          const thread = threads.find(
            (t) => t.environmentId === host.environmentId && t.id === item.targetThreadId,
          );
          if (!config || !thread) return false;
          return (
            resolveMergeSettlePrompt({
              thread,
              threadKey: scopedThreadKey(scopeThreadRef(host.environmentId, thread.id)),
              dismissals: item.dismissed ? [] : dismissals,
              nowMs,
              autoSettleOnMerge: resolveAutoSettleOnMerge(config, thread.projectId),
            }) === Number(item.sourceAnchor)
          );
        }),
      },
    };
  });
}
export function useDecisionIndex() {
  const index = new Map<string, MatterDecision[]>();
  for (const host of useDecisionHosts()) {
    if (host.status !== "ready") continue;
    for (const item of host.snapshot?.decisions ?? []) {
      for (const id of new Set([item.rootThreadId, item.targetThreadId])) {
        const key = scopedThreadKey(scopeThreadRef(host.environmentId, id));
        const bucket = index.get(key) ?? [];
        bucket.push(item);
        index.set(key, bucket);
      }
    }
  }
  return index;
}
function Connection({ id }: { id: EnvironmentId }) {
  const config = useMatterApiConfig(id);
  const denied = useEnvironmentScopeDenied(id, AuthOrchestrationReadScope);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconnect the authenticated host stream when this window wakes
  useEffect(() => {
    if (!config || denied) return;
    const connection = store.connect(id, (path, init) => matterApiFetch(config, path, init));
    const wake = () => {
      if (document.visibilityState === "visible") connection.reconnect();
    };
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
      connection.stop();
    };
  }, [id, config, denied]);
  return null;
}
export function DecisionHosts() {
  return useEnabledHosts().map((id) => <Connection key={id} id={id} />);
}
