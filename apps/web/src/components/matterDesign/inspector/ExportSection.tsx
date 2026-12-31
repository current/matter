import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import {
  CANVAS_VIDEO_FPS,
  type CanvasExportEntry,
  type CanvasExportFormat,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { useGT, plural, part } from "gt-react";
import { ChevronDownIcon, CopyIcon, EllipsisIcon, MinusIcon, PlusIcon } from "lucide-react";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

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
  isVideoExportFormat,
  normalizeExportSuffix,
  parseExportScale,
  parseVideoSeconds,
  preferredExportFormat,
  rememberExportFormat,
  stepExportScale,
  withExportFormat,
  withExportScale,
  type CanvasExportQuality,
} from "../lib/canvasExportSettings";
import {
  canEncodeCanvasVideo,
  canvasVideoExportProgress,
  subscribeCanvasVideoExport,
  type CanvasVideoExportProgress,
} from "../lib/canvasVideoExport";
import { IconButton } from "../ui/icon-button";
import {
  INSPECTOR_FIELD_CLASS_NAME,
  INSPECTOR_INPUT_CLASS_NAME,
  InspectorMixedRow,
  InspectorSection,
  InspectorSelect,
} from "./InspectorControls";
import { INSPECTOR_POPOVER_GAP, inspectorEdgeAnchor } from "./inspectorPopoverAnchor";
import { selectionName, type InspectorModel } from "./useInspectorModel";

const FORMAT_LABELS: Record<CanvasExportFormat, string> = {
  png: "PNG",
  jpg: "JPG",
  avif: "AVIF",
  webp: "WebP",
  pdf: "PDF",
  mp4: "MP4",
  webm: "WebM",
};

/** Formats offered only where this browser can encode them. */
type GatedFormat = "avif" | "mp4" | "webm";
const GATED_FORMATS: readonly GatedFormat[] = ["avif", "mp4", "webm"];
const isGatedFormat = (format: CanvasExportFormat): format is GatedFormat =>
  (GATED_FORMATS as readonly string[]).includes(format);

export function ExportSection({ model }: { model: InspectorModel }) {
  const gt = useGT();
  const { editor, readOnly } = model;
  const items = model.targets.map((target) => target.item);
  const lists = items.map((item) => exportEntriesOf(editor, item));
  const state = exportRowsState(lists);
  const actions = makeCanvasExportActions(editor);
  const [pending, setPending] = useState<"files" | "pdf" | null>(null);
  const encodable = useEncodableFormats();
  const video = useSyncExternalStore(subscribeCanvasVideoExport, canvasVideoExportProgress);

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
    .filter(
      (format) =>
        !isGatedFormat(format) ||
        encodable.has(format) ||
        shared.some((row) => row.format === format),
    )
    .map((format) => ({ value: format, label: FORMAT_LABELS[format] }));
  const hasPdf = lists.some((list) => list?.some((entry) => entry.format === "pdf"));

  const copyMenu = (
    <Menu>
      <MenuTrigger
        render={
          <IconButton label={gt`Copy to clipboard`} tooltip={gt`Copy to clipboard`}>
            <CopyIcon />
          </IconButton>
        }
      />
      <MenuPopup align="end">
        <MenuItem onClick={() => void actions.copyPng(items)}>
          {gt`Copy as PNG`}
          <MenuShortcut>{canvasShortcutLabelFor({ id: "copy-png" })}</MenuShortcut>
        </MenuItem>
        {single ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={() => void actions.copyCode(single, "tailwind")}>
              {gt`Copy as Tailwind`}
              <MenuShortcut>
                {canvasShortcutLabelFor({ id: "copy-code", format: "tailwind" })}
              </MenuShortcut>
            </MenuItem>
            <MenuItem onClick={() => void actions.copyCode(single, "css")}>
              {gt`Copy as React CSS`}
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
      title={gt`Export`}
      empty={state.kind === "empty"}
      disabled={readOnly}
      onAdd={add}
      headerMenu={copyMenu}
      headerAction={
        <IconButton
          label={gt`Add export size`}
          tooltip={gt`Add export size`}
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
            label={gt`Click to replace mixed export settings`}
            disabled={readOnly}
            onReplace={add}
          />
        ) : (
          shared.map((entry, index) => (
            // Rows are positional; two rows may hold the same values.
            // oxlint-disable-next-line no-array-index-key
            <div key={index} className="flex h-6 min-w-0 items-center gap-1" data-export-row="">
              <ExportSizeField
                scale={entry.scale}
                disabled={readOnly || entry.format === "pdf"}
                onCommit={(scale) => replaceRow(index, withExportScale(entry, scale))}
              />
              <InspectorSelect
                ariaLabel={gt`Export format`}
                className="w-16 shrink-0"
                value={entry.format}
                options={formats}
                disabled={readOnly}
                onChange={(format) => {
                  // Rows added later default to images, never to a video.
                  if (!isVideoExportFormat(format)) rememberExportFormat(format);
                  replaceRow(index, withExportFormat(entry, format));
                }}
              />
              <ExportRowSettings
                entry={entry}
                disabled={readOnly}
                onChange={(next) => replaceRow(index, next)}
              />
              <IconButton
                label={gt`Remove export size`}
                tooltip={gt`Remove export size`}
                disabled={readOnly}
                onClick={() => save(() => shared.filter((_, at) => at !== index))}
              >
                <MinusIcon />
              </IconButton>
            </div>
          ))
        )}
        {video ? (
          <VideoExportProgress {...video} />
        ) : (
          <Button
            size="xs"
            variant="secondary"
            className="mt-1 w-full"
            disabled={pending !== null}
            // A video shows its progress in this section, so it needs no progress toast too.
            onClick={() =>
              void run("files", () =>
                actions.exportFiles(items, {
                  inlineProgress: shared.some((row) => isVideoExportFormat(row.format)),
                }),
              )
            }
          >
            {pending === "files" ? <Spinner className="size-3.5" /> : null}
            <span className="truncate">
              {name !== null
                ? gt`Export ${{ name }}`
                : gt`${plural(
                    { count: items.length },
                    {
                      one: part`Export ${{ count: items.length }} element`,
                      other: part`Export ${{ count: items.length }} elements`,
                    },
                  )}`}
            </span>
            {name !== null && canvasShortcutLabelFor({ id: "export-files" }) ? (
              <Kbd className="shrink-0">{canvasShortcutLabelFor({ id: "export-files" })}</Kbd>
            ) : null}
          </Button>
        )}
        {items.length > 1 && hasPdf ? (
          <Button
            size="xs"
            variant="ghost"
            className="w-full"
            disabled={pending !== null}
            onClick={() => void run("pdf", () => actions.exportCombinedPdf(items))}
          >
            {pending === "pdf" ? <Spinner className="size-3.5" /> : null}
            <span className="truncate">{gt`Export combined PDF`}</span>
          </Button>
        ) : null}
      </div>
    </InspectorSection>
  );
}

/** The running video export in place of the Export button: its progress and Cancel. */
function VideoExportProgress({ done, total, cancel }: CanvasVideoExportProgress) {
  const gt = useGT();
  const percent = total > 0 ? Math.floor((done / total) * 100) : 0;
  const label = gt`Exporting video… ${{ percent }}%`;
  return (
    <div className="mt-1 flex flex-col gap-1">
      <div className="flex h-6 min-w-0 items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums">
          {label}
        </span>
        <Button size="xs" variant="ghost-muted" className="-me-1.5 shrink-0" onClick={cancel}>
          {gt`Cancel`}
        </Button>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 overflow-hidden rounded-full bg-foreground/12"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** The browser's answer once known: the section mounts on every selection. */
let encodableFormats: ReadonlySet<GatedFormat> | null = null;

function useEncodableFormats() {
  const [supported, setSupported] = useState<ReadonlySet<GatedFormat>>(
    () => encodableFormats ?? new Set(),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the browser once, asynchronously, whether its canvas encodes AVIF and its WebCodecs encode MP4 and WebM
  useEffect(() => {
    if (encodableFormats) return;
    let live = true;
    void Promise.all([
      canEncodeAvif(),
      canEncodeCanvasVideo("mp4"),
      canEncodeCanvasVideo("webm"),
    ]).then((answers) => {
      encodableFormats = new Set(GATED_FORMATS.filter((_, index) => answers[index]));
      if (live) setSupported(encodableFormats);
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
        toastManager.add({ type: "error", title: gt`Scale cannot be 0` });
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
        aria-label={gt`Export size`}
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
              label={gt`Size presets`}
              tooltip={gt`Size presets`}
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

/** A settings row whose label column fits "Color space" and "Frame rate" whole. */
function SettingRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="w-20 shrink-0 truncate text-xs text-muted-foreground">{label}</span>
      <div className="grid min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** A row's settings: file suffix, colour space (display only), PDF quality, video length and rate. */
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
  const [seconds, setSeconds] = useState<string | null>(null);
  const isVideo = isVideoExportFormat(entry.format);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const commitSeconds = (text: string) => {
    setSeconds(null);
    const parsed = parseVideoSeconds(text);
    if (parsed === "invalid" || parsed === (entry.durationMs ?? null)) return;
    const { durationMs: _durationMs, ...rest } = entry;
    onChange(parsed === null ? rest : { ...rest, durationMs: parsed });
  };
  const commitSuffix = (text: string) => {
    setSuffix(null);
    const next = normalizeExportSuffix(text);
    if (next !== entry.suffix) onChange({ ...entry, suffix: next });
  };
  const qualityLabels: Record<CanvasExportQuality, string> = {
    high: gt`High`,
    medium: gt`Medium`,
    low: gt`Low`,
  };
  return (
    <Popover>
      <PopoverTrigger
        ref={triggerRef}
        disabled={disabled}
        render={
          <IconButton label={gt`Export settings`} tooltip={gt`Export settings`}>
            <EllipsisIcon />
          </IconButton>
        }
      />
      {/* Beside the whole row, as the colour popover sits, so it never covers its own row. */}
      <PopoverPopup
        side="left"
        align="start"
        sideOffset={INSPECTOR_POPOVER_GAP}
        padding="compact"
        variant="solid"
        anchor={() =>
          inspectorEdgeAnchor(
            triggerRef.current?.closest("[data-export-row]") ?? triggerRef.current,
          )
        }
      >
        <div className="flex w-60 flex-col gap-1.5">
          <PopoverPrimitive.Title className="pb-0.5 text-xs font-medium">
            {gt`Export settings`}
          </PopoverPrimitive.Title>
          <SettingRow label={gt`File suffix`}>
            <span className={INSPECTOR_FIELD_CLASS_NAME}>
              <input
                aria-label={gt`File suffix`}
                className={INSPECTOR_INPUT_CLASS_NAME}
                placeholder={gt`No suffix`}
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
          </SettingRow>
          {/* Fixed by the format, so it reads as a fact, set in line with the fields' text. */}
          <SettingRow label={gt`Color space`}>
            <span className="flex h-6 min-w-0 items-center truncate px-1.75 text-xs text-foreground">
              {/* oxlint-disable-next-line t3code/no-untranslated-copy -- color space names are standard identifiers */}
              {entry.format === "pdf" || isVideo ? "sRGB" : "Display P3"}
            </span>
          </SettingRow>
          {entry.format === "pdf" ? (
            <SettingRow label={gt`Quality`}>
              <InspectorSelect
                ariaLabel={gt`Quality`}
                value={entry.quality ?? "high"}
                options={QUALITIES.map((value) => ({ value, label: qualityLabels[value] }))}
                onChange={(quality) => onChange({ ...entry, quality })}
              />
            </SettingRow>
          ) : null}
          {isVideo ? (
            <>
              <SettingRow label={gt`Duration`}>
                <span className={INSPECTOR_FIELD_CLASS_NAME}>
                  <input
                    aria-label={gt`Duration (seconds)`}
                    className={INSPECTOR_INPUT_CLASS_NAME}
                    inputMode="decimal"
                    placeholder={gt({ context: "video length: the motion's own length" })`Auto`}
                    value={
                      seconds ??
                      (entry.durationMs === undefined ? "" : String(entry.durationMs / 1000))
                    }
                    onChange={(event) => setSeconds(event.target.value)}
                    onBlur={(event) => {
                      if (seconds !== null) commitSeconds(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitSeconds(event.currentTarget.value);
                    }}
                  />
                  <span className="shrink-0 select-none text-muted-foreground">
                    {gt({ context: "unit: seconds" })`s`}
                  </span>
                </span>
              </SettingRow>
              <SettingRow label={gt`Frame rate`}>
                <InspectorSelect
                  ariaLabel={gt`Frame rate`}
                  value={String(entry.fps ?? 30)}
                  options={CANVAS_VIDEO_FPS.map((fps) => ({
                    value: String(fps),
                    label: gt`${{ fps }} fps`,
                  }))}
                  onChange={(value) => {
                    const fps = CANVAS_VIDEO_FPS.find((option) => String(option) === value);
                    if (fps) onChange({ ...entry, fps });
                  }}
                />
              </SettingRow>
            </>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
