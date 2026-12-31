import { useRef } from "react";
import {
  CANVAS_MAX_TOKEN_MODES,
  type CanvasTokenMode,
  type CanvasTokenOperation,
  type CanvasWork,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { designTokenModes } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT, plural, part } from "gt-react";
import { MoonIcon, Settings2Icon, StarIcon, SunIcon, Trash2Icon } from "lucide-react";

import { ensureLocalApi } from "~/localApi";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../ui/popover";
import { IconButton } from "../ui/icon-button";
import { SegmentedPicker } from "../ui/SegmentedPicker";
import { InspectorRow, InspectorSelect } from "./InspectorControls";
import { TokenTextField } from "./TokenFields";

/** Segments while every name fits the inspector's width, else a select. */
const fitsSegments = (modes: readonly CanvasTokenMode[]) =>
  modes.length <= 2 || (modes.length === 3 && modes.every((mode) => mode.name.length <= 8));

/** The mode the work renders in: its chosen one while it still exists, else the default. */
export function activeTokenMode(work: Pick<CanvasWork, "tokenModes" | "tokenTheme">): string {
  const modes = designTokenModes(work);
  return modes.some((mode) => mode.id === work.tokenTheme) ? work.tokenTheme! : modes[0]!.id;
}

export const tokenModeName = (modes: readonly CanvasTokenMode[], id: string) =>
  modes.find((mode) => mode.id === id)?.name ?? id;

/** A free ID for a mode named `name`: `High contrast` becomes `high-contrast`. */
function tokenModeIdFor(name: string, taken: readonly string[]): string {
  const base =
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+/, "")
      .slice(0, 28)
      .replace(/-+$/, "") || "mode";
  let id = base;
  for (let suffix = 2; taken.includes(id); suffix++) id = `${base}-${suffix}`;
  return id;
}

const MODE_ICONS: Record<string, typeof SunIcon> = { light: SunIcon, dark: MoonIcon };

/** The work's modes: add, rename, make one the default, delete the others. */
function TokenModesPopover({
  work,
  apply,
}: {
  work: CanvasWork;
  apply: (operations: readonly CanvasTokenOperation[]) => Promise<boolean>;
}) {
  const popoverAnchorRef = useRef<HTMLButtonElement>(null);
  const gt = useGT();
  const modes = designTokenModes(work);
  const full = modes.length >= CANVAS_MAX_TOKEN_MODES;
  const remove = async (mode: CanvasTokenMode) => {
    const used = (work.tokens ?? []).filter((token) => token.modes?.[mode.id] !== undefined).length;
    if (
      used > 0 &&
      !(await ensureLocalApi().dialogs.confirm(
        gt`${plural(
          { count: used },
          {
            one: part`Delete “${{ name: mode.name }}” and its value in ${{ count: used }} token?`,
            other: part`Delete “${{ name: mode.name }}” and its values in ${{ count: used }} tokens?`,
          },
        )}`,
        { variant: "destructive" },
      ))
    )
      return;
    void apply([{ type: "delete_mode", mode: mode.id }]);
  };
  return (
    <Popover>
      <PopoverTrigger
        ref={popoverAnchorRef}
        render={
          <IconButton label={gt`Edit modes`} tooltip={gt`Edit modes`} className="-me-1">
            <Settings2Icon />
          </IconButton>
        }
      />
      <PopoverPopup
        side="left"
        align="start"
        sideOffset={INSPECTOR_POPOVER_GAP}
        anchor={() => inspectorEdgeAnchor(popoverAnchorRef.current)}
        variant="solid"
      >
        <div className="flex w-64 flex-col gap-1.5">
          <PopoverTitle className="mb-0.5">{gt`Modes`}</PopoverTitle>
          <ul className="flex flex-col gap-1.5">
            {modes.map((mode, index) => (
              <li key={mode.id} className="flex min-w-0 list-none items-center gap-1">
                <div className="min-w-0 flex-1">
                  <TokenTextField
                    ariaLabel={gt`Name of mode ${{ name: mode.name }}`}
                    value={mode.name}
                    onCommit={(text) => {
                      const label = text.trim();
                      if (label) void apply([{ type: "rename_mode", mode: mode.id, label }]);
                    }}
                  />
                </div>
                {index === 0 ? (
                  <span className="w-13 shrink-0 text-center text-2xs text-muted-foreground">
                    {gt({ context: "the default design token mode" })`Default`}
                  </span>
                ) : (
                  <div className="flex w-13 shrink-0 justify-center gap-1">
                    <IconButton
                      label={gt`Make ${{ name: mode.name }} the default`}
                      tooltip={gt`Make default`}
                      onClick={() => void apply([{ type: "default_mode", mode: mode.id }])}
                    >
                      <StarIcon />
                    </IconButton>
                    <IconButton
                      label={gt`Delete mode ${{ name: mode.name }}`}
                      tooltip={gt`Delete mode`}
                      onClick={() => void remove(mode)}
                    >
                      <Trash2Icon />
                    </IconButton>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <TokenTextField
            ariaLabel={gt`New mode`}
            placeholder={full ? gt`No more modes` : gt`New mode`}
            value=""
            disabled={full}
            onCommit={(text) => {
              const label = text.trim();
              if (!label) return;
              const mode = tokenModeIdFor(
                label,
                modes.map((item) => item.id),
              );
              void apply([{ type: "add_mode", mode, label }]);
            }}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** The mode the work renders in, and the editor of its modes. */
export function TokenModeSwitcher({
  work,
  readOnly,
  apply,
  setMode,
}: {
  work: CanvasWork;
  readOnly: boolean;
  apply: (operations: readonly CanvasTokenOperation[]) => Promise<boolean>;
  setMode: (mode: string) => void;
}) {
  const gt = useGT();
  const modes = designTokenModes(work);
  const active = activeTokenMode(work);
  const change = (next: string) => {
    if (next !== active) setMode(next);
  };
  return (
    <InspectorRow
      columns={1}
      trailing={readOnly ? null : <TokenModesPopover work={work} apply={apply} />}
    >
      {fitsSegments(modes) ? (
        <SegmentedPicker<string>
          ariaLabel={gt`Token mode`}
          value={active}
          disabled={readOnly}
          options={modes.map((mode) => {
            const Icon = MODE_ICONS[mode.id];
            return {
              value: mode.id,
              label: mode.name,
              ...(Icon ? { icon: <Icon className="size-3.5" /> } : {}),
            };
          })}
          onValueChange={change}
        />
      ) : (
        <InspectorSelect<string>
          ariaLabel={gt`Token mode`}
          value={active}
          disabled={readOnly}
          options={modes.map((mode) => ({ value: mode.id, label: mode.name }))}
          onChange={change}
        />
      )}
    </InspectorRow>
  );
}

/** "" follows the next level up (the page's or the work's mode). */
const FOLLOW = "";

/** A page's or frame's own mode, or none to follow the level above (`inheritLabel`). */
export function TokenModeSelect({
  work,
  value,
  mixed = false,
  inheritLabel,
  ariaLabel,
  disabled,
  onChange,
}: {
  work: CanvasWork;
  value: string | null;
  mixed?: boolean;
  inheritLabel: string;
  ariaLabel: string;
  disabled: boolean;
  onChange: (mode: string | null) => void;
}) {
  const gt = useGT();
  const modes = designTokenModes(work);
  return (
    <InspectorRow
      label={gt({ context: "the design token mode a page or frame uses" })`Mode`}
      columns={1}
    >
      <InspectorSelect<string>
        ariaLabel={ariaLabel}
        value={value ?? FOLLOW}
        mixed={mixed}
        disabled={disabled}
        options={[
          { value: FOLLOW, label: inheritLabel },
          ...modes.map((mode) => ({ value: mode.id, label: mode.name })),
        ]}
        onChange={(next) => onChange(next === FOLLOW ? null : next)}
      />
    </InspectorRow>
  );
}
