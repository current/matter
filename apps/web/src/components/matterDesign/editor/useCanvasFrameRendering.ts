import type { DesignFrame, DesignLayerTree } from "@t3tools/contracts/matterDesign/designCanvas";
import { useLayoutEffect, useRef } from "react";
import {
  attachDesignFrameRenderer,
  type DesignFrameRenderer,
  type DesignRenderContext,
} from "~/components/matterDesign/lib/designCanvas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { rememberRemovedLayers } from "./CanvasAgentActivity";
import type { FrameDom } from "./CanvasEditorContext";
import type { CanvasFrameCuller } from "./canvasFrameCulling";
import { watchCanvasFrameMotion } from "./canvasMotion";

/** What an unbuilt frame renders: its root alone, in the frame's fill. */
const NO_LAYERS: DesignLayerTree = { roots: [], nodes: [] };

/**
 * One rendering of a frame in its host's open shadow root, built from the layer model (no
 * iframe, so the editor can hit-test, measure and edit layers directly). Updates patch that DOM
 * by layer ID, so one changed layer changes one element. The frame itself and each of its
 * breakpoint views is one, registered under `viewKey` and culled on its own.
 */
export function useCanvasFrameRendering({
  viewKey,
  workId,
  frame,
  context,
  editingLayerId,
  culler,
  pinned,
  primary,
  onRegister,
}: {
  /** Where the DOM registers and the culler knows it (`canvasViewKey`). */
  viewKey: string;
  workId: string;
  frame: DesignFrame;
  context: DesignRenderContext;
  editingLayerId: string | null;
  culler: CanvasFrameCuller | null;
  pinned: boolean;
  /** The frame itself, not a breakpoint view: agent delete flashes play here. */
  primary: boolean;
  onRegister: (key: string, dom: FrameDom | null, options?: { quiet?: boolean }) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<{ shadow: ShadowRoot; frame: DesignFrameRenderer } | null>(null);
  const registered = useRef<string | null>(null);
  /**
   * The frame's layers are in its DOM. Until the frame first comes near the camera (or is
   * pinned), only its root is, in the frame's own fill; without a culler every frame is built.
   */
  const built = useRef(culler === null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches the frame renderer to the host's shadow root, a DOM tree React does not own
  useLayoutEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    if (renderer.current?.shadow !== shadow)
      renderer.current = { shadow, frame: attachDesignFrameRenderer(shadow, { shaders: "live" }) };
    return () => {
      registered.current = null;
      onRegister(viewKey, null);
    };
  }, [viewKey, onRegister]);
  const motion = useRef<ReturnType<typeof watchCanvasFrameMotion> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the work's motion playback (a store outside React) to the frame root, which React does not own
  useLayoutEffect(() => {
    const watch = watchCanvasFrameMotion(workId, frame.id, renderer.current!.frame.root);
    motion.current = watch;
    return () => {
      motion.current = null;
      watch.stop();
    };
  }, [workId, frame.id]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frees the WebGL contexts and still frames the frame's shader layers hold
  useLayoutEffect(() => () => renderer.current?.frame.dispose(), []);
  const previousLayers = useRef(frame.layers);
  /** What the registered `build` does (FrameDom), set once the callbacks below exist. */
  const buildNow = useRef<() => void>(() => {});
  /**
   * Brings the DOM to the frame as last rendered: its root only, or every layer once built.
   * `quiet`: a build of the culler's, which re-renders the editor only if it was waited for.
   */
  const sync = useStableCallback((quiet: boolean) => {
    const current = renderer.current;
    if (!current) return;
    // Where removed layers were, for the agent's delete flash, before they leave the DOM.
    if (primary && built.current && previousLayers.current !== frame.layers) {
      const kept = new Set(frame.layers.nodes.map((node) => node.id));
      const gone = previousLayers.current.nodes.flatMap((node) => {
        if (node.type !== "element" || kept.has(node.id)) return [];
        const element = current.frame.element(node.id);
        return element ? [[node.id, element] as const] : [];
      });
      if (gone.length) rememberRemovedLayers(frame, current.frame.root, gone);
    }
    previousLayers.current = frame.layers;
    const content = built.current ? frame : { ...frame, layers: NO_LAYERS };
    const changed = current.frame.update(content, context, { skipLayerId: editingLayerId });
    // A render rewrites layer styles and may recreate animations: they take the playback again.
    if (changed) motion.current?.reapply();
    // Registering bumps the editor's DOM version, so measurements follow real changes only.
    if (!changed && registered.current === viewKey) return;
    registered.current = viewKey;
    onRegister(
      viewKey,
      {
        host: host.current!,
        shadow: current.shadow,
        root: current.frame.root,
        layer: current.frame.element,
        restore: current.frame.restore,
        build: () => buildNow.current(),
        built: built.current,
      },
      { quiet },
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- patches the shadow DOM by layer ID when the frame's content changes
  useLayoutEffect(
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- sync renders the content (layers, style, keyframes, breakpoints); the wrapper applies position and size
    () => sync(false),
    [
      frame.layers,
      frame.style,
      frame.keyframes,
      frame.breakpoints,
      frame.id,
      context,
      editingLayerId,
      onRegister,
      viewKey,
    ],
  );
  // Culling: the frame's layers come into the DOM when it nears the camera (pinned frames at
  // once); a built frame out of reach skips rendering and keeps its DOM for when it returns.
  const near = useRef(culler === null);
  const pinnedNow = useRef(pinned);
  const pendingBuild = useRef<(() => void) | null>(null);
  /** Puts the layers in the DOM now (the culler's turn, a pin, or a caller measuring them). */
  const materialize = useStableCallback((quiet: boolean) => {
    pendingBuild.current?.();
    pendingBuild.current = null;
    if (built.current) return;
    built.current = true;
    sync(quiet);
  });
  const reconcile = useStableCallback(() => {
    const wanted = near.current || pinnedNow.current;
    if (!wanted) {
      pendingBuild.current?.();
      pendingBuild.current = null;
    } else if (!built.current) {
      if (pinnedNow.current || !culler) materialize(false);
      else if (!pendingBuild.current)
        pendingBuild.current = culler.build(viewKey, () => materialize(true));
    }
    host.current?.style.setProperty(
      "content-visibility",
      built.current && !wanted ? "hidden" : null,
    );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the registered DOM handle its build, which measuring callers run outside React
  useLayoutEffect(() => {
    buildNow.current = () => {
      materialize(false);
      reconcile();
    };
  }, [materialize, reconcile]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the culler, which tracks the live camera outside React
  useLayoutEffect(() => {
    if (!culler) return;
    const unwatch = culler.watch(viewKey, (value) => {
      near.current = value;
      reconcile();
    });
    return () => {
      unwatch();
      pendingBuild.current?.();
      pendingBuild.current = null;
    };
  }, [culler, viewKey, reconcile]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a frame pinned by the selection, an edit or an agent builds and shows at once
  useLayoutEffect(() => {
    pinnedNow.current = pinned;
    reconcile();
  }, [pinned, reconcile]);
  return host;
}
