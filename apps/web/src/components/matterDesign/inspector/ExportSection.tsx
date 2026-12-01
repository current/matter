import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import type { CanvasExportEntry, CanvasExportFormat } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronDownIcon, CopyIcon, EllipsisIcon, MinusIcon, PlusIcon } from "lucide-react";
import { Fragment, useEffect, useState } from "react";

import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import { Kbd } from "../../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut, MenuTrigger } from "../../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { selectionKey } from "../canvasStores";
import { exportEntriesOf, makeCanvasExportActions } from "../editor/canvasSelectionExport";
import { canvasShortcutLabelFor } from "../editor/canvasShortcuts";
import { canEncodeAvif } from "../lib/canvasExport";
import {
  EXPORT_SCALE_PRESETS,
  addExportEntry,
  exportRowsState,
  normalizeExportSuffix,
  parseExportScale,
  preferredExportFormat,
  rememberExportFormat,
  stepExportScale,
  withExportFormat,
  withExportScale,
  type CanvasExportQuality,
} from "../lib/canvasExportSettings";
import { IconButton } from "../ui/icon-button";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorMixedRow,
  InspectorRow,
  InspectorSection,
  InspectorSelect,
} from "./InspectorControls";
import { selectionName, type InspectorModel } from "./useInspectorModel";

const FORMAT_LABELS: Record<CanvasExportFormat, string> = {
  png: "PNG",
  jpg: "JPG",
  avif: "AVIF",
  webp: "WebP",
  pdf: "PDF",
};

export function ExportSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, readOnly } = model;
  const items = model.targets.map((target) => target.item);
  const lists = items.map((item) => exportEntriesOf(editor, item));
  const state = exportRowsState(lists);
  const actions = makeCanvasExportActions(editor, gt);
  const [pending, setPending] = useState<"files" | "pdf" | null>(null);
  const avif = useAvifSupport();

  /** Writes each node's rows; an empty list removes them, and the section dims. */
  const save = (next: (current: readonly CanvasExportEntry[]) => readonly CanvasExportEntry[]) =>
    void editor.run({
      kind: "exports",
      settings: items.map((item) => {
        const entries = next(exportEntriesOf(editor, item) ?? []);
        return { key: selectionKey(item), entries: entries.length > 0 ? entries : null };
      }),
    });
  // Editing a row rewrites the whole list on every selected node.
  const shared = state.kind === "rows" ? state.entries : [];
  const replaceRow = (index: number, entry: CanvasExportEntry) =>
    save(() => shared.map((row, at) => (at === index ? entry : row)));
  const add = () => {
    if (state.kind === "mixed") save(() => state.first);
    else save((current) => addExportEntry(current, preferredExportFormat()));
  };
  const run = async (kind: "files" | "pdf", task: () => Promise<unknown>) => {
    if (pending) return;
    setPending(kind);
    await task().finally(() => setPending(null));
  };
  const single = items.length === 1 ? items[0]! : null;
  const formats = (Object.keys(FORMAT_LABELS) as CanvasExportFormat[])
    .filter((format) => format !== "avif" || avif || shared.some((row) => row.format === "avif"))
    .map((format) => ({ value: format, label: FORMAT_LABELS[format] }));
  const hasPdf = lists.some((list) => list?.some((entry) => entry.format === "pdf"));

  const copyMenu = (
    <Menu>
      <MenuTrigger
        render={
          <IconButton label={gt("Copy to clipboard")} tooltip={gt("Copy to clipboard")}>
            <CopyIcon />
          </IconButton>
        }
      />
      <MenuPopup align="end">
        <MenuItem onClick={() => void actions.copyPng(items)}>
          {gt("Copy as PNG")}
          <MenuShortcut>{canvasShortcutLabelFor({ id: "copy-png" })}</MenuShortcut>
        </MenuItem>
        {single ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => void actions.copyCode(single, "tailwind")}>
              {gt("Copy as Tailwind")}
              <MenuShortcut>
                {canvasShortcutLabelFor({ id: "copy-code", format: "tailwind" })}
              </MenuShortcut>
            </MenuItem>
            <MenuItem onClick={() => void actions.copyCode(single, "css")}>
              {gt("Copy as React CSS")}
              <MenuShortcut>
                {canvasShortcutLabelFor({ id: "copy-code", format: "css" })}
              </MenuShortcut>
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
  const name = selectionName(model);

  return (
    <InspectorSection
      title={gt("Export")}
      empty={state.kind === "empty"}
      disabled={readOnly}
      onAdd={add}
      headerMenu={copyMenu}
      headerAction={
        <IconButton
          label={gt("Add export size")}
          tooltip={gt("Add export size")}
          className="-me-1"
          onClick={add}
        >
          <PlusIcon />
        </IconButton>
      }
    >
      <div className="-mt-1 flex flex-col gap-1">
        {state.kind === "mixed" ? (
          <InspectorMixedRow
            label={gt("Click to replace mixed export settings")}
            disabled={readOnly}
            onReplace={add}
          />
        ) : (
          shared.map((entry, index) => (
            // Rows are positional; two rows may hold the same values.
            // oxlint-disable-next-line no-array-index-key
            <div key={index} className="flex h-6 min-w-0 items-center gap-1">
              <ExportSizeField
                scale={entry.scale}
                disabled={readOnly || entry.format === "pdf"}
                onCommit={(scale) => replaceRow(index, withExportScale(entry, scale))}
              />
              <InspectorSelect
                ariaLabel={gt("Export format")}
                className="w-16 shrink-0"
                value={entry.format}
                options={formats}
                disabled={readOnly}
                onChange={(format) => {
                  rememberExportFormat(format);
                  replaceRow(index, withExportFormat(entry, format));
                }}
              />
              <ExportRowSettings
                entry={entry}
                disabled={readOnly}
                onChange={(next) => replaceRow(index, next)}
              />
              <IconButton
                label={gt("Remove export size")}
                tooltip={gt("Remove export size")}
                disabled={readOnly}
                onClick={() => save(() => shared.filter((_, at) => at !== index))}
              >
                <MinusIcon />
              </IconButton>
            </div>
          ))
        )}
        <Button
          size="xs"
          variant="secondary"
          className="mt-1 w-full"
          disabled={pending !== null}
          onClick={() => void run("files", () => actions.exportFiles(items))}
        >
          {pending === "files" ? <Spinner className="size-3.5" /> : null}
          <span className="truncate">
            {name !== null
              ? gt("Export {name}", { name })
              : gt(
                  "{count, plural, one {Export {count} element} other {Export {count} elements}}",
                  { count: items.length },
                )}
          </span>
          {name !== null && canvasShortcutLabelFor({ id: "export-files" }) ? (
            <Kbd className="shrink-0">{canvasShortcutLabelFor({ id: "export-files" })}</Kbd>
          ) : null}
        </Button>
        {items.length > 1 && hasPdf ? (
          <Button
            size="xs"
            variant="ghost"
            className="w-full"
            disabled={pending !== null}
            onClick={() => void run("pdf", () => actions.exportCombinedPdf(items))}
          >
            {pending === "pdf" ? <Spinner className="size-3.5" /> : null}
            <span className="truncate">{gt("Export combined PDF")}</span>
          </Button>
        ) : null}
      </div>
    </InspectorSection>
  );
}

function useAvifSupport() {
  const [supported, setSupported] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the browser once, asynchronously, whether its canvas can encode AVIF
  useEffect(() => {
    let live = true;
    void canEncodeAvif().then((value) => {
      if (live) setSupported(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return supported;
}

/** The Size field: free text with x, w, h and p units, arrow steps and a preset menu. */
function ExportSizeField({
  scale,
  disabled,
  onCommit,
}: {
  scale: string;
  disabled: boolean;
  onCommit: (scale: string) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (text: string) => {
    setDraft(null);
    const parsed = parseExportScale(text);
    if ("error" in parsed) {
      if (parsed.error === "zero")
        toastManager.add({ type: "error", title: gt("Scale cannot be 0") });
      return;
    }
    if (parsed.scale !== scale) onCommit(parsed.scale);
  };
  return (
    <div
      className={cn(INSPECTOR_FIELD_CLASS_NAME, "flex-1 pe-0.5")}
      data-disabled={disabled ? "" : undefined}
    >
      <input
        aria-label={gt("Export size")}
        className={INSPECTOR_INPUT_CLASS_NAME}
        disabled={disabled}
        value={draft ?? scale}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (draft !== null) commit(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit(event.currentTarget.value);
          } else if (event.key === "Escape") {
            setDraft(null);
            event.currentTarget.blur();
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            commit(stepExportScale(draft ?? scale, event.key === "ArrowUp" ? 1 : -1));
          }
        }}
      />
      <Menu>
        <MenuTrigger
          disabled={disabled}
          render={
            <IconButton
              label={gt("Size presets")}
              tooltip={gt("Size presets")}
              size="icon-micro"
              className="shrink-0"
            >
              <ChevronDownIcon />
            </IconButton>
          }
        />
        <MenuPopup align="start" width="content">
          {EXPORT_SCALE_PRESETS.map((group, at) => (
            <Fragment key={group[0]}>
              {at > 0 ? <MenuSeparator /> : null}
              {group.map((preset) => (
                <MenuItem key={preset} onClick={() => commit(preset)}>
                  {preset}
                </MenuItem>
              ))}
            </Fragment>
          ))}
        </MenuPopup>
      </Menu>
    </div>
  );
}

const QUALITIES: readonly CanvasExportQuality[] = ["high", "medium", "low"];

/** A row's settings: file suffix, colour space (display only) and PDF quality. */
function ExportRowSettings({
  entry,
  disabled,
  onChange,
}: {
  entry: CanvasExportEntry;
  disabled: boolean;
  onChange: (entry: CanvasExportEntry) => void;
}) {
  const gt = useGT();
  const [suffix, setSuffix] = useState<string | null>(null);
  const commitSuffix = (text: string) => {
    setSuffix(null);
    const next = normalizeExportSuffix(text);
    if (next !== entry.suffix) onChange({ ...entry, suffix: next });
  };
  const qualityLabels: Record<CanvasExportQuality, string> = {
    high: gt("High"),
    medium: gt("Medium"),
    low: gt("Low"),
  };
  return (
    <Popover>
      <PopoverTrigger
        disabled={disabled}
        render={
          <IconButton label={gt("Export settings")} tooltip={gt("Export settings")}>
            <EllipsisIcon />
          </IconButton>
        }
      />
      <PopoverPopup side="left" align="start" sideOffset={12} padding="compact">
        <div className="flex w-56 flex-col gap-1.5">
          <PopoverPrimitive.Title className="pb-0.5 text-xs font-medium">
            {gt("Settings")}
          </PopoverPrimitive.Title>
          <InspectorRow label={gt("File suffix")} columns={1}>
            <span className={INSPECTOR_FIELD_CLASS_NAME}>
              <input
                aria-label={gt("File suffix")}
                className={INSPECTOR_INPUT_CLASS_NAME}
                placeholder={gt("No suffix")}
                value={suffix ?? entry.suffix}
                maxLength={60}
                onChange={(event) => setSuffix(event.target.value)}
                onBlur={(event) => {
                  if (suffix !== null) commitSuffix(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commitSuffix(event.currentTarget.value);
                }}
              />
            </span>
          </InspectorRow>
          <InspectorRow label={gt("Color space")} columns={1}>
            <span className={INSPECTOR_FIELD_CLASS_NAME} data-disabled="">
              {/* oxlint-disable-next-line t3code/no-untranslated-copy -- color space names are standard identifiers */}
              {entry.format === "pdf" ? "sRGB" : "Display P3"}
            </span>
          </InspectorRow>
          {entry.format === "pdf" ? (
            <InspectorRow label={gt("Quality")} columns={1}>
              <InspectorSelect
                ariaLabel={gt("Quality")}
                value={entry.quality ?? "high"}
                options={QUALITIES.map((value) => ({ value, label: qualityLabels[value] }))}
                onChange={(quality) => onChange({ ...entry, quality })}
              />
            </InspectorRow>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
