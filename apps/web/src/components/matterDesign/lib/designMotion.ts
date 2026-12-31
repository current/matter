import type {
  DesignKeyframes,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";

/**
 * A rendered frame root rests by default (no motion attribute): the frame stylesheet turns
 * animations and transitions off, so an idle canvas never repaints. `seek` holds one moment
 * (review, screenshots, export), `play` runs on the document timeline.
 */
export const DESIGN_MOTION_ATTRIBUTE = "data-matter-motion";
/** On a frame root: hover styles and transitions preview (the editor's toggle). */
export const DESIGN_HOVER_PREVIEW_ATTRIBUTE = "data-matter-hover-preview";
/** The previewed hover chain: the layer under the pointer and its ancestors. */
export const DESIGN_HOVERED_ATTRIBUTE = "data-matter-hovered";
/** A layer's style while the pointer is over it. */
export const DESIGN_HOVER_STYLE_ATTRIBUTE = "data-hover-style";
/** A layer's style while the pointer is over its nearest `data-hover-group` ancestor. */
export const DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE = "data-group-hover-style";
const DESIGN_HOVER_GROUP_ATTRIBUTE = "data-hover-group";

/** Frame stylesheet rules for motion; `:host>div` is the frame root (exports rewrite it). */
export const DESIGN_MOTION_BASE_CSS = [
  `:host>div:not([${DESIGN_MOTION_ATTRIBUTE}]),:host>div:not([${DESIGN_MOTION_ATTRIBUTE}]) *{animation:none!important;}`,
  `:host>div:not([${DESIGN_HOVER_PREVIEW_ATTRIBUTE}]),:host>div:not([${DESIGN_HOVER_PREVIEW_ATTRIBUTE}]) *{transition:none!important;}`,
  `:host>div[${DESIGN_MOTION_ATTRIBUTE}=seek],:host>div[${DESIGN_MOTION_ATTRIBUTE}=seek] *{animation-play-state:paused!important;}`,
  `@media (prefers-reduced-motion:reduce){:host>div,:host>div *{transition:none!important;}}`,
].join("");

/** Properties whose `!important` is dropped, so rest and seek always win over a layer's style. */
export const isDesignMotionProperty = (property: string) =>
  property.startsWith("animation") || property.startsWith("transition");

let nextScope = 0;
/** A prefix unique to one renderer, so keyframes of two frames never share a name. */
export const newDesignMotionScope = () => `mk${(nextScope++).toString(36)}`;

/** Splits a CSS list at top-level commas. */
function splitList(value: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index++) {
    const char = value[index];
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

/** Points `animation-name` (or a whole `animation`) at the frame's scoped keyframes names. */
export function scopeAnimationValue(
  property: string,
  value: string,
  names: ReadonlyMap<string, string>,
): string {
  if (names.size === 0) return value;
  if (property === "animation-name")
    return splitList(value)
      .map((name) => names.get(name) ?? name)
      .join(", ");
  if (property === "animation")
    return value.replace(/(?<![\w-])[a-zA-Z_][\w-]*(?![\w-])/g, (word) => names.get(word) ?? word);
  return value;
}

/** Sanitized declarations of one style, as the renderer applies them. */
export type DesignStyleSanitizer = (
  style: string,
) => Array<[property: string, value: string, priority: string]>;

/**
 * The frame's motion stylesheet text: its keyframes under scoped names and, when `hover` is on,
 * hover rules for layers that declare them. Built through the CSSOM, so a value can never close
 * its rule and add another; the text is the browser's own serialization.
 */
export function designMotionCss(
  input: {
    keyframes: readonly DesignKeyframes[];
    names: ReadonlyMap<string, string>;
    layers: DesignLayerTree | null;
    layerAttribute: string;
  },
  sanitize: DesignStyleSanitizer,
): string {
  if (input.keyframes.length === 0 && !input.layers) return "";
  const sheet = new CSSStyleSheet();
  for (const keyframes of input.keyframes) {
    const scoped = input.names.get(keyframes.name);
    if (!scoped) continue;
    const rule = sheet.cssRules[
      sheet.insertRule(`@keyframes ${CSS.escape(scoped)}{}`, sheet.cssRules.length)
    ] as CSSKeyframesRule;
    for (const step of keyframes.steps) {
      if (!/^[\d.%,]+$/.test(step.offsets)) continue;
      try {
        rule.appendRule(`${step.offsets}{}`);
      } catch {
        continue;
      }
      const frame = rule.cssRules[rule.cssRules.length - 1] as CSSKeyframeRule;
      for (const [property, value] of sanitize(step.style))
        if (!isDesignMotionProperty(property) || property === "animation-timing-function")
          frame.style.setProperty(property, value);
    }
  }
  if (input.layers) {
    const hovered = `:is(:hover,[${DESIGN_HOVERED_ATTRIBUTE}])`;
    const scope = `[${DESIGN_HOVER_PREVIEW_ATTRIBUTE}]`;
    for (const node of input.layers.nodes) {
      if (node.type !== "element") continue;
      const layer = `[${input.layerAttribute}="${CSS.escape(node.id)}"]`;
      const rules: Array<[selector: string, style: string | undefined]> = [
        [`${scope} ${layer}${hovered}`, node.attributes[DESIGN_HOVER_STYLE_ATTRIBUTE]],
        [
          `${scope} [${DESIGN_HOVER_GROUP_ATTRIBUTE}]${hovered} ${layer}`,
          node.attributes[DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE],
        ],
      ];
      for (const [selector, style] of rules) {
        if (!style?.trim()) continue;
        const rule = sheet.cssRules[
          sheet.insertRule(`${selector}{}`, sheet.cssRules.length)
        ] as CSSStyleRule;
        for (const [property, value] of sanitize(style))
          if (!isDesignMotionProperty(property))
            rule.style.setProperty(property, value, "important");
      }
    }
  }
  return [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
}

/** Something on a frame that moves without CSS (a shader layer), told what time to show. */
export type DesignMotionParticipant = {
  seek: (timeMs: number) => void | Promise<void>;
  play?: (fromMs: number) => void;
  rest?: () => void;
};
const participants = new WeakMap<Element, DesignMotionParticipant>();

/** Joins `element` to its frame's motion; returns the leave function. */
export function joinDesignMotion(element: Element, participant: DesignMotionParticipant) {
  participants.set(element, participant);
  return () => {
    if (participants.get(element) === participant) participants.delete(element);
  };
}

function participantsIn(root: HTMLElement): DesignMotionParticipant[] {
  const found: DesignMotionParticipant[] = [];
  for (const element of [root, ...root.querySelectorAll("*")]) {
    const participant = participants.get(element);
    if (participant) found.push(participant);
  }
  return found;
}

const parseTime = (value: string) => {
  const match = /^(-?[\d.]+)(ms|s)$/.exec(value.trim());
  return match ? Number(match[1]) * (match[2] === "s" ? 1000 : 1) : 0;
};

/**
 * A detached tree (an export) has no animations to pause yet: each one is written to start
 * paused, `timeMs` in, by a negative delay.
 */
export function seekDetachedDesignMotion(root: HTMLElement, timeMs: number) {
  root.setAttribute(DESIGN_MOTION_ATTRIBUTE, "seek");
  for (const element of [root, ...root.querySelectorAll<HTMLElement | SVGElement>("*")]) {
    const style = (element as HTMLElement).style;
    if (!style?.animationName || style.animationName === "none") continue;
    const count = splitList(style.animationName).length;
    const delays = splitList(style.animationDelay || "0s");
    const shifted = Array.from(
      { length: count },
      (_, index) => `${parseTime(delays[index % delays.length]!) - timeMs}ms`,
    );
    style.setProperty("animation-delay", shifted.join(", "));
    style.setProperty("animation-play-state", "paused");
  }
}

/**
 * Shows the frame's motion at `timeMs`, paused: live animations are set through the Web
 * Animations API; a detached tree (an export) starts each animation paused that far in.
 */
export async function seekDesignMotion(root: HTMLElement, timeMs: number): Promise<void> {
  root.setAttribute(DESIGN_MOTION_ATTRIBUTE, "seek");
  if (root.isConnected)
    for (const animation of root.getAnimations({ subtree: true })) {
      animation.pause();
      animation.currentTime = timeMs;
    }
  else seekDetachedDesignMotion(root, timeMs);
  await Promise.all(participantsIn(root).map((participant) => participant.seek(timeMs)));
}

/** Runs the frame's motion on the document timeline from `fromMs`. */
export function playDesignMotion(root: HTMLElement, fromMs = 0): void {
  root.setAttribute(DESIGN_MOTION_ATTRIBUTE, "play");
  for (const animation of root.getAnimations({ subtree: true })) {
    animation.currentTime = fromMs;
    animation.play();
  }
  for (const participant of participantsIn(root)) participant.play?.(fromMs);
}

/** Back to the still design: no animation exists, nothing repaints. */
export function restDesignMotion(root: HTMLElement): void {
  if (!root.hasAttribute(DESIGN_MOTION_ATTRIBUTE)) return;
  root.removeAttribute(DESIGN_MOTION_ATTRIBUTE);
  for (const participant of participantsIn(root)) participant.rest?.();
}

/**
 * How long the frame's motion runs, in ms: the latest end of its animations, a looping one
 * counted once. Zero when nothing animates. Needs a connected root in `seek` or `play`.
 */
export function designMotionLength(root: HTMLElement): number {
  let end = 0;
  for (const animation of root.getAnimations({ subtree: true })) {
    const timing = animation.effect?.getTiming();
    if (!timing) continue;
    const duration = typeof timing.duration === "number" ? timing.duration : 0;
    const iterations = Number.isFinite(timing.iterations ?? 1) ? (timing.iterations ?? 1) : 1;
    end = Math.max(
      end,
      (timing.delay ?? 0) + duration * Math.max(1, iterations) + (timing.endDelay ?? 0),
    );
  }
  return Math.round(end);
}

/**
 * The frame's motion length (see `designMotionLength`) and whether any animation loops forever,
 * from any mode: a resting root is switched to seek only for the measurement, with no paint in
 * between, and left at rest.
 */
export function measureDesignMotion(root: HTMLElement): { length: number; loops: boolean } {
  const resting = !root.hasAttribute(DESIGN_MOTION_ATTRIBUTE);
  if (resting) root.setAttribute(DESIGN_MOTION_ATTRIBUTE, "seek");
  try {
    return {
      length: designMotionLength(root),
      loops: root
        .getAnimations({ subtree: true })
        .some((animation) => animation.effect?.getTiming().iterations === Infinity),
    };
  } finally {
    if (resting) root.removeAttribute(DESIGN_MOTION_ATTRIBUTE);
  }
}

/** Whether any layer or the frame declares an animation (no DOM needed). */
export function designFrameHasMotion(frame: {
  layers: DesignLayerTree;
  style?: string | undefined;
  keyframes?: readonly DesignKeyframes[] | undefined;
}): boolean {
  if (!frame.keyframes?.length) return false;
  const animates = (style: string | undefined) => !!style && /(?:^|;)\s*animation/i.test(style);
  return (
    animates(frame.style) ||
    frame.layers.nodes.some((node) => node.type === "element" && animates(node.attributes.style))
  );
}

/** Whether a layer declares a hover or group-hover style. */
export const designLayerHasHover = (node: DesignLayerTree["nodes"][number]) =>
  node.type === "element" &&
  (DESIGN_HOVER_STYLE_ATTRIBUTE in node.attributes ||
    DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE in node.attributes);

/** Whether the user asked the system for reduced motion. */
export const prefersReducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
