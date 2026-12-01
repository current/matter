import type { CanvasComponent, DesignFrame } from "@t3tools/contracts";
import {
  DESIGN_INSTANCE_OF_ATTRIBUTE,
  designComponentLabel,
  designComponentWouldCycle,
  designFrameNodes,
  designInstanceOverrideId,
  designMainHolding,
  type DesignInstanceOverride,
} from "@t3tools/shared/matterDesign/designCanvasComponents";
import { useGT } from "gt-react";
import {
  DESIGN_LINK_ATTRIBUTE,
  DESIGN_LINK_TRANSITION_ATTRIBUTE,
  parseDesignLinkTransition,
} from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { ArrowUpRightIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import type { CanvasEditorApi } from "../editor/CanvasEditorContext";
import { RestoreIcon } from "../icons";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
  InspectorSubheader,
} from "../inspector/InspectorControls";
import type { InspectorModel } from "../inspector/useInspectorModel";
import { IconButton } from "../ui/icon-button";
import {
  componentRoleOf,
  countComponentInstances,
  instanceLayerFor,
  mainLayerName,
  selectComponentMain,
  useComponentChange,
  VARIANT_KEY,
  VARIANT_VALUE,
  type ComponentOperation,
  type ComponentRole,
} from "./canvasComponents";
import { InstanceIcon, MainComponentIcon } from "./ComponentIcons";

/**
 * The inspector's component section, first among a layer's sections: an instance (or a layer
 * inside one) shows its component, its overrides and the ways back to the main; a main shows its
 * name, variant and instance count. Nothing for other layers.
 */
export function CanvasComponentSection({ model }: { model: InspectorModel }) {
  const { editor } = model;
  const change = useComponentChange(editor.work.id);
  const only = editor.selection.length === 1 ? editor.selection[0] : undefined;
  const frame = only ? editor.frame(only.frameId) : undefined;
  if (only?.kind !== "layer" || !frame) return null;
  const role = componentRoleOf(editor.work, editor.page.id, frame, only.layerId);
  if (!role) return null;
  return role.kind === "main" ? (
    <MainSection editor={editor} component={role.component} change={change} />
  ) : (
    <InstanceSection editor={editor} frame={frame} role={role} change={change} />
  );
}

type Change = (operation: ComponentOperation) => Promise<boolean>;

function InstanceSection({
  editor,
  frame,
  role,
  change,
}: {
  editor: CanvasEditorApi;
  frame: DesignFrame;
  role: Extract<ComponentRole, { kind: "instance" }>;
  change: Change;
}) {
  const gt = useGT();
  const { work, page, readOnly } = editor;
  const { component, rootId, nearestId, overrides } = role;
  const target = { pageId: page.id, frameId: frame.id, layerId: rootId };
  const components = work.components ?? [];
  // A nested instance can show another component: the same set's members first.
  const nested = nearestId !== rootId;
  const nestedNode = designFrameNodes(frame).get(nearestId);
  const nestedOf =
    nested && nestedNode?.type === "element"
      ? nestedNode.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE]
      : undefined;
  const nestedComponent = components.find((item) => item.id === nestedOf);
  const host = designMainHolding(work, page.id, frame, nearestId);
  const swapOptions = nested
    ? components
        .filter((item) => !host || !designComponentWouldCycle(work, item.id, host.id))
        .toSorted(
          (a, b) =>
            Number(b.name === nestedComponent?.name) - Number(a.name === nestedComponent?.name),
        )
        .map((item) => ({ value: item.id, label: designComponentLabel(item) }))
    : [];
  /** A link animation as a phrase ("Slide left · 300 ms"), not its attribute value. */
  const linkTransitionLabel = (value: string | null) => {
    const transition = parseDesignLinkTransition(value ?? undefined);
    const duration = transition.durationMs;
    switch (transition.type) {
      case "instant":
        return gt("Instant", { $context: "prototype transition" });
      case "dissolve":
        return gt("Dissolve · {duration} ms", { duration });
      case "slide":
        return {
          left: gt("Slide left · {duration} ms", { duration }),
          right: gt("Slide right · {duration} ms", { duration }),
          up: gt("Slide up · {duration} ms", { duration }),
          down: gt("Slide down · {duration} ms", { duration }),
        }[transition.direction];
      case "push":
        return {
          left: gt("Push left · {duration} ms", { duration }),
          right: gt("Push right · {duration} ms", { duration }),
          up: gt("Push up · {duration} ms", { duration }),
          down: gt("Push down · {duration} ms", { duration }),
        }[transition.direction];
    }
  };
  /** An override as its row reads it: the property it changes, then its value. */
  const overrideParts = (override: DesignInstanceOverride): { title: string; detail: string } => {
    const removed = gt("Removed", { $context: "an instance override that removes a value" });
    switch (override.kind) {
      case "text":
        return { title: gt("Text"), detail: `“${override.text}”` };
      case "style":
        return { title: override.property, detail: override.value ?? removed };
      case "attribute":
        if (override.name === DESIGN_LINK_ATTRIBUTE) {
          const to = page.frames.find((item) => item.id === override.value?.trim());
          return {
            title: gt("Link"),
            detail:
              override.value === null
                ? removed
                : gt("To {frame}", { frame: to?.title ?? override.value }),
          };
        }
        if (override.name === DESIGN_LINK_TRANSITION_ATTRIBUTE)
          return { title: gt("Link animation"), detail: linkTransitionLabel(override.value) };
        return { title: override.name, detail: override.value ?? removed };
      case "content":
        return { title: gt("Content"), detail: gt("Replaced") };
      default: {
        const swapped = components.find((item) => item.id === override.componentId);
        return {
          title: gt("Component"),
          detail: swapped ? designComponentLabel(swapped) : "?",
        };
      }
    }
  };
  return (
    <InspectorSection title={gt("Instance")}>
      <div
        data-canvas-instance-of={component?.id ?? ""}
        className="flex h-6 min-w-0 items-center gap-2"
      >
        <InstanceIcon className="size-3.5 shrink-0 text-(--canvas-accent)" />
        <span className="min-w-0 flex-1 truncate text-xs">
          {component ? designComponentLabel(component) : gt("Missing component")}
        </span>
        {component ? (
          <IconButton
            label={gt("Go to main component")}
            tooltip={gt("Go to main component")}
            className="-me-1"
            onClick={() => selectComponentMain(editor, component)}
          >
            <ArrowUpRightIcon />
          </IconButton>
        ) : null}
      </div>
      <InspectorRow>
        <Button
          variant="secondary"
          size="xs"
          disabled={readOnly}
          onClick={() => void change({ type: "detach", ...target })}
        >
          {gt("Detach")}
        </Button>
        <Button
          variant="secondary"
          size="xs"
          disabled={readOnly || overrides.length === 0}
          onClick={() => void change({ type: "reset", ...target })}
        >
          {gt("Reset all")}
        </Button>
      </InspectorRow>
      {nested && swapOptions.length > 0 ? (
        <>
          <InspectorSubheader title={gt("Nested instance")} />
          <InspectorSelect
            value={nestedOf ?? null}
            options={swapOptions}
            ariaLabel={gt("Swap the nested instance")}
            disabled={readOnly}
            onChange={(componentId) => {
              if (componentId !== nestedOf)
                void change({
                  type: "swap",
                  pageId: page.id,
                  frameId: frame.id,
                  layerId: nearestId,
                  componentId,
                });
            }}
          />
        </>
      ) : null}
      <InspectorSubheader title={gt("Overrides")} dimmed={overrides.length === 0}>
        <span className="text-2xs text-muted-foreground tabular-nums">{overrides.length}</span>
      </InspectorSubheader>
      {overrides.length === 0 ? (
        <p className="text-2xs text-muted-foreground">{gt("Same as the main component.")}</p>
      ) : (
        <ul className="flex min-w-0 flex-col gap-1" aria-label={gt("Overrides")}>
          {overrides.map((override) => {
            const id = designInstanceOverrideId(override);
            // The root's name is the component's own; a nested layer says which one changed.
            const layerName =
              component && override.key !== component.layerId
                ? mainLayerName(work, component, override.key)
                : null;
            const { title, detail } = overrideParts(override);
            return (
              <li key={id} data-override={id} className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  className="-ms-1 flex min-w-0 flex-1 flex-col rounded-sm px-1 py-0.5 text-start outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => {
                    if (!component) return;
                    const layerId = instanceLayerFor(frame, rootId, component, override.key);
                    editor.select([{ kind: "layer", frameId: frame.id, layerId }]);
                  }}
                >
                  <span className="flex min-w-0 items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-xs">{title}</span>
                    {layerName ? (
                      <span className="max-w-[50%] shrink-0 truncate text-2xs text-muted-foreground">
                        {layerName}
                      </span>
                    ) : null}
                  </span>
                  <span className="truncate text-2xs text-muted-foreground">{detail}</span>
                </button>
                {readOnly ? null : (
                  <IconButton
                    label={gt("Reset {name}", { name: `${title}: ${detail}` })}
                    tooltip={gt("Reset")}
                    className="-me-1"
                    onClick={() => void change({ type: "reset", ...target, overrides: [id] })}
                  >
                    <RestoreIcon />
                  </IconButton>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </InspectorSection>
  );
}

function MainSection({
  editor,
  component,
  change,
}: {
  editor: CanvasEditorApi;
  component: CanvasComponent;
  change: Change;
}) {
  const gt = useGT();
  const { readOnly, work } = editor;
  const count = countComponentInstances(work, component.id);
  const variant = Object.entries(component.variant ?? {});
  const saveVariant = (entries: readonly (readonly [string, string])[]) =>
    void change({
      type: "update",
      id: component.id,
      variant: entries.length ? Object.fromEntries(entries) : null,
    });
  const addProperty = () => {
    const taken = new Set(variant.map(([key]) => key));
    let key = "property";
    for (let at = 2; taken.has(key); at++) key = `property${at}`;
    saveVariant([...variant, [key, "default"]]);
  };
  return (
    <InspectorSection title={gt("Main component")}>
      <div data-canvas-main-component={component.id} className="flex min-w-0 items-center gap-2">
        <MainComponentIcon aria-hidden className="size-3.5 shrink-0 text-(--canvas-accent)" />
        <ComponentTextField
          value={component.name}
          ariaLabel={gt("Component name")}
          disabled={readOnly}
          maxLength={80}
          className="flex-1"
          onCommit={(text) => {
            const name = text.trim();
            if (name && name !== component.name)
              void change({ type: "update", id: component.id, name });
          }}
        />
      </div>
      <p className="text-2xs text-muted-foreground tabular-nums">
        {gt("{count, plural, one {{count} instance} other {{count} instances}}", { count })}
      </p>
      <InspectorSubheader title={gt("Variant properties")} dimmed={variant.length === 0}>
        {readOnly ? null : (
          <IconButton
            label={gt("Add a variant property")}
            tooltip={gt("Add a variant property")}
            className="-me-1"
            onClick={addProperty}
          >
            <PlusIcon />
          </IconButton>
        )}
      </InspectorSubheader>
      {variant.map(([key, value], at) => (
        <div key={key} className="flex min-w-0 items-center gap-2" data-variant-property={key}>
          <InspectorRow>
            <ComponentTextField
              value={key}
              ariaLabel={gt("Property name")}
              disabled={readOnly}
              maxLength={40}
              onCommit={(text) => {
                const next = text.trim();
                if (next === key || !VARIANT_KEY.test(next) || variant.some(([k]) => k === next))
                  return;
                saveVariant(variant.map((entry, index) => (index === at ? [next, value] : entry)));
              }}
            />
            <ComponentTextField
              value={value}
              ariaLabel={gt("Value of {name}", { name: key })}
              disabled={readOnly}
              maxLength={40}
              onCommit={(text) => {
                const next = text.trim();
                if (next === value || !VARIANT_VALUE.test(next)) return;
                saveVariant(variant.map((entry, index) => (index === at ? [key, next] : entry)));
              }}
            />
          </InspectorRow>
          {readOnly ? null : (
            <IconButton
              label={gt("Remove {name}", { name: key })}
              tooltip={gt("Remove {name}", { name: key })}
              className="-mx-1"
              onClick={() => saveVariant(variant.filter((_, index) => index !== at))}
            >
              <MinusIcon />
            </IconButton>
          )}
        </div>
      ))}
    </InspectorSection>
  );
}

/**
 * A text field that saves on Enter or blur and reverts on Escape; text `onCommit` refuses (not a
 * valid name) leaves the saved value showing.
 */
function ComponentTextField({
  value,
  ariaLabel,
  disabled,
  maxLength,
  className,
  onCommit,
}: {
  value: string;
  ariaLabel: string;
  disabled: boolean;
  maxLength: number;
  className?: string;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const discard = useRef(false);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    onCommit(draft);
  };
  return (
    <span
      className={cn(INSPECTOR_FIELD_CLASS_NAME, className)}
      data-disabled={disabled ? "" : undefined}
    >
      <input
        aria-label={ariaLabel}
        className={INSPECTOR_INPUT_CLASS_NAME}
        disabled={disabled}
        spellCheck={false}
        maxLength={maxLength}
        value={draft ?? value}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          if (discard.current) {
            discard.current = false;
            setDraft(null);
          } else commit();
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          else if (event.key === "Escape") {
            discard.current = true;
            event.currentTarget.blur();
          }
        }}
      />
    </span>
  );
}
