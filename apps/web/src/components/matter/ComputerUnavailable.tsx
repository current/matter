import { useAtomValue } from "@effect/atom-react";
import { connectionErrorText } from "@t3tools/client-runtime/connection";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { environmentCatalog } from "../../connection/catalog";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { ENVIRONMENT_RECONNECT_WARNING_GRACE_MS } from "../ChatView.logic";
import { useEnvironmentStateHeldFor } from "../../hooks/useEnvironmentDisconnectDelay";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Spinner } from "../ui/spinner";

type Reach = "connecting" | "none" | "this-device" | "off" | "refused" | "offline";

/**
 * Why nothing can be read from a computer. Only a lost connection reads as offline: one that is
 * still opening, turned off here, or refused says so instead.
 */
export function useComputerReach(environment: EnvironmentPresentation | null): Reach {
  const { isReady } = useEnvironments();
  const networkStatus = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const phase = environment?.connection.phase;
  // A server that restarts is back within a moment.
  const lost = useEnvironmentStateHeldFor(
    phase === "reconnecting" ? (environment?.environmentId ?? null) : null,
    ENVIRONMENT_RECONNECT_WARNING_GRACE_MS,
  );
  if (!isReady) return "connecting";
  if (environment === null) return "none";
  if (phase === "offline" || networkStatus === "offline") return "this-device";
  if (phase === "available") return "off";
  if (phase === "error" || phase === "unsupported") return "refused";
  if (environment.connection.awaitingApproval) return "refused";
  return phase === "reconnecting" && lost ? "offline" : "connecting";
}

/** Stands in for a page while its computer can't be reached. */
export function ComputerUnavailable({
  environment: chosen,
  offline,
  none,
  loading,
}: {
  /** Left out on a page that reads every computer: the first one stands for them. */
  environment?: EnvironmentPresentation | null;
  /** Under "My Laptop is offline": what is safe there, or what comes back with it. */
  offline?: string | undefined;
  /** Under "No computer connected". */
  none?: string | undefined;
  /** While it connects, in place of the spinner. */
  loading?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const primaryId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const environment =
    chosen !== undefined
      ? chosen
      : (environments.find((entry) => entry.environmentId === primaryId) ??
        environments.find((entry) => entry.entry.enabled) ??
        environments[0] ??
        null);
  const reach = useComputerReach(environment);
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  if (reach === "connecting") {
    if (loading !== undefined) return loading;
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner size="sm" aria-hidden="true" />
        <span role="status">{gt`Connecting…`}</span>
      </div>
    );
  }
  const label = environment?.label ?? "";
  const copy = {
    none: { title: gt`No computer connected`, text: none ?? gt`Connect one to continue.` },
    "this-device": {
      title: gt`This device is offline`,
      text: gt`Check its internet connection. Your work is safe on your computer.`,
    },
    off: {
      title: gt`${{ label }} is turned off here`,
      text: gt`Turn it back on under Machines to continue.`,
    },
    refused: {
      title: gt`Couldn't connect to ${{ label }}`,
      text: environment
        ? (connectionErrorText(environment.connection, m) ?? gt`Check it under Machines.`)
        : "",
    },
    offline: { title: gt`${{ label }} is offline`, text: offline ?? gt`It may be asleep.` },
  }[reach];
  const retry = environment !== null && (reach === "offline" || reach === "refused");
  return (
    <Empty className="flex-1" role="status" data-matter-computer-unavailable={reach}>
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        <EmptyDescription>{copy.text}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        {retry ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void retryNow(environment.environmentId)}
          >
            <T>Try again</T>
          </Button>
        ) : null}
        {reach === "offline" || reach === "this-device" ? null : (
          <Button
            size="sm"
            variant={retry ? "ghost" : "outline"}
            render={<Link to="/settings/connections" />}
          >
            <T>Open Machines</T>
          </Button>
        )}
      </EmptyContent>
    </Empty>
  );
}
