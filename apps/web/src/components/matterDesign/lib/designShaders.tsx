import type { ComponentType } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  DESIGN_IMAGE_SHADER_TYPES,
  designShaderComponentName,
  resolveDesignShaderParams,
  type DesignShaderLayer,
  type DesignShaderParamValue,
} from "@t3tools/shared/matterDesign/designCanvasShaders";

import { joinDesignMotion } from "./designMotion";

/**
 * Shader layers on the web. A `matter-shader` element gets one child surface this module owns:
 * a live WebGL mount from `@paper-design/shaders-react`, or a still frame painted as its
 * background. At most `MAX_LIVE_SHADERS` mounts animate at once, only while on screen and
 * without reduced motion; the package itself pauses them while the tab is hidden.
 */

/** How a renderer draws its shader layers: animated, as still frames, or as a cheap gradient. */
export type DesignShaderMode = "live" | "still" | "none";

const MAX_LIVE_SHADERS = 8;
/** A live mount that left the screen keeps its context this long, so panning past is cheap. */
const LIVE_RELEASE_DELAY_MS = 1_500;
const STILL_CACHE_SIZE = 48;
/** How long a still waits for the package to compile and paint (images load first). */
const STILL_TIMEOUT_MS = 4_000;
const SURFACE_ATTRIBUTE = "data-matter-shader-surface";
/** On a surface while it holds a live WebGL mount. */
const LIVE_ATTRIBUTE = "data-matter-shader-live";

/**
 * The layer as it shows `timeMs` into its frame's motion: a shader's `frame` is the time it
 * starts at, and it advances `speed` ms per ms, so seeking the motion seeks the shader with it.
 */
const designShaderLayerAt = (layer: DesignShaderLayer, timeMs: number): DesignShaderLayer =>
  timeMs === 0 ? layer : { ...layer, frame: Math.max(0, layer.frame + timeMs * layer.speed) };

type ShaderModule = Record<string, ComponentType<Record<string, unknown>>>;
let shaderModule: Promise<ShaderModule> | null = null;
/** The package is loaded on the first shader a window draws, not with the editor. */
const loadShaders = () =>
  (shaderModule ??= import("@paper-design/shaders-react").then(
    (module) => module as unknown as ShaderModule,
  ));

type PaperShaderHost = HTMLElement & {
  paperShaderMount?: {
    canvasElement: HTMLCanvasElement;
    setFrame: (frame: number) => void;
    setSpeed: (speed: number) => void;
    providedUniforms: Record<string, unknown>;
  };
};

export type DesignShaderSource = {
  layer: DesignShaderLayer;
  /** Resolves `matter-asset:ID` image params to a URL the window can load. */
  assetUrl: (id: string) => string | null;
};

/** The props the package's component takes for a layer, image params resolved. */
function componentProps(source: DesignShaderSource): Record<string, DesignShaderParamValue> {
  const props = resolveDesignShaderParams(source.layer.type, source.layer.params);
  const image = props.image;
  if (typeof image === "string") {
    const url = source.assetUrl(image.slice("matter-asset:".length));
    if (url) props.image = url;
    else delete props.image;
  }
  return props;
}

/** A gradient of the shader's colours: what a surface shows before (or instead of) WebGL. */
function designShaderFallback(source: DesignShaderSource): string {
  const props = resolveDesignShaderParams(source.layer.type, source.layer.params);
  const colors = [
    ...(typeof props.colorBack === "string" ? [props.colorBack] : []),
    ...(Array.isArray(props.colors) ? props.colors : []),
    ...(typeof props.colorFront === "string" ? [props.colorFront] : []),
  ];
  if (colors.length === 0) return "none";
  if (colors.length === 1) return `linear-gradient(${colors[0]},${colors[0]})`;
  return `linear-gradient(135deg,${colors.join(",")})`;
}

const stillKey = (source: DesignShaderSource, width: number, height: number, ratio: number) =>
  JSON.stringify([
    componentProps(source),
    source.layer.type,
    source.layer.frame,
    width,
    height,
    ratio,
  ]);

/**
 * Components that preprocess their image after mounting and draw a transparent pixel until it
 * is ready; a still suspends on the processed image instead, or it captures the placeholder.
 */
const PROCESSED_IMAGE_SHADERS: ReadonlySet<string> = new Set([
  "heatmap",
  "liquid-metal",
  "gem-smoke",
]);

const stills = new Map<string, Promise<Blob | null>>();
let stillQueue: Promise<unknown> = Promise.resolve();

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Renders one still frame of a shader at a size, through a throwaway mount (one at a time, so
 * stills never hold more than one extra WebGL context). Equal requests share one render.
 */
export function renderDesignShaderStill(
  source: DesignShaderSource,
  width: number,
  height: number,
  ratio: number,
): Promise<Blob | null> {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const key = stillKey(source, w, h, ratio);
  const cached = stills.get(key);
  if (cached) {
    stills.delete(key);
    stills.set(key, cached);
    return cached;
  }
  const result = (stillQueue = stillQueue.then(() =>
    paintStill(source, w, h, ratio).catch(() => null),
  )) as Promise<Blob | null>;
  stills.set(key, result);
  while (stills.size > STILL_CACHE_SIZE) stills.delete(stills.keys().next().value!);
  return result;
}

async function paintStill(
  source: DesignShaderSource,
  width: number,
  height: number,
  ratio: number,
): Promise<Blob | null> {
  if (typeof WebGL2RenderingContext === "undefined") return null;
  const Shaders = await loadShaders();
  const Component = Shaders[designShaderComponentName(source.layer.type)];
  if (!Component) return null;
  const container = document.createElement("div");
  container.setAttribute("aria-hidden", "true");
  container.style.cssText = `position:fixed;left:-${width + 10_000}px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
  document.body.append(container);
  const root = createRoot(container);
  let host: PaperShaderHost | null = null;
  try {
    const props = componentProps(source);
    const processed =
      PROCESSED_IMAGE_SHADERS.has(source.layer.type) && typeof props.image === "string";
    flushSync(() =>
      root.render(
        <Component
          {...props}
          {...(processed ? { suspendWhenProcessingImage: true } : {})}
          ref={(element: PaperShaderHost | null) => {
            host = element;
          }}
          speed={0}
          frame={source.layer.frame}
          minPixelRatio={ratio}
          webGlContextAttributes={{ preserveDrawingBuffer: true }}
          style={{ width: "100%", height: "100%" }}
        />,
      ),
    );
    const deadline = performance.now() + STILL_TIMEOUT_MS;
    const waitsForImage = DESIGN_IMAGE_SHADER_TYPES.has(source.layer.type) && "image" in props;
    for (;;) {
      const mount = (host as PaperShaderHost | null)?.paperShaderMount;
      const ready =
        mount &&
        mount.canvasElement.width > 0 &&
        (!waitsForImage || mount.providedUniforms.u_image instanceof HTMLImageElement);
      if (ready) {
        mount.setFrame(source.layer.frame);
        return await new Promise<Blob | null>((resolve) =>
          mount.canvasElement.toBlob((blob) => resolve(blob), "image/png"),
        );
      }
      if (performance.now() > deadline) return null;
      await nextFrame();
    }
  } finally {
    root.unmount();
    container.remove();
  }
}

type Entry = {
  element: HTMLElement;
  surface: HTMLElement;
  source: DesignShaderSource;
  mode: DesignShaderMode;
  /** Device pixels per CSS pixel for still frames. */
  ratio: number;
  visible: boolean;
  live: { root: Root; key: string } | null;
  releaseTimer: ReturnType<typeof setTimeout> | null;
  still: { key: string; url: string | null; blob: Blob | null } | null;
  pending: Promise<void> | null;
  /** The frame's motion is seeked here (ms): stills and a live mount hold that moment. */
  seekedAt: number | null;
  leaveMotion: () => void;
};

const entries = new Map<HTMLElement, Entry>();
let observer: IntersectionObserver | null = null;
let reducedMotion: MediaQueryList | null = null;

function ensureObservers() {
  if (observer) return;
  observer = new IntersectionObserver((items) => {
    for (const item of items) {
      const entry = entries.get(item.target as HTMLElement);
      if (entry) entry.visible = item.isIntersecting;
    }
    schedule();
  });
  reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  reducedMotion.addEventListener("change", schedule);
}

const liveKey = (entry: Entry) =>
  JSON.stringify([entry.source.layer, componentProps(entry.source)]);

const liveMount = (entry: Entry) =>
  entry.surface.querySelector<PaperShaderHost>("[data-paper-shader]")?.paperShaderMount ?? null;

/** Holds a live mount at the seeked moment, or lets it run again from its own clock. */
function applyLiveMotion(entry: Entry) {
  const mount = liveMount(entry);
  if (!mount) return;
  const layer = entry.source.layer;
  if (entry.seekedAt === null) mount.setSpeed(layer.speed);
  else {
    mount.setSpeed(0);
    mount.setFrame(designShaderLayerAt(layer, entry.seekedAt).frame);
  }
}

/** What the entry's still frame shows: its layer at the seeked moment. */
const stillSource = (entry: Entry): DesignShaderSource =>
  entry.seekedAt === null
    ? entry.source
    : { ...entry.source, layer: designShaderLayerAt(entry.source.layer, entry.seekedAt) };

function startLive(entry: Entry) {
  const key = liveKey(entry);
  if (entry.live?.key === key) return;
  entry.surface.style.backgroundImage = designShaderFallback(entry.source);
  const root = entry.live?.root ?? createRoot(entry.surface);
  entry.live = { root, key };
  entry.surface.setAttribute(LIVE_ATTRIBUTE, "");
  const source = entry.source;
  void loadShaders().then((Shaders) => {
    if (entry.live?.key !== key) return;
    const Component = Shaders[designShaderComponentName(source.layer.type)];
    if (!Component) return;
    root.render(
      <Component
        {...componentProps(source)}
        speed={source.layer.speed}
        frame={source.layer.frame}
        minPixelRatio={1}
        style={{ position: "absolute", inset: 0 }}
      />,
    );
    if (entry.seekedAt !== null) requestAnimationFrame(() => applyLiveMotion(entry));
  });
}

function stopLive(entry: Entry) {
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  entry.releaseTimer = null;
  if (!entry.live) return;
  entry.live.root.unmount();
  entry.live = null;
  entry.surface.removeAttribute(LIVE_ATTRIBUTE);
}

/** Paints the entry's still frame (rendered once per size and spec) as its surface. */
function showStill(entry: Entry) {
  const width = entry.element.offsetWidth;
  const height = entry.element.offsetHeight;
  if (width < 1 || height < 1) {
    entry.surface.style.backgroundImage = designShaderFallback(entry.source);
    return;
  }
  const source = stillSource(entry);
  const key = stillKey(source, width, height, entry.ratio);
  if (entry.still?.key === key) return;
  if (!entry.still) entry.surface.style.backgroundImage = designShaderFallback(entry.source);
  const still: NonNullable<Entry["still"]> = { key, url: null, blob: null };
  entry.still = still;
  const pending = renderDesignShaderStill(source, width, height, entry.ratio).then((blob) => {
    if (entry.still !== still || entries.get(entry.element) !== entry) return;
    still.blob = blob;
    if (!blob) {
      entry.surface.style.backgroundImage = designShaderFallback(entry.source);
      return;
    }
    still.url = URL.createObjectURL(blob);
    entry.surface.style.backgroundImage = `url("${still.url}")`;
  });
  entry.pending = pending;
  void pending.finally(() => {
    if (entry.pending === pending) entry.pending = null;
  });
}

function dropStill(entry: Entry) {
  if (entry.still?.url) URL.revokeObjectURL(entry.still.url);
  entry.still = null;
}

let scheduled = false;
/** Holds on the live mounts (the canvas camera moving): see `holdDesignShaders`. */
let holds = 0;
/** Decides, in one pass, which shaders run live; the rest show still frames. */
function schedule() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    const animate = !reducedMotion?.matches;
    let live = 0;
    for (const entry of entries.values()) {
      if (!entry.element.isConnected) {
        releaseDesignShader(entry.element);
        continue;
      }
      if (holds > 0) {
        // Held: what runs keeps running; a new layer shows its colours until the hold ends.
        if (entry.live) live++;
        else if (!entry.still)
          entry.surface.style.backgroundImage = designShaderFallback(entry.source);
        continue;
      }
      const wantsLive =
        entry.mode === "live" &&
        animate &&
        entry.visible &&
        live < MAX_LIVE_SHADERS &&
        isBigEnoughToRun(entry.element);
      if (wantsLive) {
        live++;
        if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
        entry.releaseTimer = null;
        startLive(entry);
        dropStill(entry);
        continue;
      }
      if (entry.live && entry.mode === "live" && animate && !entry.visible) {
        // Off screen: nobody sees it, so the context is freed after a short grace.
        live++;
        entry.releaseTimer ??= setTimeout(() => {
          entry.releaseTimer = null;
          stopLive(entry);
          schedule();
        }, LIVE_RELEASE_DELAY_MS);
        continue;
      }
      stopLive(entry);
      if (entry.mode === "still" || entry.visible) showStill(entry);
    }
  });
}

/**
 * A live layer zoomed out to under half its size, and under this many CSS pixels on a side,
 * shows its still instead: a canvas zoomed out to many frames runs no WebGL for specks.
 */
const MIN_LIVE_SIZE = 64;
const isBigEnoughToRun = (element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  return (
    box.width >= Math.min(MIN_LIVE_SIZE, element.offsetWidth / 2) &&
    box.height >= Math.min(MIN_LIVE_SIZE, element.offsetHeight / 2)
  );
};

/**
 * Holds the live mounts while the canvas camera moves: none starts or stops (each costs a
 * WebGL program and a React root), and which run is decided again, by their size on screen,
 * once every hold is released.
 */
export function holdDesignShaders(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
    if (holds === 0) schedule();
  };
}

/**
 * Draws a shader layer into its element (called whenever the layer is written). The element
 * keeps one surface child; `mode` decides how it is painted.
 */
export function syncDesignShader(
  element: HTMLElement,
  source: DesignShaderSource,
  mode: DesignShaderMode,
  ratio = 1,
): void {
  if (mode === "none") {
    // Measuring and other throwaway layouts: a gradient of its colours, nothing to free.
    releaseDesignShader(element);
    const surface = element.ownerDocument.createElement("div");
    surface.setAttribute(SURFACE_ATTRIBUTE, "");
    surface.style.backgroundImage = designShaderFallback(source);
    element.replaceChildren(surface);
    return;
  }
  let entry = entries.get(element);
  if (!entry) {
    const surface = element.ownerDocument.createElement("div");
    surface.setAttribute(SURFACE_ATTRIBUTE, "");
    surface.setAttribute("aria-hidden", "true");
    element.replaceChildren(surface);
    entry = {
      element,
      surface,
      source,
      mode,
      ratio,
      // Still renders measure their element; live ones wait for the observer.
      visible: mode === "still",
      live: null,
      releaseTimer: null,
      still: null,
      pending: null,
      seekedAt: null,
      leaveMotion: () => {},
    };
    const joined = entry;
    entry.leaveMotion = joinDesignMotion(element, {
      seek: (timeMs) => {
        joined.seekedAt = timeMs;
        if (joined.live) applyLiveMotion(joined);
        else if (joined.mode === "still" || joined.visible) showStill(joined);
        return joined.pending ?? undefined;
      },
      play: (fromMs) => {
        // A live mount runs on from the moment play starts; a still shows the design at rest.
        joined.seekedAt = null;
        const mount = joined.live ? liveMount(joined) : null;
        if (mount) {
          mount.setFrame(designShaderLayerAt(joined.source.layer, fromMs).frame);
          mount.setSpeed(joined.source.layer.speed);
        } else schedule();
      },
      rest: () => {
        joined.seekedAt = null;
        applyLiveMotion(joined);
        schedule();
      },
    });
    entries.set(element, entry);
    if (mode === "live") {
      ensureObservers();
      observer!.observe(element);
    }
  } else if (entry.surface.parentNode !== element) element.replaceChildren(entry.surface);
  entry.source = source;
  entry.mode = mode;
  entry.ratio = ratio;
  schedule();
}

/** The inspector's live preview: redraws a shader element with another spec, unsaved. */
export function previewDesignShader(element: HTMLElement, layer: DesignShaderLayer): void {
  const entry = entries.get(element);
  if (entry) syncDesignShader(element, { ...entry.source, layer }, entry.mode, entry.ratio);
}

/** Paints a precomputed still (exports): no WebGL, no observers. */
export function paintDesignShaderStill(element: HTMLElement, url: string): void {
  const surface = element.ownerDocument.createElement("div");
  surface.setAttribute(SURFACE_ATTRIBUTE, "");
  surface.setAttribute("style", `background-image:url("${url}")`);
  element.replaceChildren(surface);
}

/** Frees a shader element's WebGL context, still frame and observers. */
export function releaseDesignShader(element: HTMLElement): void {
  const entry = entries.get(element);
  if (!entry) return;
  entries.delete(element);
  entry.leaveMotion();
  observer?.unobserve(element);
  stopLive(entry);
  dropStill(entry);
}

/** Resolves once every still frame under `root` has painted (or failed to). */
export async function designShaderStillsSettled(root: ParentNode): Promise<void> {
  // The scheduler runs on a microtask; its still renders start there.
  await Promise.resolve();
  await Promise.resolve();
  const pending = [...entries.values()].flatMap((entry) =>
    entry.pending && root.contains(entry.element) ? [entry.pending] : [],
  );
  await Promise.all(pending);
}

/** The still frame a shader element shows, as rendered (exports turn it into a data URL). */
export const designShaderStillBlob = (element: HTMLElement): Blob | null =>
  entries.get(element)?.still?.blob ?? null;

/**
 * Base CSS for shader layers and their surface. Frames live in shadow roots, which the
 * package's own document stylesheet does not reach, so its canvas rules are repeated here.
 */
export const DESIGN_SHADER_CSS = `:where(matter-shader){display:block;position:relative;overflow:hidden;}[${SURFACE_ATTRIBUTE}]{position:absolute;inset:0;pointer-events:none;border-radius:inherit;background-size:100% 100%;background-repeat:no-repeat;}[${SURFACE_ATTRIBUTE}] [data-paper-shader]{isolation:isolate;}[${SURFACE_ATTRIBUTE}] [data-paper-shader]>canvas{contain:strict;display:block;position:absolute;inset:0;z-index:-1;width:100%;height:100%;border-radius:inherit;}`;
