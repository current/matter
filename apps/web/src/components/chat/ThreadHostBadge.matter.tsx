import type { EnvironmentId } from "@t3tools/contracts";
import { T, Var, useGT } from "gt-react";
import { CloudIcon } from "lucide-react";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export function ThreadHostBadge({
  label,
  origin,
  linked,
}: {
  label: string;
  origin?: string | null | undefined;
  linked?: boolean;
}) {
  const gt = useGT();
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
      <CloudIcon aria-hidden />
      <span className="max-w-36 truncate">{label}</span>
    </SharedTooltipTrigger>
  );
}

export function RemoteThreadHostBadge({
  environmentId,
  origin,
}: {
  environmentId: EnvironmentId;
  origin?: string | null | undefined;
}) {
  const primary = usePrimaryEnvironmentId();
  const remote = primary !== null && primary !== environmentId;
  const environment = useEnvironment(remote ? environmentId : null);
  if (remote)
    return <ThreadHostBadge label={environment?.label ?? environmentId} origin={origin} />;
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
