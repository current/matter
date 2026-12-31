// What the editor needs to know about components: which one a selected layer is the main of or an
// instance of, its overrides, the work's components grouped into sets, and a fresh instance to
// insert. Writes go through `changeComponents`; the server refreshes every instance after them.

import type {
  CanvasComponent,
  CanvasComponentChangeInput,
  CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame, DesignLayerTree } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_KEY_ATTRIBUTE,
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentMain,
  designFrameNodes,
  designInstanceOverrides,
  designInstanceRootOf,
  designMainHolding,
  materializeDesignInstance,
  type DesignInstanceOverride,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { msg, useGT, plural, part } from "gt-react";
import { mSource as m } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";

import { toastManager } from "../../ui/toast";
import { useCanvasEditorStore, type CanvasSelectionItem } from "../canvasStores";
import { runCanvasWrite, useCanvasCache } from "../canvasWorkCache";
import type { CanvasEditorApi } from "../editor/CanvasEditorContext";
import { canvasId } from "../editor/canvasClipboard";
import { LAYER_NAME_ATTRIBUTE } from "../editor/canvasSelection";
import { showCanvasToast } from "../editor/canvasToasts";

export type ComponentOperation = CanvasComponentChangeInput["operation"];

/** What a Components panel row carries while dragged onto the canvas: the component's ID. */
export const COMPONENT_DRAG_TYPE = "application/x-matter-component";

/** What a selected layer is: a main, part of an instance, or neither (null). */
export type ComponentRole =
  | { kind: "main"; component: CanvasComponent }
  | {
      kind: "instance";
      /** Undefined while the component is gone (its instances turn plain on the next write). */
      component: CanvasComponent | undefined;
      /** The top-level instance root: what detach and reset act on. */
      rootId: string;
      /** The nearest instance root holding the layer; a nested instance when not `rootId`. */
      nearestId: string;
      overrides: DesignInstanceOverride[];
    };

const instanceOf = (frame: DesignFrame, layerId: string) => {
  const node = designFrameNodes(frame).get(layerId);
  return node?.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
};

/** The component role of one layer of a frame on `pageId`. */
export function componentRoleOf(
  work: CanvasWork,
  pageId: string,
  frame: DesignFrame,
  layerId: string,
): ComponentRole | null {
  const components = work.components ?? [];
  // Without components there are no mains, and the server turns orphaned instances plain.
  if (components.length === 0) return null;
  const { topLevel, nearest } = designInstanceRootOf(frame, layerId);
  if (topLevel && nearest) {
    const componentId = instanceOf(frame, topLevel);
    const component = components.find((item) => item.id === componentId);
    const main = component ? designComponentMain(work, component) : null;
    return {
      kind: "instance",
      component,
      rootId: topLevel,
      nearestId: nearest,
      overrides: main
        ? designInstanceOverrides({ nodes: designFrameNodes(frame), rootId: topLevel }, main)
        : [],
    };
  }
  const main = designMainHolding(work, pageId, frame, layerId);
  return main?.layerId === layerId ? { kind: "main", component: main } : null;
}

/** Every layer, on every page, that names `componentId` as its component. */
export function countComponentInstances(work: CanvasWork, componentId: string): number {
  let count = 0;
  for (const page of work.pages)
    for (const frame of page.frames)
      for (const node of frame.layers.nodes)
        if (
          node.type === "element" &&
          node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] === componentId
        )
          count++;
  return count;
}

/** Components sharing a name form a set (its variants), in the order they were made. */
export function componentSets(
  components: readonly CanvasComponent[],
): { name: string; members: CanvasComponent[] }[] {
  const sets = new Map<string, CanvasComponent[]>();
  for (const component of components) {
    const members = sets.get(component.name) ?? [];
    members.push(component);
    sets.set(component.name, members);
  }
  return [...sets].map(([name, members]) => ({ name, members }));
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A variant's props for display, capitalized: `[["Size", "Sm"], ["State", "Hover"]]`. */
export const variantEntries = (component: Pick<CanvasComponent, "variant">) =>
  Object.entries(component.variant ?? {}).map(
    ([key, value]) => [capitalized(key), capitalized(value)] as const,
  );

/** A variant as `Size: Sm, State: Hover`; empty without one. */
export const variantLabel = (component: Pick<CanvasComponent, "variant">) =>
  variantEntries(component)
    .map(([key, value]) => `${key}: ${value}`)
    .join(", ");

/** A component as the editor shows it: `Button · Size: Sm` (agents read `designComponentLabel`). */
export const componentLabel = (component: Pick<CanvasComponent, "name" | "variant">) => {
  const variant = variantLabel(component);
  return variant ? `${component.name} · ${variant}` : component.name;
};

/** The name a new component takes from its layer: the layer name, else the tag. */
function componentNameFor(frame: DesignFrame, layerId: string): string | null {
  const node = designFrameNodes(frame).get(layerId);
  if (node?.type !== "element") return null;
  return (node.attributes[LAYER_NAME_ATTRIBUTE]?.trim() || node.tag).slice(0, 80);
}

/** A main layer's name for an override row: its layer name, else its tag. */
export function mainLayerName(work: CanvasWork, component: CanvasComponent, key: string): string {
  const main = designComponentMain(work, component);
  const node = main?.nodes.get(key);
  if (node?.type !== "element") return key;
  return node.attributes[LAYER_NAME_ATTRIBUTE]?.trim() || node.tag;
}

/** The instance's own layer that copies main layer `key` (its root for the main's root). */
export function instanceLayerFor(
  frame: DesignFrame,
  rootId: string,
  component: CanvasComponent,
  key: string,
): string {
  if (key === component.layerId) return rootId;
  const found = frame.layers.nodes.find(
    (node) => node.type === "element" && node.attributes[DESIGN_INSTANCE_KEY_ATTRIBUTE] === key,
  );
  return found?.id ?? rootId;
}

/** Variant names and values the contract takes. */
export const VARIANT_KEY = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
export const VARIANT_VALUE = /^[a-zA-Z0-9][a-zA-Z0-9_. -]{0,39}$/;

/** A fresh instance of `component` (new layer IDs), or null while its main is missing. */
export function freshInstance(
  work: Pick<CanvasWork, "pages">,
  component: CanvasComponent,
): DesignLayerTree | null {
  const main = designComponentMain(work, component);
  if (!main) return null;
  return materializeDesignInstance({
    componentId: component.id,
    main,
    newId: () => canvasId("layer"),
  });
}

/** Sets style declarations on the root of a layer tree (an instance placed where it dropped). */
export function withRootStyle(tree: DesignLayerTree, declarations: string): DesignLayerTree {
  const rootId = tree.roots[0];
  return {
    roots: tree.roots,
    nodes: tree.nodes.map((node) =>
      node.id === rootId && node.type === "element"
        ? {
            ...node,
            attributes: {
              ...node.attributes,
              style: [node.attributes.style, declarations].filter(Boolean).join(";"),
            },
          }
        : node,
    ),
  };
}

/** Selects a component's main, on its page (switching to it), and brings it into view. */
export function selectComponentMain(
  editor: Pick<CanvasEditorApi, "work" | "page" | "select" | "selectPage">,
  component: Pick<CanvasComponent, "pageId" | "frameId" | "layerId">,
) {
  const items: CanvasSelectionItem[] = [
    { kind: "layer", frameId: component.frameId, layerId: component.layerId },
  ];
  const store = useCanvasEditorStore.getState();
  if (component.pageId === editor.page.id) editor.select(items);
  else if (editor.selectPage) {
    store.setSelection(editor.work.id, component.pageId, items);
    editor.selectPage(component.pageId);
  } else return;
  store.requestReveal({ workId: editor.work.id, pageId: component.pageId, items });
}

/** `changeComponents` for one work, saved into the cache; a refusal shows the server's reason. */
export function useComponentChange(workId: string) {
  const gt = useGT();
  const cache = useCanvasCache();
  return async (operation: ComponentOperation): Promise<boolean> => {
    try {
      await runCanvasWrite(cache, workId, () => cache.api.changeComponents({ workId, operation }));
      return true;
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt`Could not save the component`,
        description: matterErrorText(cause),
      });
      return false;
    }
  };
}

/**
 * ⌥⌘K: each selected layer becomes a component named after it. Refused, with a toast and nothing
 * made, when a frame is selected or a layer is already a main or part of an instance.
 */
export async function createCanvasComponents(
  editor: Pick<CanvasEditorApi, "work" | "page" | "selection" | "readOnly" | "frame">,
  change: ((operation: ComponentOperation) => Promise<unknown>) | undefined,
  fail: (cause: unknown) => void,
): Promise<string[]> {
  const { work, page, selection } = editor;
  if (editor.readOnly || !change || selection.length === 0) return [];
  const creates: Extract<ComponentOperation, { type: "create" }>[] = [];
  for (const item of selection) {
    const frame = editor.frame(item.frameId);
    if (item.kind === "frame" || !frame) {
      showCanvasToast(m(msg("A frame can't be a component. Select a layer inside it.")), "info");
      return [];
    }
    const role = componentRoleOf(work, page.id, frame, item.layerId);
    if (role?.kind === "main") {
      showCanvasToast(m(msg("This layer is already a component.")), "info");
      return [];
    }
    if (role?.kind === "instance") {
      showCanvasToast(m(msg("Layers inside an instance can't become components.")), "info");
      return [];
    }
    const name = componentNameFor(frame, item.layerId);
    if (name === null) return [];
    creates.push({
      type: "create",
      id: canvasId("comp"),
      name,
      pageId: page.id,
      frameId: item.frameId,
      layerId: item.layerId,
    });
  }
  const made: string[] = [];
  for (const operation of creates) {
    try {
      await change(operation);
      made.push(operation.id);
    } catch (cause) {
      fail(cause);
      break;
    }
  }
  if (made.length === 1) showCanvasToast(m(msg("Component created")));
  else if (made.length > 1)
    showCanvasToast(
      m(
        msg`${plural(
          { count: made.length },
          {
            one: part`${{ count: made.length }} component created`,
            other: part`${{ count: made.length }} components created`,
          },
        )}`,
      ),
    );
  return made;
}
