import type { CanvasComponent, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { declaredStyles } from "./designCanvasLayers.ts";
import {
  designBreakpointStyleAttribute,
  designBreakpointWidthOfAttribute,
} from "./designCanvasBreakpoints.ts";
import { carryDesignKeyframes } from "./designCanvasMotion.ts";
import { designTextBlockKind } from "./designCanvasText.ts";

/**
 * Instances are ordinary layers: the root names its component in `data-instance-of`, each element
 * the main layer it copies in `data-instance-key`. Overrides are never stored; they are whatever
 * an instance differs from its main in (see matter/CONTEXT.md, Matter Design components).
 */
export const DESIGN_INSTANCE_OF_ATTRIBUTE = "data-instance-of";
export const DESIGN_INSTANCE_KEY_ATTRIBUTE = "data-instance-key";

type Nodes = ReadonlyMap<string, DesignLayer>;
type Element = Extract<DesignLayer, { type: "element" }>;
/** A subtree to read: the whole frame's nodes and the root to start from. */
export type DesignLayerUnit = { nodes: Nodes; rootId: string };

/** Where an instance sits in its parent: these stay the instance's own and are not overrides. */
const PLACEMENT =
  /^(?:position|top|right|bottom|left|inset(?:-.+)?|margin(?:-.+)?|z-index|grid-(?:area|column|row)(?:-.+)?|align-self|justify-self|place-self|order|flex|flex-grow|flex-shrink|flex-basis)$/;
const NOT_COMPARED = new Set([
  "style",
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  DESIGN_INSTANCE_KEY_ATTRIBUTE,
]);
const MAX_SWAP_DEPTH = 16;

export type DesignInstanceOverride =
  /** The `index`th text child (counting text children only) of the main layer `key`. */
  | { kind: "text"; key: string; index: number; text: string }
  /** With `breakpoint`, a property of the layer's override at that width (`data-bp-style-<width>`). */
  | {
      kind: "style";
      key: string;
      property: string;
      value: string | null;
      breakpoint?: number;
    }
  | { kind: "attribute"; key: string; name: string; value: string | null }
  /** The layer's children were replaced (rich text, added or removed layers): kept as they are. */
  | { kind: "content"; key: string }
  /** The nested instance `key` now shows another component. */
  | { kind: "swap"; key: string; componentId: string };

/** A stable name for one override, as `reset` takes it. */
export function designInstanceOverrideId(override: DesignInstanceOverride): string {
  switch (override.kind) {
    case "text":
      return `text:${override.key}:${override.index}`;
    case "style":
      return override.breakpoint === undefined
        ? `style:${override.key}:${override.property}`
        : `style:${override.key}@${override.breakpoint}:${override.property}`;
    case "attribute":
      return `attribute:${override.key}:${override.name}`;
    default:
      return `${override.kind}:${override.key}`;
  }
}

const instanceOf = (node: DesignLayer | undefined) =>
  node?.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
const keyOf = (node: DesignLayer | undefined) =>
  node?.type === "element" ? node.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE] : undefined;

/** Whether the instance's child shows another component than the main's child at its place. */
/** The attributes holding a layer's declarations, compared per property: `style` and its breakpoint overrides. */
const isStyleAttribute = (name: string) =>
  name === "style" || designBreakpointWidthOfAttribute(name) !== null;
const styleAttributeOf = (breakpoint: number | undefined) =>
  breakpoint === undefined ? "style" : designBreakpointStyleAttribute(breakpoint);

const isSwapped = (child: DesignLayer, mainChild: DesignLayer) =>
  instanceOf(child) !== undefined && instanceOf(child) !== instanceOf(mainChild);

/** Same children, in order: text for text, and each element the copy of the main's element there. */
function sameShape(instance: Element, main: Element, nodes: Nodes, mainNodes: Nodes): boolean {
  if (instance.children.length !== main.children.length) return false;
  return instance.children.every((id, at) => {
    const child = nodes.get(id);
    const mainChild = mainNodes.get(main.children[at]!);
    if (!child || !mainChild) return false;
    if (child.type === "text" || mainChild.type === "text") return child.type === mainChild.type;
    if (keyOf(child) !== mainChild.id) return false;
    return (
      isSwapped(child, mainChild) || (child.tag === mainChild.tag && !isSwapped(mainChild, child))
    );
  });
}

/** What an instance differs from a main in (see `DesignInstanceOverride`), in tree order. */
export function designInstanceOverrides(
  instance: DesignLayerUnit,
  main: DesignLayerUnit,
): DesignInstanceOverride[] {
  const overrides: DesignInstanceOverride[] = [];
  const visit = (id: string, mainId: string, root: boolean) => {
    const node = instance.nodes.get(id);
    const mainNode = main.nodes.get(mainId);
    if (node?.type !== "element" || mainNode?.type !== "element") return;
    const key = mainNode.id;
    const names = new Set([...Object.keys(mainNode.attributes), ...Object.keys(node.attributes)]);
    for (const name of names) {
      if (NOT_COMPARED.has(name) || isStyleAttribute(name)) continue;
      const value = node.attributes[name];
      if (value !== mainNode.attributes[name])
        overrides.push({ kind: "attribute", key, name, value: value ?? null });
    }
    for (const name of ["style", ...[...names].filter((item) => item !== "style")]) {
      if (!isStyleAttribute(name)) continue;
      const width = designBreakpointWidthOfAttribute(name);
      const styles = declaredStyles(node.attributes[name] ?? "");
      const mainStyles = declaredStyles(mainNode.attributes[name] ?? "");
      for (const property of new Set([...mainStyles.keys(), ...styles.keys()])) {
        if (root && PLACEMENT.test(property)) continue;
        const value = styles.get(property);
        if (value !== mainStyles.get(property))
          overrides.push({
            kind: "style",
            key,
            property,
            value: value ?? null,
            ...(width === null ? {} : { breakpoint: width }),
          });
      }
    }
    if (!sameShape(node, mainNode, instance.nodes, main.nodes)) {
      overrides.push({ kind: "content", key });
      return;
    }
    let textIndex = 0;
    node.children.forEach((childId, at) => {
      const child = instance.nodes.get(childId)!;
      const mainChild = main.nodes.get(mainNode.children[at]!)!;
      if (child.type === "text") {
        if (mainChild.type === "text" && child.text !== mainChild.text)
          overrides.push({ kind: "text", key, index: textIndex, text: child.text });
        textIndex++;
      } else if (isSwapped(child, mainChild))
        overrides.push({ kind: "swap", key: mainChild.id, componentId: instanceOf(child)! });
      else visit(child.id, mainChild.id, false);
    });
  };
  visit(instance.rootId, main.rootId, true);
  return overrides;
}

const serializeStyles = (styles: ReadonlyMap<string, string>) =>
  [...styles].map(([property, value]) => `${property}:${value}`).join(";");

/** Old and current main of a component, for swapped nested instances; null when it has none. */
export type DesignComponentMains = (
  componentId: string,
) => { old: DesignLayerUnit; current: DesignLayerUnit } | null;

export type DesignMaterializeInput = {
  componentId: string;
  /** The main as it is now. */
  main: DesignLayerUnit;
  overrides?: readonly DesignInstanceOverride[];
  /** The instance being refreshed: its layer IDs are kept, and its replaced content as it is. */
  instance?: DesignLayerUnit;
  /** Mains of other components, to refresh swapped nested instances. */
  mains?: DesignComponentMains | undefined;
  newId: () => string;
};

/**
 * The instance the main makes with these overrides: a forest with one root. Without `instance`
 * the copy is fresh (new IDs) and drops the main's placement in its own parent.
 */
export function materializeDesignInstance(
  input: DesignMaterializeInput,
  depth = 0,
): DesignLayerTree {
  const { main, instance, newId } = input;
  const nodes: DesignLayer[] = [];
  const texts = new Map<string, Map<number, string>>();
  /** Per main layer, per style attribute (`style` or a breakpoint override), property → value. */
  const styleOverrides = new Map<string, Map<string, Map<string, string | null>>>();
  const attributeOverrides = new Map<string, Map<string, string | null>>();
  const content = new Set<string>();
  const swaps = new Map<string, string>();
  const at = <V>(map: Map<string, Map<V, string | null>>, key: string) => {
    let entry = map.get(key);
    if (!entry) map.set(key, (entry = new Map()));
    return entry;
  };
  for (const override of input.overrides ?? []) {
    if (override.kind === "text")
      (at(texts, override.key) as Map<number, string>).set(override.index, override.text);
    else if (override.kind === "style") {
      let byAttribute = styleOverrides.get(override.key);
      if (!byAttribute) styleOverrides.set(override.key, (byAttribute = new Map()));
      const name = styleAttributeOf(override.breakpoint);
      let entry = byAttribute.get(name);
      if (!entry) byAttribute.set(name, (entry = new Map()));
      entry.set(override.property, override.value);
    } else if (override.kind === "attribute")
      at(attributeOverrides, override.key).set(override.name, override.value);
    else if (override.kind === "content") content.add(override.key);
    else swaps.set(override.key, override.componentId);
  }
  /** A subtree of the instance as it is (its replaced content, an unknown swap). */
  const keep = (id: string) => {
    const node = instance?.nodes.get(id);
    if (!node) return;
    nodes.push(node);
    if (node.type === "element") node.children.forEach(keep);
  };
  const build = (mainId: string, existingId: string | undefined, root: boolean): string => {
    const mainNode = main.nodes.get(mainId) as Element;
    const existing = existingId === undefined ? undefined : instance?.nodes.get(existingId);
    const current = existing?.type === "element" ? existing : undefined;
    const id = current?.id ?? newId();
    const children: string[] = [];
    const attributes: Record<string, string> = {};
    /** One style attribute as the main writes it, with this instance's overrides and placement. */
    const styleOf = (name: string) => {
      const styles = new Map(declaredStyles(mainNode.attributes[name] ?? ""));
      if (root)
        for (const property of styles.keys()) if (PLACEMENT.test(property)) styles.delete(property);
      const overridden = styleOverrides.get(mainNode.id)?.get(name);
      for (const [property, value] of overridden ?? []) {
        if (value === null) styles.delete(property);
        else styles.set(property, value);
      }
      if (root && current)
        for (const [property, value] of declaredStyles(current.attributes[name] ?? ""))
          if (PLACEMENT.test(property)) styles.set(property, value);
      // An unchanged style keeps its exact text, so a refresh that changes nothing writes nothing.
      const ownStyles = current ? declaredStyles(current.attributes[name] ?? "") : null;
      return ownStyles !== null &&
        ownStyles.size === styles.size &&
        [...styles].every(([property, value]) => ownStyles.get(property) === value)
        ? (current!.attributes[name] ?? "")
        : !root && !overridden
          ? (mainNode.attributes[name] ?? "")
          : serializeStyles(styles);
    };
    const styleNames = new Set(["style"]);
    for (const name of Object.keys(mainNode.attributes))
      if (isStyleAttribute(name)) styleNames.add(name);
    for (const name of styleOverrides.get(mainNode.id)?.keys() ?? []) styleNames.add(name);
    if (root && current)
      for (const name of Object.keys(current.attributes))
        if (isStyleAttribute(name)) styleNames.add(name);
    const styles = new Map([...styleNames].map((name) => [name, styleOf(name)]));
    for (const [name, value] of Object.entries(mainNode.attributes)) {
      if (name === DESIGN_INSTANCE_KEY_ATTRIBUTE || (root && name === DESIGN_INSTANCE_OF_ATTRIBUTE))
        continue;
      if (isStyleAttribute(name)) {
        const style = styles.get(name);
        if (style) attributes[name] = style;
        continue;
      }
      attributes[name] = value;
    }
    for (const [name, style] of styles)
      if (style && attributes[name] === undefined) attributes[name] = style;
    for (const [name, value] of attributeOverrides.get(mainNode.id) ?? []) {
      if (value === null) delete attributes[name];
      else attributes[name] = value;
    }
    if (root) {
      attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] = input.componentId;
      const ownKey = keyOf(current);
      if (ownKey !== undefined) attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE] = ownKey;
    } else attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE] = mainNode.id;
    nodes.push({ id, type: "element", tag: mainNode.tag, attributes, children });
    if (current && content.has(mainNode.id)) {
      for (const child of current.children) {
        keep(child);
        children.push(child);
      }
      return id;
    }
    const own = current?.children.flatMap((child) => instance?.nodes.get(child) ?? []) ?? [];
    const ownTexts = own.filter((child) => child.type === "text");
    const ownElements = new Map(
      own.flatMap((child) => {
        const key = keyOf(child);
        return key === undefined ? [] : [[key, child] as const];
      }),
    );
    let textIndex = 0;
    for (const childId of mainNode.children) {
      const mainChild = main.nodes.get(childId);
      if (!mainChild) continue;
      if (mainChild.type === "text") {
        const text = texts.get(mainNode.id)?.get(textIndex) ?? mainChild.text;
        const textId = ownTexts[textIndex]?.id ?? newId();
        textIndex++;
        nodes.push({ id: textId, type: "text", text });
        children.push(textId);
        continue;
      }
      const ownChild = ownElements.get(mainChild.id);
      const swapTo = swaps.get(mainChild.id);
      if (swapTo !== undefined && ownChild?.type === "element" && instanceOf(ownChild) === swapTo) {
        const target = depth < MAX_SWAP_DEPTH ? input.mains?.(swapTo) : null;
        if (target && instance) {
          const unit = { nodes: instance.nodes, rootId: ownChild.id };
          const refreshed = materializeDesignInstance(
            {
              componentId: swapTo,
              main: target.current,
              overrides: designInstanceOverrides(unit, target.old),
              instance: unit,
              mains: input.mains,
              newId,
            },
            depth + 1,
          );
          nodes.push(...refreshed.nodes);
        } else keep(ownChild.id);
        children.push(ownChild.id);
        continue;
      }
      const matched = ownChild && !isSwapped(ownChild, mainChild) ? ownChild.id : undefined;
      children.push(build(mainChild.id, matched, false));
    }
    return id;
  };
  const rootId = build(main.rootId, instance?.rootId, true);
  return { roots: [rootId], nodes };
}

const sameLayer = (a: DesignLayer, b: DesignLayer) => {
  if (a.type !== b.type || a.id !== b.id) return false;
  if (a.type === "text" || b.type === "text")
    return a.type === "text" && b.type === "text" && a.text === b.text;
  if (a.tag !== b.tag || a.children.length !== b.children.length) return false;
  if (a.children.some((child, index) => child !== b.children[index])) return false;
  const names = Object.keys(a.attributes);
  return (
    names.length === Object.keys(b.attributes).length &&
    names.every((name) => a.attributes[name] === b.attributes[name])
  );
};

const nodeMaps = new WeakMap<DesignFrame, Map<string, DesignLayer>>();
/** A frame's layers by ID, built once per frame object. */
export function designFrameNodes(frame: DesignFrame): Map<string, DesignLayer> {
  let nodes = nodeMaps.get(frame);
  if (!nodes) nodeMaps.set(frame, (nodes = new Map(frame.layers.nodes.map((n) => [n.id, n]))));
  return nodes;
}

/** The frame and its layers holding a component's main, or null while the main is missing. */
export function designComponentMain(
  work: Pick<CanvasWork, "pages">,
  component: Pick<CanvasComponent, "pageId" | "frameId" | "layerId">,
): (DesignLayerUnit & { frame: DesignFrame }) | null {
  const frame = work.pages
    .find((page) => page.id === component.pageId)
    ?.frames.find((item) => item.id === component.frameId);
  if (!frame) return null;
  const nodes = designFrameNodes(frame);
  return nodes.get(component.layerId)?.type === "element"
    ? { nodes, rootId: component.layerId, frame }
    : null;
}

/** Child → parent element ID, for a frame's layers. */
function parentsOf(frame: DesignFrame) {
  const parents = new Map<string, string>();
  for (const node of frame.layers.nodes)
    if (node.type === "element") for (const child of node.children) parents.set(child, node.id);
  return parents;
}

/** Instance roots in a frame that no other instance holds: each one is refreshed on its own. */
export function designTopLevelInstances(frame: DesignFrame): { id: string; componentId: string }[] {
  const nodes = designFrameNodes(frame);
  const parents = parentsOf(frame);
  return frame.layers.nodes.flatMap((node) => {
    const componentId = instanceOf(node);
    if (componentId === undefined) return [];
    for (let parent = parents.get(node.id); parent; parent = parents.get(parent))
      if (instanceOf(nodes.get(parent)) !== undefined) return [];
    return [{ id: node.id, componentId }];
  });
}

/** The nearest instance root holding a layer (the layer itself included), top-level first. */
export function designInstanceRootOf(
  frame: DesignFrame,
  layerId: string,
): { topLevel: string | null; nearest: string | null } {
  const nodes = designFrameNodes(frame);
  const parents = parentsOf(frame);
  let topLevel: string | null = null;
  let nearest: string | null = null;
  for (let id: string | undefined = layerId; id; id = parents.get(id)) {
    if (instanceOf(nodes.get(id)) === undefined) continue;
    nearest ??= id;
    topLevel = id;
  }
  return { topLevel, nearest };
}

/** Every layer ID of a subtree, its root included. */
export function designSubtreeIds(nodes: Nodes, rootId: string): Set<string> {
  const ids = new Set<string>();
  const visit = (id: string) => {
    const node = nodes.get(id);
    if (!node || ids.has(id)) return;
    ids.add(id);
    if (node.type === "element") node.children.forEach(visit);
  };
  visit(rootId);
  return ids;
}

/** Replaces the subtree at `tree`'s root (same ID) in a frame's layers. */
export function replaceDesignSubtree(frame: DesignFrame, tree: DesignLayerTree): DesignFrame {
  const rootId = tree.roots[0]!;
  const old = designSubtreeIds(designFrameNodes(frame), rootId);
  const nodes: DesignLayer[] = [];
  for (const node of frame.layers.nodes) {
    if (!old.has(node.id)) nodes.push(node);
    else if (node.id === rootId) nodes.push(...tree.nodes);
  }
  return { ...frame, layers: { roots: frame.layers.roots, nodes } };
}

/** Whether a refreshed subtree differs from the frame's (semantically, attribute order aside). */
function subtreeChanged(nodes: Nodes, tree: DesignLayerTree): boolean {
  const rootId = tree.roots[0]!;
  const old = designSubtreeIds(nodes, rootId);
  if (old.size !== tree.nodes.length) return true;
  return tree.nodes.some((node) => {
    const previous = nodes.get(node.id);
    return !previous || !old.has(node.id) || !sameLayer(previous, node);
  });
}

/** Components whose main holds an instance of another, so mains refresh before their users. */
function componentOrder(work: Pick<CanvasWork, "pages">, components: readonly CanvasComponent[]) {
  const ids = new Set(components.map((component) => component.id));
  const uses = new Map<string, Set<string>>();
  for (const component of components) {
    const main = designComponentMain(work, component);
    const used = new Set<string>();
    if (main)
      for (const id of designSubtreeIds(main.nodes, main.rootId)) {
        const other = instanceOf(main.nodes.get(id));
        if (other !== undefined && ids.has(other)) used.add(other);
      }
    uses.set(component.id, used);
  }
  const order: string[] = [];
  const state = new Map<string, "visiting" | "done">();
  const cyclic = new Set<string>();
  const visit = (id: string): boolean => {
    const seen = state.get(id);
    if (seen === "done") return !cyclic.has(id);
    if (seen === "visiting") return false;
    state.set(id, "visiting");
    let ok = true;
    for (const other of uses.get(id) ?? []) if (!visit(other)) ok = false;
    state.set(id, "done");
    if (ok) order.push(id);
    else cyclic.add(id);
    return ok;
  };
  for (const component of components) visit(component.id);
  return { order, uses };
}

/** Whether placing an instance of `componentId` inside the main of `hostId` would loop. */
export function designComponentWouldCycle(
  work: Pick<CanvasWork, "pages" | "components">,
  componentId: string,
  hostId: string,
): boolean {
  const { uses } = componentOrder(work, work.components ?? []);
  const seen = new Set<string>();
  const reaches = (from: string): boolean => {
    if (from === hostId) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return [...(uses.get(from) ?? [])].some(reaches);
  };
  return reaches(componentId);
}

/** The component whose main holds a layer of a frame, if any (the main root included). */
export function designMainHolding(
  work: Pick<CanvasWork, "pages" | "components">,
  pageId: string,
  frame: DesignFrame,
  layerId: string,
): CanvasComponent | undefined {
  const parents = parentsOf(frame);
  const mains = (work.components ?? []).filter(
    (component) => component.pageId === pageId && component.frameId === frame.id,
  );
  if (mains.length === 0) return undefined;
  for (let id: string | undefined = layerId; id; id = parents.get(id)) {
    const found = mains.find((component) => component.layerId === id);
    if (found) return found;
  }
  return undefined;
}

/**
 * Refreshes every instance after a change: each top-level instance keeps what it differs from
 * its main as it was `before` and takes the rest from its main now. Instances of a component
 * whose main did not change are refreshed only in frames the change touched. Frames it changes
 * get a new revision (once per change); `changed` lists them.
 */
export function syncDesignComponents(
  before: Pick<CanvasWork, "pages"> | null,
  after: CanvasWork,
  newId: () => string,
): { work: CanvasWork; changed: DesignFrame[] } {
  const components = after.components ?? [];
  if (components.length === 0) return { work: after, changed: [] };
  let pages = after.pages;
  const beforeFrames = new Map<string, DesignFrame>(
    (before?.pages ?? []).flatMap((page) =>
      page.frames.map((frame) => [`${page.id}/${frame.id}`, frame] as const),
    ),
  );
  const byId = new Map(components.map((component) => [component.id, component]));
  const mains: DesignComponentMains = (componentId) => {
    const component = byId.get(componentId);
    if (!component) return null;
    const current = designComponentMain({ pages }, component);
    if (!current) return null;
    return { old: (before && designComponentMain(before, component)) ?? current, current };
  };
  const changed = new Map<string, DesignFrame>();
  const { order } = componentOrder(after, components);
  for (const componentId of order) {
    const component = byId.get(componentId)!;
    const pair = mains(componentId);
    if (!pair) continue;
    const mainSubtree = designSubtreeIds(pair.current.nodes, pair.current.rootId);
    const mainChanged = !sameSubtree(pair.old, pair.current);
    const mainKeyframes = designComponentMain({ pages }, component)?.frame.keyframes;
    let workChanged = false;
    const nextPages = pages.map((page) => {
      let pageChanged = false;
      const frames = page.frames.map((frame) => {
        const key = `${page.id}/${frame.id}`;
        if (!mainChanged && beforeFrames.get(key) === frame) return frame;
        let next = frame;
        for (const { id, componentId: of } of designTopLevelInstances(frame)) {
          if (of !== componentId) continue;
          // An instance inside its own main would loop; it stays as it is.
          if (page.id === component.pageId && frame.id === component.frameId && mainSubtree.has(id))
            continue;
          const instance = { nodes: designFrameNodes(next), rootId: id };
          const refreshed = materializeDesignInstance({
            componentId,
            main: pair.current,
            overrides: designInstanceOverrides(instance, pair.old),
            instance,
            mains,
            newId,
          });
          if (subtreeChanged(instance.nodes, refreshed))
            next = replaceDesignSubtree(next, refreshed);
          if (page.id !== component.pageId || frame.id !== component.frameId)
            next = carryDesignKeyframes(next, refreshed.nodes, mainKeyframes);
        }
        if (next === frame) return frame;
        const previous = beforeFrames.get(key);
        if (!changed.has(key) && previous?.revision === frame.revision)
          next = { ...next, revision: frame.revision + 1 };
        changed.set(key, next);
        pageChanged = true;
        return next;
      });
      if (!pageChanged) return page;
      workChanged = true;
      return { ...page, frames };
    });
    if (workChanged) pages = nextPages;
  }
  return {
    work: pages === after.pages ? after : { ...after, pages },
    changed: [...changed.values()],
  };
}

function sameSubtree(a: DesignLayerUnit, b: DesignLayerUnit): boolean {
  if (a.nodes === b.nodes && a.rootId === b.rootId) return true;
  const visit = (x: string, y: string): boolean => {
    const left = a.nodes.get(x);
    const right = b.nodes.get(y);
    if (!left || !right || left.type !== right.type) return false;
    if (left.type === "text" || right.type === "text")
      return left.type === "text" && right.type === "text" && left.text === right.text;
    if (left.tag !== right.tag || left.children.length !== right.children.length) return false;
    const names = Object.keys(left.attributes);
    if (
      names.length !== Object.keys(right.attributes).length ||
      names.some((name) => left.attributes[name] !== right.attributes[name])
    )
      return false;
    return left.children.every((child, index) => visit(child, right.children[index]!));
  };
  return visit(a.rootId, b.rootId);
}

const PROP_NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
const MAX_TEXT_PROPS = 20;

/**
 * Text properties a new component gets when none are given: each element of the main that
 * holds text, named after its layer name (`data-name`) when that is a valid name, else `label`
 * for the first and `text2`, `text3`… for the rest.
 */
export function designComponentTextProps(main: DesignLayerUnit): Record<string, string> {
  const props: Record<string, string> = {};
  let unnamed = 0;
  const visit = (id: string) => {
    if (Object.keys(props).length >= MAX_TEXT_PROPS) return;
    const node = main.nodes.get(id);
    if (node?.type !== "element") return;
    const kind = designTextBlockKind(main.nodes, id);
    const hasText =
      kind !== null &&
      node.children.some((child) => {
        const layer = main.nodes.get(child);
        return layer?.type === "text" ? layer.text.trim() !== "" : layer !== undefined;
      });
    if (hasText) {
      const named = node.attributes["data-name"]
        ?.trim()
        .replace(/[^a-zA-Z0-9]+(.)?/g, (_, next: string | undefined) => (next ?? "").toUpperCase())
        .replace(/^[^a-zA-Z]+/, "");
      const name =
        named && PROP_NAME.test(named) && !(named in props)
          ? named[0]!.toLowerCase() + named.slice(1)
          : ++unnamed === 1 && !("label" in props)
            ? "label"
            : `text${unnamed}`;
      if (!(name in props)) props[name] = id;
      return;
    }
    node.children.forEach(visit);
  };
  visit(main.rootId);
  return props;
}

/** Sets one element of a fresh instance to a single text (an instance's text property). */
export function setDesignInstanceText(
  tree: DesignLayerTree,
  /** The main layer whose copy takes the text (the main's root for the instance root). */
  key: string,
  mainRootId: string,
  text: string,
  newId: () => string,
): DesignLayerTree {
  const target =
    key === mainRootId
      ? tree.nodes.find((node) => node.id === tree.roots[0])
      : tree.nodes.find((node) => node.type === "element" && keyOf(node) === key);
  if (target?.type !== "element") return tree;
  const removed = new Set<string>();
  const nodes = new Map(tree.nodes.map((node) => [node.id, node]));
  const drop = (id: string) => {
    removed.add(id);
    const node = nodes.get(id);
    if (node?.type === "element") node.children.forEach(drop);
  };
  const keptText = target.children.find((id) => nodes.get(id)?.type === "text");
  for (const child of target.children) if (child !== keptText) drop(child);
  const textId = keptText ?? newId();
  const result: DesignLayer[] = [];
  for (const node of tree.nodes) {
    if (removed.has(node.id)) continue;
    if (node.id === target.id) {
      result.push({ ...node, children: [textId] } as DesignLayer);
      if (!keptText) result.push({ id: textId, type: "text", text });
    } else if (node.id === keptText) result.push({ id: textId, type: "text", text });
    else result.push(node);
  }
  return { roots: tree.roots, nodes: result };
}

/** A component's label: its name, with its variant (`Button · size=sm, state=hover`). */
export function designComponentLabel(component: Pick<CanvasComponent, "name" | "variant">): string {
  const variant = Object.entries(component.variant ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(", ");
  return variant ? `${component.name} · ${variant}` : component.name;
}

/**
 * The component an `<x-instance component="…" props='…'>` names: by ID or name (any case); in a
 * set, the member whose variant matches the props naming its properties. The other props are
 * text properties; `unknown` lists props neither.
 */
export function resolveDesignComponent(
  components: readonly CanvasComponent[],
  nameOrId: string,
  props: Readonly<Record<string, string>>,
):
  | { component: CanvasComponent; text: Record<string, string>; unknown: string[] }
  | { error: string } {
  const wanted = nameOrId.trim().toLowerCase();
  const byId = components.find((component) => component.id === nameOrId.trim());
  const members = byId
    ? [byId]
    : components.filter((component) => component.name.toLowerCase() === wanted);
  if (members.length === 0) {
    const names = [...new Set(components.map((component) => component.name))];
    return {
      error: `No component named "${nameOrId}". ${names.length > 0 ? `This work has: ${names.slice(0, 20).join(", ")}.` : "This work has no components yet; create one with design_create_component."}`,
    };
  }
  const variantKeys = new Set(members.flatMap((member) => Object.keys(member.variant ?? {})));
  const asked = Object.entries(props).filter(([key]) => variantKeys.has(key));
  const matching = members.filter((member) =>
    asked.every(([key, value]) => member.variant?.[key]?.toLowerCase() === value.toLowerCase()),
  );
  // Unnamed properties take the set's first member's value.
  const component = matching[0];
  if (!component)
    return {
      error: `No variant of ${members[0]!.name} has ${asked.map(([key, value]) => `${key}=${value}`).join(", ")}. Variants: ${members.map((member) => designComponentLabel(member)).join("; ")}.`,
    };
  const text: Record<string, string> = {};
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(props)) {
    if (variantKeys.has(key)) continue;
    if (component.textProps && key in component.textProps) text[key] = value;
    else unknown.push(key);
  }
  return { component, text, unknown };
}
