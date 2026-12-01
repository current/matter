import type { DesignLayerEdit } from "@t3tools/contracts";
import {
  DESIGN_LINK_ATTRIBUTE,
  DESIGN_LINK_TRANSITION_ATTRIBUTE,
  formatDesignLinkTransition,
  parseDesignLinkTransition,
  type DesignLinkDirection,
  type DesignLinkTransition,
  type DesignLinkTransitionType,
} from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { DESIGN_INSTANCE_OF_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasComponents";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CornerLeftUpIcon,
} from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { IconButton } from "../ui/icon-button";
import { useCanvasEditor } from "../editor/CanvasEditorContext";
import {
  openCanvasPresent,
  presentStartFrameId,
  useCanvasPrototypeStore,
  type CanvasInspectorTab,
} from "../editor/canvasPrototype";
import { layerLabel, type LayerIndex } from "../editor/canvasSelection";
import { canvasShortcutLabelFor } from "../editor/canvasShortcuts";
import {
  InspectorActionRow,
  InspectorCheckbox,
  InspectorNumberField,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorToggleGroup,
} from "./InspectorControls";
import { componentLabel } from "../components/canvasComponents";

/** The open inspector tab; the choice is remembered on this device. */
export function useCanvasInspectorTab(): CanvasInspectorTab {
  return useCanvasPrototypeStore((state) => state.tab);
}

/**
 * Design | Prototype, at the top of the inspector, in the look of the design rail's tabs. While
 * it shows, the canvas of this work may draw its link arrows (on the Prototype tab).
 */
export function CanvasInspectorTabs() {
  const gt = useGT();
  const workId = useCanvasEditor().work.id;
  const tab = useCanvasInspectorTab();
  const setTab = useCanvasPrototypeStore((state) => state.setTab);
  const showInspector = useCanvasPrototypeStore((state) => state.showInspector);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts this inspector as shown for its work in the prototype store while mounted, which the canvas arrows read
  useEffect(() => showInspector(workId), [showInspector, workId]);
  const tabs: ReadonlyArray<readonly [CanvasInspectorTab, string]> = [
    ["design", gt("Design", { $context: "design inspector tab" })],
    ["prototype", gt("Prototype", { $context: "design inspector tab" })],
  ];
  return (
    <div
      role="tablist"
      aria-label={gt("Inspector tabs")}
      className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2"
    >
      {tabs.map(([value, label]) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={tab === value}
          data-canvas-inspector-tab={value}
          className={cn(
            "flex h-6 items-center rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            tab === value
              ? "bg-muted font-medium text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
          onClick={() => setTab(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

const NO_TARGET = "-";

/** The nearest ancestor carrying a link: present mode sends a click on `layerId` through it. */
function linkedAncestor(index: LayerIndex, layerId: string): string | null {
  for (let id = index.parent.get(layerId) ?? null; id; id = index.parent.get(id) ?? null) {
    const node = index.nodes.get(id);
    if (node?.type === "element" && node.attributes[DESIGN_LINK_ATTRIBUTE]?.trim()) return id;
  }
  return null;
}

/** The Prototype tab: a frame's flow start, a layer's link and transition, and Present. */
export function PrototypeSection() {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { page, selection, readOnly } = editor;
  const frameIds = selection.flatMap((item) => (item.kind === "frame" ? [item.frameId] : []));
  const selectedFrames = page.frames.filter((frame) => frameIds.includes(frame.id));
  const linkable = selection.flatMap((item) => {
    if (item.kind !== "layer") return [];
    const node = editor.layers(item.frameId)?.nodes.get(item.layerId);
    return node?.type === "element" ? [{ frameId: item.frameId, node }] : [];
  });
  const sourceFrames = new Set(linkable.map((layer) => layer.frameId));
  const targetFrames = page.frames.filter(
    (frame) => frame.hidden !== true && !sourceFrames.has(frame.id),
  );
  const targets = new Set(
    linkable.map((layer) => layer.node.attributes[DESIGN_LINK_ATTRIBUTE]?.trim() || NO_TARGET),
  );
  const ownTarget = targets.size === 1 ? [...targets][0]! : null;
  // A layer inside a linked one (a button's label in an instance) clicks through its link.
  const only = linkable.length === 1 ? linkable[0] : undefined;
  const onlyIndex = only ? editor.layers(only.frameId) : undefined;
  const inheritedId =
    only && onlyIndex && ownTarget === NO_TARGET ? linkedAncestor(onlyIndex, only.node.id) : null;
  const inheritedNode = inheritedId ? onlyIndex?.nodes.get(inheritedId) : undefined;
  const inheritedTarget =
    inheritedNode?.type === "element"
      ? (inheritedNode.attributes[DESIGN_LINK_ATTRIBUTE]?.trim() ?? null)
      : null;
  const target = inheritedTarget ?? ownTarget;
  // An instance is named as the canvas labels it ("Button · kind=primary"), not by its layer name.
  const inheritedComponent =
    inheritedNode?.type === "element"
      ? (editor.work.components ?? []).find(
          (component) => component.id === inheritedNode.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE],
        )
      : undefined;
  const transitions = linkable.map((layer) =>
    parseDesignLinkTransition(layer.node.attributes[DESIGN_LINK_TRANSITION_ATTRIBUTE]),
  );
  const shared = <K extends keyof DesignLinkTransition>(key: K) =>
    transitions.every((item) => item[key] === transitions[0]?.[key])
      ? (transitions[0]?.[key] ?? null)
      : null;
  const type = shared("type");
  const direction = shared("direction");
  const durationMs = shared("durationMs");
  const linked = target !== NO_TARGET && inheritedTarget === null;
  const flowStarts = selectedFrames.filter((frame) => frame.flowStart === true).length;

  /** One undo step: each linked layer's attributes, per frame. */
  const writeLinks = (
    attributes: (transition: DesignLinkTransition) => Record<string, string | null>,
  ) =>
    editor.batch(async () => {
      const byFrame = new Map<string, DesignLayerEdit[]>();
      linkable.forEach((layer, index) => {
        const operations = byFrame.get(layer.frameId) ?? [];
        byFrame.set(layer.frameId, operations);
        operations.push({
          type: "set_attributes",
          nodeId: layer.node.id,
          attributes: attributes(transitions[index]!),
        });
      });
      for (const [frameId, operations] of byFrame)
        await editor.run({ kind: "edit", frameId, operations });
    });
  const setTarget = (frameId: string) =>
    void writeLinks(() =>
      frameId === NO_TARGET
        ? { [DESIGN_LINK_ATTRIBUTE]: null, [DESIGN_LINK_TRANSITION_ATTRIBUTE]: null }
        : { [DESIGN_LINK_ATTRIBUTE]: frameId },
    );
  const setTransition = (patch: Partial<DesignLinkTransition>) =>
    void writeLinks((current) => ({
      [DESIGN_LINK_TRANSITION_ATTRIBUTE]: formatDesignLinkTransition({ ...current, ...patch }),
    }));

  const typeOptions: { value: DesignLinkTransitionType; label: string }[] = [
    { value: "instant", label: gt("Instant", { $context: "prototype transition" }) },
    { value: "dissolve", label: gt("Dissolve", { $context: "prototype transition" }) },
    { value: "slide", label: gt("Slide", { $context: "prototype transition" }) },
    { value: "push", label: gt("Push", { $context: "prototype transition" }) },
  ];
  const directionOptions: { value: DesignLinkDirection; label: string; icon: ReactNode }[] = [
    {
      value: "left",
      label: gt("Left", { $context: "prototype transition direction" }),
      icon: <ArrowLeftIcon />,
    },
    {
      value: "right",
      label: gt("Right", { $context: "prototype transition direction" }),
      icon: <ArrowRightIcon />,
    },
    {
      value: "up",
      label: gt("Up", { $context: "prototype transition direction" }),
      icon: <ArrowUpIcon />,
    },
    {
      value: "down",
      label: gt("Down", { $context: "prototype transition direction" }),
      icon: <ArrowDownIcon />,
    },
  ];
  const canPresent = presentStartFrameId(page.frames, selection) !== null;

  return (
    <div className="flex flex-col pb-3">
      {selectedFrames.length > 0 && (
        <InspectorSection title={gt("Flow")}>
          <InspectorCheckbox
            label={gt("Flow start")}
            checked={flowStarts > 0 && flowStarts === selectedFrames.length}
            indeterminate={flowStarts > 0 && flowStarts < selectedFrames.length}
            disabled={readOnly}
            onChange={(checked) =>
              void editor.run({
                kind: "layout",
                frames: selectedFrames.map((frame) => ({ id: frame.id, flowStart: checked })),
              })
            }
          />
        </InspectorSection>
      )}
      {linkable.length > 0 && (
        <InspectorSection title={gt("Interaction")}>
          <InspectorRow label={gt("Link to")} columns={1}>
            <InspectorSelect
              ariaLabel={gt("Link to")}
              value={target}
              mixed={target === null}
              disabled={readOnly}
              options={[
                { value: NO_TARGET, label: gt("None", { $context: "no link target" }) },
                ...targetFrames.map((frame) => ({ value: frame.id, label: frame.title })),
              ]}
              onChange={setTarget}
            />
          </InspectorRow>
          {only && inheritedId && onlyIndex && (
            <p
              data-canvas-inherited-link=""
              // Under the field, past the row's 64px label column and its gap.
              className="-mt-1.5 ms-18 flex min-w-0 items-center gap-1 text-xs text-muted-foreground"
            >
              <span className="min-w-0 truncate">
                {gt("Via {layer}", {
                  layer: inheritedComponent
                    ? componentLabel(inheritedComponent)
                    : layerLabel(onlyIndex, inheritedId),
                })}
              </span>
              <IconButton
                label={gt("Select layer", { $context: "select the layer a link comes from" })}
                tooltip={gt("Select layer", { $context: "select the layer a link comes from" })}
                className="ms-auto shrink-0 text-muted-foreground"
                onClick={() =>
                  editor.select([{ kind: "layer", frameId: only.frameId, layerId: inheritedId }])
                }
              >
                <CornerLeftUpIcon className="size-3.5" />
              </IconButton>
            </p>
          )}
          {linked && (
            <InspectorRow label={gt("Animation")} columns={1}>
              <InspectorSelect
                ariaLabel={gt("Animation")}
                value={type}
                mixed={type === null}
                disabled={readOnly}
                options={typeOptions}
                onChange={(next) => setTransition({ type: next })}
              />
            </InspectorRow>
          )}
          {linked && (type === "slide" || type === "push") && (
            <InspectorRow label={gt("Direction")} columns={1}>
              <InspectorToggleGroup
                ariaLabel={gt("Direction")}
                value={direction}
                disabled={readOnly}
                options={directionOptions}
                onChange={(next) => setTransition({ direction: next })}
              />
            </InspectorRow>
          )}
          {linked && type !== null && type !== "instant" && (
            <InspectorRow label={gt("Duration")} columns={1}>
              <InspectorNumberField
                ariaLabel={gt("Duration")}
                suffix="ms"
                unit="ms"
                value={durationMs}
                mixed={durationMs === null}
                min={0}
                max={2000}
                step={10}
                disabled={readOnly}
                onCommit={(input) => {
                  if (input.kind === "length")
                    setTransition({
                      durationMs: Math.round(Math.min(2000, Math.max(0, input.value))),
                    });
                }}
              />
            </InspectorRow>
          )}
        </InspectorSection>
      )}
      <InspectorSection title={gt("Prototype", { $context: "inspector section" })}>
        {selection.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {gt("Select a layer to link it to another frame, or a frame to start a flow there.")}
          </p>
        )}
        <InspectorActionRow
          label={gt("Present")}
          hint={canvasShortcutLabelFor({ id: "present" }) ?? undefined}
          disabled={!canPresent}
          onClick={() => openCanvasPresent(editor)}
        />
      </InspectorSection>
    </div>
  );
}
