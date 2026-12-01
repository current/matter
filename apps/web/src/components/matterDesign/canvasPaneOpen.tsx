import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { PaletteIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";

import { useMediaQuery } from "../../hooks/useMediaQuery";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../../rightPanelLayout";
import { rightPanelHostRef, useRightPanelStore } from "../../rightPanelStore";
import {
  useActiveAgentPages,
  useCanvasPaneRequestStore,
  type CanvasPaneOpenRequest,
} from "./canvasStores";
import {
  matterDesignSurface,
  matterDesignSurfaceId,
  type MatterDesignSurface,
} from "./matterDesignSurface";

/** Changes an open design tab in place (its page, or the title it shows); never opens one. */
export function updateCanvasPane(
  threadRef: ScopedThreadRef,
  workId: string,
  patch: Partial<Pick<MatterDesignSurface, "pageId" | "title">>,
) {
  const key = scopedThreadKey(rightPanelHostRef(threadRef));
  const id = matterDesignSurfaceId(workId);
  useRightPanelStore.setState((state) => {
    const current = state.byThreadKey[key];
    const surface = current?.surfaces.find((entry) => entry.id === id);
    if (!current || surface?.kind !== "design") return state;
    if (
      Object.entries(patch).every(
        ([field, value]) => surface[field as keyof typeof patch] === value,
      )
    )
      return state;
    return {
      byThreadKey: {
        ...state.byThreadKey,
        [key]: {
          ...current,
          surfaces: current.surfaces.map((entry) =>
            entry.id === id ? { ...surface, ...patch } : entry,
          ),
        },
      },
    };
  });
}

/**
 * Opens a work in a chat's right panel, beside that chat, on `pageId`. `automatic` (an agent's
 * write) leaves the user's focus where it is, as the panel does for proactive tabs.
 */
export function openCanvasPane(
  threadRef: ScopedThreadRef,
  workId: string,
  pageId?: string | null,
  options: { readonly automatic?: boolean } = {},
) {
  const host = rightPanelHostRef(threadRef);
  if (pageId) updateCanvasPane(host, workId, { pageId });
  const panels = useRightPanelStore.getState();
  const revision = options.automatic
    ? panels.getUserActionRevision(host)
    : panels.markUserAction(host);
  panels.openProactive(
    host,
    matterDesignSurface({ environmentId: host.environmentId, workId, pageId: pageId ?? null }),
    revision,
    true,
  );
}

export function closeCanvasPane(threadRef: ScopedThreadRef, workId: string) {
  useRightPanelStore.getState().closeSurface(threadRef, matterDesignSurfaceId(workId));
}

/**
 * Shows the work an agent writes beside the chat that writes it: on that chat's own panel, so
 * background agent work never changes the chat on screen, and without moving focus.
 */
export function openCanvasPaneForAgent(request: CanvasPaneOpenRequest) {
  openCanvasPane(
    scopeThreadRef(request.environmentId, request.threadId),
    request.workId,
    request.pageId,
    { automatic: true },
  );
}

/**
 * Delivers the panes agent work asked for to a chat surface, like the device pane's requests:
 * they wait in the store until a surface can show them, and each is taken once.
 */
export function useCanvasPaneOpenRequests(input: {
  /** Null where the surface cannot host a design pane. */
  readonly onOpenPaneRequested: ((request: CanvasPaneOpenRequest) => void) | null;
}): void {
  const pending = useCanvasPaneRequestStore((store) => store.pending);
  const openEnabled = input.onOpenPaneRequested !== null;
  const deliverPendingRequests = useEffectEvent(() => {
    const onOpen = input.onOpenPaneRequested;
    if (!onOpen) return;
    for (const request of useCanvasPaneRequestStore.getState().take()) onOpen(request);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands requests from the canvas event stream to the panel store once a surface can show them.
  useEffect(() => {
    if (openEnabled && pending.length > 0) deliverPendingRequests();
  }, [openEnabled, pending]);
}

/** The chat view's hook: agent design work opens beside its chat, except in the sheet layout. */
export function useMatterDesignPaneRequests(): void {
  const sheetLayout = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  useCanvasPaneOpenRequests({ onOpenPaneRequested: sheetLayout ? null : openCanvasPaneForAgent });
}

const CanvasAgentIconSlot = lazy(() =>
  import("./editor/CanvasAgentActivity").then((module) => ({
    default: module.CanvasAgentIconSlot,
  })),
);

/**
 * The design tab's glyph, handing its place to the agent indicator while an agent works there.
 * The indicator loads with the first agent activity, so the tab strip stays light.
 */
export function MatterDesignTabIcon({ surface }: { surface: MatterDesignSurface }) {
  const working = useActiveAgentPages(surface.workId).size > 0;
  const [indicatorLoaded, setIndicatorLoaded] = useState(working);
  if (working && !indicatorLoaded) setIndicatorLoaded(true);
  const icon = <PaletteIcon className="size-3 shrink-0" />;
  if (!indicatorLoaded) return icon;
  return (
    <Suspense fallback={icon}>
      <CanvasAgentIconSlot active={working} scope="work" icon={icon} />
    </Suspense>
  );
}
