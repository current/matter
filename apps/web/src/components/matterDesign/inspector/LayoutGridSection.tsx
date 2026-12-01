// A selected frame's layout grid: stretched columns and rows, each with count, gutter and
// margin, shown or hidden (⇧G), or removed. Editor guides only: the design never renders them.

import {
  DESIGN_FRAME_MAX_HEIGHT,
  type DesignLayoutGrid,
  type DesignLayoutGridTrack,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowLeftToLineIcon,
  ArrowUpToLineIcon,
  EyeIcon,
  EyeOffIcon,
  HashIcon,
  MinusIcon,
  PlusIcon,
  SeparatorHorizontalIcon,
  SeparatorVerticalIcon,
} from "lucide-react";
import { canvasShortcutLabelFor } from "../editor/canvasShortcuts";
import { defaultLayoutGrid } from "../editor/canvasLayoutGrid";
import { ShortcutTooltip } from "../editor/ShortcutTooltip";
import { IconButton } from "../ui/icon-button";
import {
  InspectorIcon,
  InspectorNumberField,
  InspectorRow,
  InspectorSection,
  InspectorSubheader,
} from "./InspectorControls";
import type { InspectorModel } from "./useInspectorModel";

type Axis = "columns" | "rows";
const DEFAULT_TRACK: DesignLayoutGridTrack = { count: 4, gutter: 20, margin: 20 };

export function LayoutGridSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, targets, readOnly } = model;
  const only = targets.length === 1 ? targets[0]!.item : null;
  const frame = only?.kind === "frame" ? editor.frame(only.frameId) : undefined;
  if (!frame) return null;
  const grid = frame.layoutGrid;
  const save = (layoutGrid: DesignLayoutGrid | null) =>
    void editor.run({ kind: "layout", frames: [{ id: frame.id, layoutGrid }] });
  const setTrack = (axis: Axis, track: DesignLayoutGridTrack | null) => {
    if (!grid) return;
    const columns = axis === "columns" ? track : (grid.columns ?? null);
    const rows = axis === "rows" ? track : (grid.rows ?? null);
    // A grid left with neither columns nor rows is removed.
    save(
      columns || rows
        ? { visible: grid.visible, ...(columns ? { columns } : {}), ...(rows ? { rows } : {}) }
        : null,
    );
  };
  const shortcut = canvasShortcutLabelFor({ id: "toggle-layout-grid" });
  const visibilityLabel = grid?.visible ? gt("Hide layout grid") : gt("Show layout grid");

  const trackFields = (axis: Axis, track: DesignLayoutGridTrack) => {
    const field = (
      key: keyof DesignLayoutGridTrack,
      label: string,
      icon: typeof HashIcon,
      min: number,
      max: number,
    ) => (
      <InspectorNumberField
        label={<InspectorIcon icon={icon} />}
        labelTooltip={label}
        ariaLabel={label}
        value={track[key]}
        min={min}
        max={max}
        disabled={readOnly}
        onCommit={(input) => {
          if (input.kind !== "length") return;
          const value = Math.round(Math.min(max, Math.max(min, input.value)));
          if (value !== track[key]) setTrack(axis, { ...track, [key]: value });
        }}
      />
    );
    const columns = axis === "columns";
    return (
      <InspectorRow columns={3}>
        {field("count", columns ? gt("Columns") : gt("Rows"), HashIcon, 1, 48)}
        {field(
          "gutter",
          gt("Gutter"),
          columns ? SeparatorVerticalIcon : SeparatorHorizontalIcon,
          0,
          DESIGN_FRAME_MAX_HEIGHT,
        )}
        {field(
          "margin",
          gt("Margin"),
          columns ? ArrowLeftToLineIcon : ArrowUpToLineIcon,
          0,
          DESIGN_FRAME_MAX_HEIGHT,
        )}
      </InspectorRow>
    );
  };

  const trackBlock = (axis: Axis) => {
    const track = grid?.[axis];
    const title = axis === "columns" ? gt("Columns") : gt("Rows");
    const action = track ? gt("Remove {name}", { name: title }) : gt("Add {name}", { name: title });
    return (
      <div className="flex flex-col gap-2">
        <InspectorSubheader title={title} dimmed={!track}>
          {readOnly ? null : (
            <IconButton
              label={action}
              tooltip={action}
              className="-me-1"
              onClick={() => setTrack(axis, track ? null : DEFAULT_TRACK)}
            >
              {track ? <MinusIcon className="size-3.5" /> : <PlusIcon className="size-3.5" />}
            </IconButton>
          )}
        </InspectorSubheader>
        {track ? trackFields(axis, track) : null}
      </div>
    );
  };

  return (
    <InspectorSection
      title={gt("Layout grid")}
      empty={!grid}
      disabled={readOnly}
      onAdd={() => save(defaultLayoutGrid(frame.width))}
      headerAction={
        grid ? (
          <>
            <IconButton
              label={visibilityLabel}
              tooltip={<ShortcutTooltip label={visibilityLabel} shortcut={shortcut} />}
              onClick={() => save({ ...grid, visible: !grid.visible })}
            >
              {grid.visible ? (
                <EyeIcon className="size-3.5" />
              ) : (
                <EyeOffIcon className="size-3.5" />
              )}
            </IconButton>
            <IconButton
              label={gt("Remove layout grid")}
              tooltip={gt("Remove layout grid")}
              className="-me-1"
              onClick={() => save(null)}
            >
              <MinusIcon className="size-3.5" />
            </IconButton>
          </>
        ) : null
      }
    >
      {trackBlock("columns")}
      {trackBlock("rows")}
    </InspectorSection>
  );
}
