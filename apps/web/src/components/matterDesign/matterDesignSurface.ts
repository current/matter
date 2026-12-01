/** A Matter Design work shown in a chat's right panel: one tab per work, on the page last shown. */
export type MatterDesignSurface = {
  id: `design:${string}`;
  kind: "design";
  /** The environment that serves the work (the chat's own). */
  environmentId: string;
  workId: string;
  pageId: string | null;
  /** The work's title once the pane has loaded it, for the tab. */
  title?: string;
};

export const matterDesignSurfaceId = (workId: string) => `design:${workId}` as const;

export function matterDesignSurface(input: {
  environmentId: string;
  workId: string;
  pageId: string | null;
}): MatterDesignSurface {
  return {
    id: matterDesignSurfaceId(input.workId),
    kind: "design",
    environmentId: input.environmentId,
    workId: input.workId,
    pageId: input.pageId,
  };
}

/** Whether a saved surface is a usable design tab (its id matches its work). */
export function isMatterDesignSurface(surface: object): surface is MatterDesignSurface {
  const { id, environmentId, workId, pageId, title } = surface as Record<string, unknown>;
  return (
    typeof environmentId === "string" &&
    environmentId !== "" &&
    typeof workId === "string" &&
    workId !== "" &&
    id === matterDesignSurfaceId(workId) &&
    (pageId === null || typeof pageId === "string") &&
    (title === undefined || typeof title === "string")
  );
}
