import {
  CANVAS_MAX_COMPONENTS,
  type CanvasComponent,
  type CanvasComponentChangeInput,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_KEY_ATTRIBUTE,
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentLabel,
  designComponentMain,
  designComponentTextProps,
  designComponentWouldCycle,
  designFrameNodes,
  designInstanceOverrideId,
  designInstanceOverrides,
  designInstanceRootOf,
  designMainHolding,
  designSubtreeIds,
  designTopLevelInstances,
  materializeDesignInstance,
  replaceDesignSubtree,
  resolveDesignComponent,
  setDesignInstanceText,
} from "@t3tools/shared/matterDesign/designCanvasComponents";

type Operation = CanvasComponentChangeInput["operation"];
type Element = Extract<DesignLayer, { type: "element" }>;

const sameVariant = (a: CanvasComponent["variant"], b: CanvasComponent["variant"]) => {
  const left = Object.entries(a ?? {});
  return (
    left.length === Object.keys(b ?? {}).length &&
    left.every(([key, value]) => b?.[key]?.toLowerCase() === value.toLowerCase())
  );
};

/** A name and variant no other component has; a set's members all carry a variant. */
function checkIdentity(
  components: readonly CanvasComponent[],
  self: string,
  name: string,
  variant: CanvasComponent["variant"],
) {
  const members = components.filter(
    (component) => component.id !== self && component.name.toLowerCase() === name.toLowerCase(),
  );
  if (members.length === 0) return;
  if (!variant || Object.keys(variant).length === 0)
    throw new Error(
      `A component named ${name} already exists; give this one a variant (e.g. state=hover) to add it to that set, or another name.`,
    );
  const plain = members.find(
    (member) => !member.variant || Object.keys(member.variant).length === 0,
  );
  if (plain)
    throw new Error(
      `${name} exists without a variant; give it one first (update its variant), then add variants beside it.`,
    );
  const twin = members.find((member) => sameVariant(member.variant, variant));
  if (twin) throw new Error(`${designComponentLabel(twin)} already exists.`);
}

function locate(work: CanvasWork, target: { pageId: string; frameId: string; layerId: string }) {
  const page = work.pages.find((item) => item.id === target.pageId);
  if (!page) throw new Error("Canvas page not found.");
  const frame = page.frames.find((item) => item.id === target.frameId);
  if (!frame) throw new Error("Canvas view not found.");
  const node = designFrameNodes(frame).get(target.layerId);
  if (!node) throw new Error(`Layer not found: ${target.layerId}.`);
  return { page, frame, node };
}

const withFrame = (work: CanvasWork, pageId: string, frame: DesignFrame): CanvasWork => ({
  ...work,
  pages: work.pages.map((page) =>
    page.id === pageId
      ? { ...page, frames: page.frames.map((item) => (item.id === frame.id ? frame : item)) }
      : page,
  ),
});

const bumped = (frame: DesignFrame, layers: DesignFrame["layers"]): DesignFrame => ({
  ...frame,
  layers,
  revision: frame.revision + 1,
});

const withoutAttributes = (node: Element, names: readonly string[]): Element => {
  if (!names.some((name) => name in node.attributes)) return node;
  const attributes = { ...node.attributes };
  for (const name of names) delete attributes[name];
  return { ...node, attributes };
};

/**
 * Turns the instance at `rootId` into plain layers. Nested instances inside it stay instances
 * of their own components: those that came with the main are re-keyed to their component's
 * main (as the main's copy of them is), swapped ones already are.
 */
function detachDesignInstance(
  work: Pick<CanvasWork, "pages" | "components">,
  frame: DesignFrame,
  rootId: string,
): DesignFrame {
  const nodes = designFrameNodes(frame);
  const root = nodes.get(rootId);
  if (root?.type !== "element") return frame;
  const component = (work.components ?? []).find(
    (item) => item.id === root.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE],
  );
  const main = component ? designComponentMain(work, component) : null;
  const replaced = new Map<string, DesignLayer>();
  const rekey = (id: string) => {
    const node = nodes.get(id);
    if (node?.type !== "element") return;
    const key = node.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE];
    const counterpart = key === undefined ? undefined : main?.nodes.get(key);
    const next =
      counterpart?.type === "element"
        ? counterpart.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE]
        : undefined;
    replaced.set(
      id,
      next === undefined
        ? withoutAttributes(node, [DESIGN_INSTANCE_KEY_ATTRIBUTE])
        : { ...node, attributes: { ...node.attributes, [DESIGN_INSTANCE_KEY_ATTRIBUTE]: next } },
    );
    node.children.forEach(rekey);
  };
  const visit = (id: string, top: boolean) => {
    const node = nodes.get(id);
    if (node?.type !== "element") return;
    const of = node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE];
    if (!top && of !== undefined) {
      const key = node.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE];
      const counterpart = key === undefined ? undefined : main?.nodes.get(key);
      const cameWithMain =
        counterpart?.type === "element" &&
        counterpart.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] === of;
      replaced.set(id, withoutAttributes(node, [DESIGN_INSTANCE_KEY_ATTRIBUTE]));
      if (cameWithMain && main) node.children.forEach(rekey);
      return;
    }
    replaced.set(
      id,
      withoutAttributes(node, [
        DESIGN_INSTANCE_KEY_ATTRIBUTE,
        ...(top ? [DESIGN_INSTANCE_OF_ATTRIBUTE] : []),
      ]),
    );
    node.children.forEach((child) => visit(child, false));
  };
  // The root keeps its own key when it is a nested instance of another one: that stays its place.
  const nestedKey = root.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE];
  visit(rootId, true);
  if (nestedKey !== undefined) {
    const detached = replaced.get(rootId) as Element;
    replaced.set(rootId, {
      ...detached,
      attributes: { ...detached.attributes, [DESIGN_INSTANCE_KEY_ATTRIBUTE]: nestedKey },
    });
  }
  return bumped(frame, {
    roots: frame.layers.roots,
    nodes: frame.layers.nodes.map((node) => replaced.get(node.id) ?? node),
  });
}

/** A top-level instance's root holding a layer; refuses a layer outside any instance. */
function instanceRoot(frame: DesignFrame, layerId: string) {
  const { topLevel } = designInstanceRootOf(frame, layerId);
  if (!topLevel) throw new Error("This layer is not an instance of a component.");
  return topLevel;
}

const componentOf = (work: CanvasWork, id: string | undefined) => {
  const component = (work.components ?? []).find((item) => item.id === id);
  if (!component) throw new Error("Component not found.");
  return component;
};

export function applyCanvasComponentChange(
  work: CanvasWork,
  operation: Operation,
  newId: () => string,
  now: () => string,
): { work: CanvasWork; pageId?: string } {
  const components = work.components ?? [];
  switch (operation.type) {
    case "create": {
      const existing = components.find((component) => component.id === operation.id);
      if (existing) {
        // A retried create is a no-op.
        if (
          existing.pageId === operation.pageId &&
          existing.frameId === operation.frameId &&
          existing.layerId === operation.layerId
        )
          return { work };
        throw new Error("Component ID is already used.");
      }
      if (components.length >= CANVAS_MAX_COMPONENTS)
        throw new Error(`A canvas holds at most ${CANVAS_MAX_COMPONENTS} components.`);
      const { frame, node } = locate(work, operation);
      if (node.type !== "element") throw new Error("A component's main must be an element layer.");
      if (designInstanceRootOf(frame, node.id).nearest !== null)
        throw new Error(
          "This layer is (inside) an instance; detach it first, or edit its main component.",
        );
      const host = designMainHolding(work, operation.pageId, frame, node.id);
      if (host)
        throw new Error(
          host.layerId === node.id
            ? `This layer is already the main of ${designComponentLabel(host)}.`
            : `This layer is inside the main of ${designComponentLabel(host)}; make components of whole layers outside it.`,
        );
      checkIdentity(components, operation.id, operation.name, operation.variant);
      const main = { nodes: designFrameNodes(frame), rootId: node.id };
      const inside = designSubtreeIds(main.nodes, main.rootId);
      for (const [prop, layerId] of Object.entries(operation.textProps ?? {}))
        if (!inside.has(layerId) || main.nodes.get(layerId)?.type !== "element")
          throw new Error(`Text property ${prop} must name an element inside the main.`);
      const textProps = operation.textProps ?? designComponentTextProps(main);
      const component: CanvasComponent = {
        id: operation.id,
        name: operation.name,
        pageId: operation.pageId,
        frameId: operation.frameId,
        layerId: node.id,
        ...(operation.variant && Object.keys(operation.variant).length > 0
          ? { variant: operation.variant }
          : {}),
        ...(Object.keys(textProps).length > 0 ? { textProps } : {}),
        createdAt: now(),
      };
      // The main shows its component's name in the layers panel unless it was named.
      const named = node.attributes["data-name"]?.trim()
        ? work
        : withFrame(
            work,
            operation.pageId,
            bumped(frame, {
              roots: frame.layers.roots,
              nodes: frame.layers.nodes.map((item) =>
                item.id === node.id
                  ? { ...node, attributes: { ...node.attributes, "data-name": operation.name } }
                  : item,
              ),
            }),
          );
      return {
        work: { ...named, components: [...components, component] },
        pageId: operation.pageId,
      };
    }
    case "update": {
      const component = componentOf(work, operation.id);
      const name = operation.name ?? component.name;
      const variant =
        operation.variant === undefined ? component.variant : (operation.variant ?? undefined);
      checkIdentity(components, component.id, name, variant);
      const { variant: _previous, ...rest } = component;
      const next: CanvasComponent = {
        ...rest,
        name,
        ...(variant && Object.keys(variant).length > 0 ? { variant } : {}),
      };
      return {
        work: {
          ...work,
          components: components.map((item) => (item.id === component.id ? next : item)),
        },
      };
    }
    case "delete": {
      const component = components.find((item) => item.id === operation.id);
      if (!component) return { work };
      // Its top-level instances become plain layers (those in other mains included, which
      // their own instances then follow); nested copies point at nothing and stay as they are.
      const pages = work.pages.map((page) => {
        let changed = false;
        const frames = page.frames.map((frame) => {
          let next = frame;
          for (const instance of designTopLevelInstances(frame))
            if (instance.componentId === component.id)
              next = {
                ...detachDesignInstance(work, next, instance.id),
                revision: frame.revision + 1,
              };
          if (next !== frame) changed = true;
          return next;
        });
        return changed ? { ...page, frames } : page;
      });
      const rest = components.filter((item) => item.id !== component.id);
      const { components: _previous, ...base } = work;
      return { work: { ...base, pages, ...(rest.length > 0 ? { components: rest } : {}) } };
    }
    case "detach": {
      const { frame } = locate(work, operation);
      const rootId = instanceRoot(frame, operation.layerId);
      return {
        work: withFrame(work, operation.pageId, detachDesignInstance(work, frame, rootId)),
        pageId: operation.pageId,
      };
    }
    case "reset": {
      const { frame } = locate(work, operation);
      const rootId = instanceRoot(frame, operation.layerId);
      const root = designFrameNodes(frame).get(rootId) as Element;
      const component = componentOf(work, root.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE]);
      const main = designComponentMain(work, component);
      if (!main) throw new Error(`The main of ${designComponentLabel(component)} is missing.`);
      const instance = { nodes: designFrameNodes(frame), rootId };
      const reset = operation.overrides ? new Set(operation.overrides) : null;
      const kept = reset
        ? designInstanceOverrides(instance, main).filter(
            (override) => !reset.has(designInstanceOverrideId(override)),
          )
        : [];
      const refreshed = materializeDesignInstance({
        componentId: component.id,
        main,
        overrides: kept,
        instance,
        newId,
      });
      const next = replaceDesignSubtree(frame, refreshed);
      return {
        work: withFrame(work, operation.pageId, { ...next, revision: frame.revision + 1 }),
        pageId: operation.pageId,
      };
    }
    case "swap": {
      const { frame, node } = locate(work, operation);
      if (node.type !== "element" || node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] === undefined)
        throw new Error("Swap needs an instance's root layer.");
      const component = componentOf(work, operation.componentId);
      const main = designComponentMain(work, component);
      if (!main) throw new Error(`The main of ${designComponentLabel(component)} is missing.`);
      const host = designMainHolding(work, operation.pageId, frame, node.id);
      if (
        host &&
        (host.id === component.id || designComponentWouldCycle(work, component.id, host.id))
      )
        throw new Error(
          `An instance of ${designComponentLabel(component)} inside the main of ${designComponentLabel(host)} would contain itself.`,
        );
      const refreshed = materializeDesignInstance({
        componentId: component.id,
        main,
        instance: { nodes: designFrameNodes(frame), rootId: node.id },
        newId,
      });
      const next = replaceDesignSubtree(frame, refreshed);
      return {
        work: withFrame(work, operation.pageId, { ...next, revision: frame.revision + 1 }),
        pageId: operation.pageId,
      };
    }
  }
}

/** `<x-instance>` for an edit of this work: a fresh instance with its text properties set. */
export function canvasInstanceBuilder(work: CanvasWork, newId: () => string) {
  return ({ component, props }: { component: string; props: Record<string, string> }) => {
    const resolved = resolveDesignComponent(work.components ?? [], component, props);
    if ("error" in resolved) throw new Error(resolved.error);
    const main = designComponentMain(work, resolved.component);
    if (!main)
      throw new Error(
        `The main of ${designComponentLabel(resolved.component)} is missing; it was deleted or moved.`,
      );
    let layers: DesignLayerTree = materializeDesignInstance({
      componentId: resolved.component.id,
      main,
      newId,
    });
    for (const [prop, text] of Object.entries(resolved.text))
      layers = setDesignInstanceText(
        layers,
        resolved.component.textProps![prop]!,
        main.rootId,
        text,
        newId,
      );
    return { layers, ignored: resolved.unknown };
  };
}

/** Refuses an edit that put an instance inside a main it would end up containing. */
export function refuseInstanceCycles(
  work: CanvasWork,
  pageId: string,
  frame: DesignFrame,
  createdNodeIds: readonly string[],
) {
  if (!work.components?.length) return;
  const nodes = designFrameNodes(frame);
  for (const id of createdNodeIds) {
    const node = nodes.get(id);
    const of = node?.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
    if (of === undefined) continue;
    const host = designMainHolding(work, pageId, frame, id);
    if (host && (host.id === of || designComponentWouldCycle(work, of, host.id)))
      throw new Error(
        `An instance inside the main of ${designComponentLabel(host)} would contain itself; place it outside that main.`,
      );
  }
}
