// Motion in a design's model: keyframes names, animation values and hover styles, read the same
// way by the server's sanitizer, write notices and code export. Pure, no DOM.

import {
  DESIGN_FRAME_MAX_KEYFRAMES,
  type DesignFrame,
  type DesignKeyframes,
  type DesignLayer,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredStyles } from "./designCanvasLayers.ts";

/** A layer's style while the pointer is over it. */
export const DESIGN_HOVER_STYLE_ATTRIBUTE = "data-hover-style";
/** A layer's style while the pointer is over its nearest `data-hover-group` ancestor. */
export const DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE = "data-group-hover-style";
/** Marks the layer whose hover drives its descendants' `data-group-hover-style`. */
export const DESIGN_HOVER_GROUP_ATTRIBUTE = "data-hover-group";
/** The layer attributes that hold declarations, as `style` does. */
export const DESIGN_HOVER_STYLE_ATTRIBUTES = [
  DESIGN_HOVER_STYLE_ATTRIBUTE,
  DESIGN_GROUP_HOVER_STYLE_ATTRIBUTE,
] as const;

/** Words an `animation` value uses for itself; a keyframes rule may not take one as its name. */
const ANIMATION_KEYWORDS = new Set(
  "none initial inherit unset revert revert-layer default auto ease ease-in ease-out ease-in-out linear step-start step-end infinite normal reverse alternate alternate-reverse forwards backwards both running paused".split(
    " ",
  ),
);

/** Whether `name` can name a keyframes rule without reading as another part of `animation`. */
export const isDesignKeyframesName = (name: string) =>
  /^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(name) && !ANIMATION_KEYWORDS.has(name.toLowerCase());

/** Splits at top-level commas and spaces: `a 1s cubic-bezier(0, 0, 1, 1), b` → items of words. */
function listOfWords(value: string): string[][] {
  const items: string[][] = [[]];
  let depth = 0;
  let word = "";
  const push = () => {
    if (word) items.at(-1)!.push(word);
    word = "";
  };
  for (const char of value) {
    if (char === "(") depth++;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && char === ",") {
      push();
      items.push([]);
    } else if (depth === 0 && /\s/.test(char)) push();
    else word += char;
  }
  push();
  return items;
}

const TIME = /^-?(?:\d+\.?\d*|\.\d+)(?:ms|s)$/i;
const timeMs = (word: string) => (/ms$/i.test(word) ? parseFloat(word) : parseFloat(word) * 1000);

export type DesignAnimationUse = { name: string; durationMs: number };

/**
 * The animations a layer's declared styles run: each keyframes name with its duration (0 when
 * none is given). `animation-name` and `animation-duration` win over the shorthand, as they
 * would when declared after it.
 */
export function designAnimations(styles: ReadonlyMap<string, string>): DesignAnimationUse[] {
  const clean = (value: string | undefined) => value?.replace(/!important/i, "").trim();
  const shorthand = clean(styles.get("animation"));
  const uses: DesignAnimationUse[] = shorthand
    ? listOfWords(shorthand).map((words) => {
        const times = words.filter((word) => TIME.test(word));
        const name =
          words.find(
            (word) =>
              !TIME.test(word) &&
              !/^[\d.]+$/.test(word) &&
              !word.includes("(") &&
              !ANIMATION_KEYWORDS.has(word.toLowerCase()),
          ) ?? "none";
        return { name, durationMs: times[0] ? timeMs(times[0]) : 0 };
      })
    : [];
  const names = clean(styles.get("animation-name"));
  if (names)
    listOfWords(names).forEach(([name = "none"], index) => {
      uses[index] = { name, durationMs: uses[index]?.durationMs ?? 0 };
    });
  const durations = clean(styles.get("animation-duration"));
  if (durations) {
    const list = listOfWords(durations).map(([word = "0s"]) =>
      TIME.test(word) ? timeMs(word) : 0,
    );
    uses.forEach((use, index) => {
      use.durationMs = list[index % list.length] ?? 0;
    });
  }
  return uses.filter((use) => use.name !== "none" && !use.name.startsWith("var("));
}

/** Whether declared styles start a transition that could play. */
export function designHasTransition(styles: ReadonlyMap<string, string>): boolean {
  const value = (styles.get("transition") ?? styles.get("transition-duration") ?? "").trim();
  if (!value || /^(?:none|0m?s|initial|unset)$/i.test(value)) return false;
  return listOfWords(value).some((words) =>
    words.some((word) => TIME.test(word) && timeMs(word) > 0),
  );
}

/** Keyframes names the frame's style and the given layers' styles run. */
export function designKeyframesUsedBy(
  frame: Pick<DesignFrame, "style">,
  layers: Iterable<DesignLayer>,
): Set<string> {
  const used = new Set<string>();
  const add = (style: string | undefined) => {
    for (const use of designAnimations(declaredStyles(style ?? ""))) used.add(use.name);
  };
  add(frame.style);
  for (const node of layers) if (node.type === "element") add(node.attributes.style);
  return used;
}

/** Keyframes rules as CSS text (values as stored, already sanitized). */
export function designKeyframesCss(keyframes: readonly DesignKeyframes[]): string {
  return keyframes
    .map(
      (rule) =>
        `@keyframes ${rule.name} {\n${rule.steps
          .map((step) => `  ${step.offsets.replaceAll(",", ", ")} { ${step.style} }`)
          .join("\n")}\n}`,
    )
    .join("\n");
}

/** Replaces or adds keyframes rules by name, keeping the order they were first added in. */
export function mergeDesignKeyframes(
  current: readonly DesignKeyframes[],
  added: readonly DesignKeyframes[],
  removed: readonly string[] = [],
): DesignKeyframes[] {
  const byName = new Map(current.map((rule) => [rule.name, rule]));
  for (const name of removed) byName.delete(name);
  for (const rule of added) byName.set(rule.name, rule);
  return [...byName.values()];
}

/**
 * Layers copied from another frame (an instance, an `<x-clone>`) bring the keyframes they run
 * from that frame, as names are each frame's own. A rule the frame already has by that name
 * wins; past the frame's limit the rest stay out (and show under `ignoredStyles`).
 */
export function carryDesignKeyframes<Frame extends Pick<DesignFrame, "keyframes">>(
  frame: Frame,
  layers: Iterable<DesignLayer>,
  source: readonly DesignKeyframes[] | undefined,
): Frame {
  if (!source?.length) return frame;
  const current = frame.keyframes ?? [];
  const have = new Set(current.map((rule) => rule.name));
  const used = designKeyframesUsedBy({}, layers);
  const carried = source.filter((rule) => used.has(rule.name) && !have.has(rule.name));
  const room = DESIGN_FRAME_MAX_KEYFRAMES - current.length;
  if (carried.length === 0 || room <= 0) return frame;
  return { ...frame, keyframes: [...current, ...carried.slice(0, room)] };
}
