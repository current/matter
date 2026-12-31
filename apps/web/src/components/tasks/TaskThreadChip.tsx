/* oxlint-disable shadcn/no-unknown-classes -- the `mtk-*` classes come from the fork stylesheet matter/tasks.css, which loads outside Tailwind. */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterTaskThreadRef } from "@t3tools/contracts/matterTasks";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { useEnvironmentProviders } from "../../state/environments";
import { useQuietThreadShell } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { MatterLiveText } from "../matter/MatterLiveText";
import { matterRowStatus } from "@t3tools/client-runtime/matter/timeline-feed";
import { type MatterTaskThreadState, taskThreadState } from "./matterTasks.logic";

function toScopedThreadRef(ref: MatterTaskThreadRef): ScopedThreadRef {
  return scopeThreadRef(EnvironmentId.make(ref.environmentId), ThreadId.make(ref.threadId));
}

export function useTaskThread(ref: MatterTaskThreadRef | null) {
  const thread = useQuietThreadShell(ref === null ? null : toScopedThreadRef(ref));
  const providers = useEnvironmentProviders();
  const instanceId = thread?.modelSelection.instanceId ?? null;
  const provider =
    thread === null
      ? null
      : (providers.get(thread.environmentId)?.find((entry) => entry.instanceId === instanceId) ??
        null);
  return { thread, state: taskThreadState(thread), provider };
}

export function useTaskThreadStateLabel() {
  const gt = useGT();
  /** A thread that needs the user names why, as the sidebar's rows do. */
  return (state: MatterTaskThreadState, thread: EnvironmentThreadShell | null) => {
    switch (state) {
      case "running":
        return gt`Running`;
      case "needs":
        switch (thread === null ? null : matterRowStatus(thread)) {
          case "approval":
            return gt`Approval`;
          case "input":
            return gt`Question`;
          case "limited":
            return gt`Usage limit`;
          default:
            return gt`Needs you`;
        }
      case "plan":
        return gt`Plan ready`;
      case "done":
        return gt({ context: "an agent thread finished its work" })`Done`;
      case "blocked":
        return gt({
          context: "a thread's agent stopped on something it was not allowed to do",
        })`Blocked`;
      case "failed":
        return gt`Failed`;
      default:
        return gt({ context: "an agent thread is not working right now" })`Idle`;
    }
  };
}

export function useOpenTaskThread() {
  const navigate = useNavigate();
  return (ref: MatterTaskThreadRef) =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(toScopedThreadRef(ref)),
    });
}

/** The linked thread's provider and live state; clicking it opens the thread. */
export function TaskThreadChip({
  threadRef,
  leaving = false,
}: {
  readonly threadRef: MatterTaskThreadRef;
  readonly leaving?: boolean;
}) {
  const gt = useGT();
  const { thread, state, provider } = useTaskThread(threadRef);
  const label = useTaskThreadStateLabel();
  const openThread = useOpenTaskThread();
  if (thread === null) return null;
  const text = label(state, thread);
  return (
    <button
      type="button"
      className="mtk-chip mtk-thread-chip"
      data-state={state}
      aria-label={gt`${{ state: text }}. Open thread: ${{ title: thread.title }}`}
      onClick={(event) => {
        event.stopPropagation();
        openThread(threadRef);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {provider ? (
        <ProviderInstanceIcon
          driverKind={provider.driver}
          displayName={provider.displayName ?? provider.instanceId}
          accentColor={provider.accentColor}
          iconClassName="size-3"
        />
      ) : null}
      <span className="mtk-dot" aria-hidden />
      <MatterLiveText
        className="mtk-thread-state"
        text={text}
        live={state === "running" && !leaving}
        hold={leaving}
      />
    </button>
  );
}
