import "../../../../../matter/design.css";
import "../../../../../matter/design-editor.css";
import "../../../../../matter/design-inspector.css";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, type ReactNode } from "react";

import { CanvasCacheProvider, matterDesignCacheFor } from "./canvasWorkCache";
import { installMatterDesignApi, type MatterDesignApi } from "./lib/matterDesignApi";

/** Mounted scopes, latest last: `ensureMatterDesignApi()` answers for the newest one. */
const mounted: MatterDesignApi[] = [];

/**
 * A canvas surface (library, full editor, side pane, turn card) and everything under it read and
 * write the environment that serves its canvases.
 */
export function MatterDesignScope({
  environmentId,
  children,
}: {
  environmentId: EnvironmentId;
  children: ReactNode;
}) {
  const cache = matterDesignCacheFor(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- points the module-level API accessor non-React code uses at the newest mounted surface.
  useEffect(() => {
    mounted.push(cache.api);
    installMatterDesignApi(cache.api);
    return () => {
      mounted.splice(mounted.lastIndexOf(cache.api), 1);
      installMatterDesignApi(mounted.at(-1) ?? null);
    };
  }, [cache]);
  return <CanvasCacheProvider cache={cache}>{children}</CanvasCacheProvider>;
}
