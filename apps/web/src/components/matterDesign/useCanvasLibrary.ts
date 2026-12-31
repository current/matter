import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { AVAILABLE_CONNECTION_STATE } from "@t3tools/client-runtime/connection";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { CanvasStreamEvent } from "@t3tools/contracts/matterDesign/canvasLibrary";
import { designWorkWithTokens } from "@t3tools/shared/matterDesign/designCanvasTokens";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { createElement, Fragment, useEffect, useSyncExternalStore } from "react";
import { create } from "zustand";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { environmentCatalog } from "../../connection/catalog";
import { useCanvasActivityStore, useCanvasPaneRequestStore } from "./canvasStores";
import { handleCanvasChanged, matterDesignCacheFor, useCanvasCache } from "./canvasWorkCache";
import { MATTER_DESIGN_ADDON_ID } from "./matterDesignRoutes";
import { matterDesignEvents, setMatterDesignEventSink } from "./rpc/matterDesignCommands";
import { emitMatterDesignEvent, matterDesignApiFor } from "./rpc/matterDesignRpcApi";

export { MATTER_DESIGN_ADDON_ID };

/** Hosts that refused the canvas stream because their add-on is off (remote ones included). */
const useRefusedStore = create<{ refused: Readonly<Record<string, boolean>> }>(() => ({
  refused: {},
}));
const setRefused = (environmentId: EnvironmentId, refused: boolean) => {
  if ((useRefusedStore.getState().refused[environmentId] ?? false) === refused) return;
  useRefusedStore.setState((state) => ({
    refused: { ...state.refused, [environmentId]: refused },
  }));
};

/** Agents cannot lay out HTML on the server; an open window renders (or measures) and answers. */
async function answerRender(
  environmentId: EnvironmentId,
  event: Extract<CanvasStreamEvent, { type: "render" }>,
) {
  const api = matterDesignApiFor(environmentId);
  try {
    const work = designWorkWithTokens(await api.get({ workId: event.workId }));
    const page = work.pages.find((item) => item.id === event.pageId);
    if (!page) throw new Error("page not found");
    // The renderer loads only when an agent asks for a render, not with the chat layout.
    const [{ loadCanvasAssets }, { answerCanvasRenderRequest }] = await Promise.all([
      import("./canvasAssets"),
      import("./lib/canvasExport"),
    ]);
    const assets = await loadCanvasAssets(work.id, work.assets, api);
    const result = await answerCanvasRenderRequest(event, page, assets);
    await api.submitRender({ requestId: event.requestId, result });
  } catch (cause) {
    await api
      .submitRender({
        requestId: event.requestId,
        result: { error: (cause instanceof Error ? cause.message : "render failed").slice(0, 500) },
      })
      .catch(() => {});
  }
}

function onEvent(environmentId: EnvironmentId, event: CanvasStreamEvent) {
  setRefused(environmentId, false);
  if (event.type === "activity") {
    useCanvasActivityStore.getState().record(event);
    // An agent's canvas work asks for the canvas pane beside its chat.
    useCanvasPaneRequestStore.getState().noteActivity(event, environmentId);
  } else if (event.type === "render") void answerRender(environmentId, event);
  else handleCanvasChanged(matterDesignCacheFor(environmentId), event);
  emitMatterDesignEvent(environmentId, event);
}

function EnvironmentEvents({ environmentId }: { environmentId: EnvironmentId }) {
  useAtomMount(matterDesignEvents({ environmentId, input: environmentId }));
  return null;
}

/**
 * The app's canvas subscriptions, one per connected environment, mounted once at the chat
 * layout while the add-on is on: they patch cached works, record agent activity (and the pane it
 * asks for beside the chat) and answer agent screenshot requests.
 */
export function MatterDesignEventBridge() {
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- installs the module-level sink the RPC streams deliver to.
  useEffect(() => {
    if (!enabled) {
      // A pane an agent asked for earlier never opens once the add-on is off.
      useCanvasPaneRequestStore.getState().take();
      return;
    }
    setMatterDesignEventSink({ onEvent, onRefused: setRefused });
    return () => setMatterDesignEventSink(null);
  }, [enabled]);
  if (!enabled) return null;
  return createElement(
    Fragment,
    null,
    [...enabledEnvironmentIds(catalog)].map((environmentId) =>
      createElement(EnvironmentEvents, { key: environmentId, environmentId }),
    ),
  );
}

const NO_CONNECTION_ATOM = Atom.make(AsyncResult.success(AVAILABLE_CONNECTION_STATE)).pipe(
  Atom.withLabel("matter-design:no-connection"),
);

export type CanvasLibraryConnection = {
  /** The host serves canvases and is connected. */
  readonly supported: boolean;
  readonly negotiating: boolean;
  /** The add-on is off (here, or on the host serving this canvas). */
  readonly locked: boolean;
  readonly disconnected: boolean;
};

/** Whether an environment serves canvases now; subscribing is the event bridge's job alone. */
export function useCanvasLibraryFor(environmentId: EnvironmentId | null): CanvasLibraryConnection {
  const enabled = useIsAddonEnabled(MATTER_DESIGN_ADDON_ID);
  const refused = useSyncExternalStore(useRefusedStore.subscribe, () =>
    environmentId ? (useRefusedStore.getState().refused[environmentId] ?? false) : false,
  );
  const connection = AsyncResult.getOrElse(
    useAtomValue(
      environmentId === null ? NO_CONNECTION_ATOM : environmentCatalog.stateAtom(environmentId),
    ),
    () => AVAILABLE_CONNECTION_STATE,
  );
  const locked = !enabled || refused;
  const connected = connection.phase === "connected";
  return {
    supported: !locked && environmentId !== null && connected,
    negotiating: !locked && environmentId !== null && connection.phase === "connecting",
    locked,
    disconnected: environmentId !== null && !connected && connection.phase !== "connecting",
  };
}

/** The mounted canvas surface's environment (inside a `MatterDesignScope`). */
export function useCanvasLibrary(): CanvasLibraryConnection {
  return useCanvasLibraryFor(useCanvasCache().environmentId);
}
