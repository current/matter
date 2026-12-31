import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";

import { MatterDesignLocked } from "./MatterDesignLocked";
import { MatterDesignScope } from "./MatterDesignScope";
import { useCanvasLibraryFor } from "./useCanvasLibrary";

/**
 * A `/design` route's body inside its environment's scope (the primary one unless `env` names
 * another); the locked page while the add-on is off.
 */
export function MatterDesignRoute({
  env,
  children,
}: {
  env: string | undefined;
  children: ReactNode;
}) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = env ? EnvironmentId.make(env) : primary;
  const connection = useCanvasLibraryFor(environmentId);
  if (!environmentId || connection.locked) return <MatterDesignLocked locked={connection.locked} />;
  return <MatterDesignScope environmentId={environmentId}>{children}</MatterDesignScope>;
}
