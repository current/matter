// oxlint-disable effecttsgo/node-builtin-import -- Promise-based tool logic beside canvasLibraryTools.ts.
import * as NodeCrypto from "node:crypto";
import type { CanvasComponent, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentLabel,
  designComponentMain,
  designFrameNodes,
  designInstanceRootOf,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { designFrameLinks } from "@t3tools/shared/matterDesign/designCanvasPrototype";

import type { makeCanvasLibraryStore } from "../../../matter/design/canvasLibraryStore.ts";
import type { DesignCall } from "./canvasLibraryTools.ts";

const TEXT_PREVIEW = 60;

/** How many instances of each component the work holds, nested ones included. */
function instanceCounts(work: CanvasWork) {
  const counts = new Map<string, number>();
  for (const page of work.pages)
    for (const frame of page.frames)
      for (const node of frame.layers.nodes) {
        const of =
          node.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
        if (of !== undefined) counts.set(of, (counts.get(of) ?? 0) + 1);
      }
  return counts;
}

const textOf = (work: CanvasWork, component: CanvasComponent, layerId: string) => {
  const main = designComponentMain(work, component);
  if (!main) return "";
  const visit = (id: string): string => {
    const node = main.nodes.get(id);
    if (!node) return "";
    return node.type === "text" ? node.text : node.children.map(visit).join("");
  };
  return visit(layerId).trim().slice(0, TEXT_PREVIEW);
};

/** What design_read_canvas says about components: one line each, sets folded together. */
export function componentSummary(work: CanvasWork) {
  const components = work.components ?? [];
  if (components.length === 0) return { count: 0 };
  const counts = instanceCounts(work);
  const names = [...new Set(components.map((component) => component.name))];
  return {
    count: components.length,
    components: names.map((name) => {
      const members = components.filter((component) => component.name === name);
      const variants = members.flatMap((member) =>
        member.variant
          ? [
              Object.entries(member.variant)
                .map(([k, v]) => `${k}=${v}`)
                .join(","),
            ]
          : [],
      );
      return {
        name,
        ...(variants.length > 0 ? { variants } : {}),
        textProps: [...new Set(members.flatMap((member) => Object.keys(member.textProps ?? {})))],
        instances: members.reduce((total, member) => total + (counts.get(member.id) ?? 0), 0),
      };
    }),
    use: `Place one inside insert_html with <x-instance component="Name" props='{"label":"…"}'></x-instance>; design_components has the details.`,
  };
}

/** A page's prototype wiring, for design_read_canvas. */
export function prototypeSummary(frames: readonly DesignFrame[]) {
  const ids = new Set(frames.map((frame) => frame.id));
  const links = frames.flatMap((frame) =>
    designFrameLinks(frame).map((link) => ({ from: frame.id, layerId: link.layerId, to: link.to })),
  );
  const starts = frames.filter((frame) => frame.flowStart).map((frame) => frame.id);
  if (links.length === 0 && starts.length === 0) return undefined;
  const broken = links.filter((link) => !ids.has(link.to));
  return {
    flowStarts: starts,
    links: links.length,
    ...(broken.length > 0
      ? {
          brokenLinks: broken
            .slice(0, 20)
            .map((link) => `${link.from}/${link.layerId} → ${link.to}`),
        }
      : {}),
  };
}

export type AgentComponentInput = {
  frameId: string;
  layerId: string;
  name: string;
  variant?: Readonly<Record<string, string>> | undefined;
  textProps?: Readonly<Record<string, string>> | undefined;
};

/** The component tools' logic; `makeDesignToolOperations` spreads it in. */
export function makeDesignComponentOperations(store: ReturnType<typeof makeCanvasLibraryStore>) {
  return {
    async listComponents(args: { workId: string }) {
      const work = await store.get(args.workId);
      const counts = instanceCounts(work);
      const components = work.components ?? [];
      return {
        workId: work.id,
        components: components.map((component) => {
          const main = designComponentMain(work, component);
          return {
            id: component.id,
            name: component.name,
            label: designComponentLabel(component),
            ...(component.variant ? { variant: component.variant } : {}),
            main: main
              ? {
                  pageId: component.pageId,
                  frameId: component.frameId,
                  layerId: component.layerId,
                  tag: (main.nodes.get(main.rootId) as { tag?: string }).tag,
                }
              : { missing: true },
            textProps: Object.fromEntries(
              Object.entries(component.textProps ?? {}).map(([prop, layerId]) => [
                prop,
                { layerId, text: textOf(work, component, layerId) },
              ]),
            ),
            instances: counts.get(component.id) ?? 0,
          };
        }),
        use:
          components.length === 0
            ? "No components yet. Build a reusable piece (button, input, list row, card) once, then design_create_component it."
            : `Place: <x-instance component="Name" props='{"textProp":"…","variantProp":"value"}' style="placement"></x-instance> inside insert_html. Change every instance by editing the main's layers; change one instance by editing its layers (set_text, set_styles); those edits are kept as overrides.`,
      };
    },

    async createComponents(
      args: { workId: string; pageId: string; components: readonly AgentComponentInput[] },
      call: DesignCall,
    ) {
      let work: CanvasWork | undefined;
      const created: { id: string; label: string; textProps: string[] }[] = [];
      for (const input of args.components) {
        const id = NodeCrypto.randomUUID();
        work = await store.changeComponents(
          {
            workId: args.workId,
            operation: {
              type: "create",
              id,
              name: input.name,
              pageId: args.pageId,
              frameId: input.frameId,
              layerId: input.layerId,
              ...(input.variant ? { variant: { ...input.variant } } : {}),
              ...(input.textProps ? { textProps: { ...input.textProps } } : {}),
            },
          },
          call.authorize,
          call.threadId !== undefined && call.runId !== null
            ? { threadId: call.threadId, turnId: call.runId }
            : undefined,
        );
        const component = work.components!.find((item) => item.id === id)!;
        created.push({
          id,
          label: designComponentLabel(component),
          textProps: Object.keys(component.textProps ?? {}),
        });
      }
      return {
        workId: args.workId,
        created,
        next: `Place instances with <x-instance component="${args.components[0]?.name ?? "Name"}" props='{…}'></x-instance> in insert_html; the main stays where it is (keep it on a components frame).`,
      };
    },
  };
}

/** The instances an edit created, for its result: root layer IDs and what they show. */
export function createdInstances(
  work: CanvasWork,
  frame: DesignFrame,
  createdNodeIds: readonly string[],
) {
  const nodes = designFrameNodes(frame);
  return createdNodeIds.flatMap((id) => {
    const node = nodes.get(id);
    const of = node?.type === "element" ? node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE] : undefined;
    const component = work.components?.find((item) => item.id === of);
    // Nested instances that came with a main are part of the placed one.
    if (!component || designInstanceRootOf(frame, id).topLevel !== id) return [];
    return [{ layerId: id, component: designComponentLabel(component) }];
  });
}
