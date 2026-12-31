import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind, ScopedThreadRef } from "@t3tools/contracts/environment";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { T, Var, useGT } from "gt-react";
import { useIsClaudeCloudThread } from "../../lib/claudeCloudThread.matter";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ThreadHostBadge({
  environmentId,
  label,
  origin,
  linked,
  machine,
}: {
  environmentId?: EnvironmentId | null | undefined;
  label: string;
  origin?: string | null | undefined;
  linked?: boolean;
  machine?: EnvironmentMachineKind;
}) {
  const gt = useGT();
  const environment = useEnvironment(environmentId ?? null);
  const machineKind = machine ?? resolveEnvironmentMachineKind(environment?.serverConfig ?? null);
  const description = linked
    ? gt`Running on ${{ label }} (via linked environment)`
    : origin
      ? gt`Running on ${{ label }} · Started from ${{ origin }}`
      : gt`Running on ${{ label }}`;
  return (
    <SharedTooltipTrigger
      render={
        <Badge
          variant="info"
          size="sm"
          data-matter-thread-origin=""
          data-matter-thread-host=""
          aria-label={description}
        />
      }
      label={description}
    >
      <EnvironmentMachineIcon aria-hidden kind={machineKind} />
      <span className="max-w-36 truncate">{label}</span>
    </SharedTooltipTrigger>
  );
}

export function RemoteThreadHostBadge({
  threadRef,
  origin,
}: {
  threadRef: ScopedThreadRef;
  origin?: string | null | undefined;
}) {
  const gt = useGT();
  const { environmentId } = threadRef;
  const cloud = useIsClaudeCloudThread(threadRef);
  const primary = usePrimaryEnvironmentId();
  const remote = primary !== null && primary !== environmentId;
  const environment = useEnvironment(remote ? environmentId : null);
  if (cloud) return <ThreadHostBadge label={gt`Claude Cloud`} origin={origin} machine="cloud" />;
  if (remote)
    return (
      <ThreadHostBadge
        environmentId={environmentId}
        label={environment?.label ?? environmentId}
        origin={origin}
      />
    );
  return origin ? (
    <SharedTooltipTrigger
      render={<Badge variant="info" size="sm" data-matter-thread-origin="" />}
      label={
        <>
          <T>
            Started by an agent on <Var>{origin}</Var> through a linked environment.
          </T>
        </>
      }
    >
      <T>
        From <Var>{origin}</Var>
      </T>
    </SharedTooltipTrigger>
  ) : null;
}
