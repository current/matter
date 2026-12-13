/* oxlint-disable react/no-array-index-key -- A grid input is identified by its coordinates. */
import { T, useGT } from "gt-react";
import { DownloadIcon, EllipsisIcon, PlusIcon, Table2Icon, Trash2Icon } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { cn } from "../../../lib/utils";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../ui/menu";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import {
  appendTable,
  editCell,
  MAX_TABLE_CELLS,
  pasteTable,
  readTableDocument,
  resizeTable,
  tableCsv,
  updateTable,
  type ArtifactTable,
} from "./matterArtifactTable.logic";

type Cell = { row: number; column: number };
type Axis = "row" | "column";

async function downloadWorkbook(table: ArtifactTable, filename: string) {
  const { artifactXlsxBytes, XLSX_MIME } = await import("@t3tools/shared/matterArtifactXlsx");
  downloadBlob(new Blob([artifactXlsxBytes(table)], { type: XLSX_MIME }), filename);
}

function columnName(index: number): string {
  const prefix = index < 26 ? "" : columnName(Math.floor(index / 26) - 1);
  return prefix + String.fromCharCode(65 + (index % 26));
}

function navigate(event: KeyboardEvent<HTMLInputElement>, row: number, column: number) {
  if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
  const input = event.currentTarget;
  if (event.key === "Enter") row += event.shiftKey ? -1 : 1;
  else if (event.shiftKey) return;
  else if (event.key === "ArrowDown") row++;
  else if (event.key === "ArrowUp") row--;
  else if (event.key === "ArrowLeft" && input.selectionStart === 0) column--;
  else if (event.key === "ArrowRight" && input.selectionEnd === input.value.length) column++;
  else return;
  const next = input.closest("tbody")?.rows[row]?.cells[column + 1]?.querySelector("input");
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.select();
}

function GridRow({
  row,
  cells,
  active,
  readOnly,
  onFocus,
  onEdit,
  onPaste,
}: {
  row: number;
  cells: string[];
  active: boolean;
  readOnly: boolean;
  onFocus: (cell: Cell) => void;
  onEdit: (row: number, column: number, value: string) => void;
  onPaste: (row: number, column: number, text: string) => void;
}) {
  const gt = useGT();
  return (
    <tr className={row === 0 ? "bg-muted/40 font-medium" : undefined}>
      <th
        scope="row"
        className={cn(
          "sticky start-0 border-e border-b bg-background px-2 text-center text-xs font-normal tabular-nums",
          active ? "text-primary" : "text-muted-foreground",
        )}
      >
        {row + 1}
      </th>
      {cells.map((value, column) => {
        const address = columnName(column) + (row + 1);
        return (
          <td key={column} className="border-e border-b p-0">
            <input
              aria-label={row === 0 ? gt`Header ${{ address }}` : gt`Cell ${{ address }}`}
              placeholder={row === 0 && !readOnly ? gt`Header` : undefined}
              value={value}
              readOnly={readOnly}
              autoComplete="off"
              spellCheck={false}
              className="block h-8 w-full min-w-28 scroll-mt-8 scroll-ms-12 bg-transparent px-2 text-sm tabular-nums outline-none placeholder:text-muted-foreground/70 focus:bg-background focus:ring-2 focus:ring-ring focus:ring-inset"
              onFocus={() => onFocus({ row, column })}
              onKeyDown={(event) => navigate(event, row, column)}
              onChange={(event) => onEdit(row, column, event.target.value)}
              onPaste={(event) => {
                const text = event.clipboardData.getData("text/plain");
                if (!/[\t\r\n]/.test(text)) return;
                event.preventDefault();
                onPaste(row, column, text);
              }}
            />
          </td>
        );
      })}
    </tr>
  );
}

export default function MatterBotArtifactTable({
  title,
  content,
  readOnly,
  selected,
  onSelect,
  onChange,
}: {
  title: string;
  content: string;
  readOnly: boolean;
  selected: number;
  onSelect: (index: number) => void;
  onChange: (content: string) => void;
}) {
  const gt = useGT();
  // Reuse the known cell boundaries while typing. A different draft or revision always reparses.
  const [cached, setCached] = useState(() => readTableDocument(content));
  const doc = cached.content === content ? cached : readTableDocument(content);
  const index = selected < doc.tables.length ? selected : 0;
  const table = doc.tables[index];
  const [active, setActive] = useState<Cell>({ row: 0, column: 0 });
  const [removing, setRemoving] = useState<Axis | null>(null);
  const [error, setError] = useState("");
  const body = useRef<HTMLTableSectionElement>(null);
  const focusAfterResize = (row: number, column: number) => {
    requestAnimationFrame(() =>
      body.current?.rows[row]?.cells[column + 1]?.querySelector("input")?.focus(),
    );
  };
  const select = (value: number) => {
    setActive({ row: 0, column: 0 });
    setRemoving(null);
    setError("");
    onSelect(value);
  };
  const commit = (next: typeof doc) => {
    if (readOnly) return;
    setError("");
    setCached(next);
    onChange(next.content);
  };
  const add = () => {
    const next = appendTable(content);
    if (!next) {
      setError(gt`Couldn’t add a table. Check for an unclosed block in Markdown.`);
      return;
    }
    select(next.tables.length - 1);
    commit(next);
    focusAfterResize(0, 0);
  };
  const change = (next: ArtifactTable) => commit(updateTable(doc, index, next));
  const focus = useStableCallback((cell: Cell) => {
    setActive(cell);
    setRemoving(null);
    setError("");
  });
  const edit = useStableCallback((row: number, column: number, value: string) => {
    if (table) change(editCell(table, row, column, value));
  });
  const paste = useStableCallback((row: number, column: number, text: string) => {
    if (!table || readOnly) return;
    const next = pasteTable(table, row, column, text);
    if (next === "occupied") setError(gt`Paste into empty cells to keep existing values.`);
    else if (next === "invalid")
      setError(gt`Paste a rectangle of single-line cells separated by tabs.`);
    else if (next === "large") setError(gt`This selection is too large for the table.`);
    else change(next);
  });
  const unsupported = doc.unsupported ? (
    <p className="px-4 py-2 text-xs text-muted-foreground" role="status">
      <T>
        Some tables need Markdown editing. Use standalone tables with equal row widths and up to
        5,000 cells.
      </T>
    </p>
  ) : null;
  const alert = error ? (
    <p className="px-4 py-2 text-xs text-destructive-foreground" role="alert">
      {error}
    </p>
  ) : null;
  if (!table)
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Table2Icon />
          </EmptyMedia>
          <EmptyTitle>
            <T>No editable tables</T>
          </EmptyTitle>
          {!readOnly && !unsupported ? (
            <EmptyDescription>
              <T>
                Add a table at the end of this document, then type or paste cells from a
                spreadsheet.
              </T>
            </EmptyDescription>
          ) : null}
        </EmptyHeader>
        {unsupported}
        {!readOnly ? (
          <Button size="sm" variant="outline" onClick={add}>
            <PlusIcon />
            <T>Add table</T>
          </Button>
        ) : null}
        {alert}
      </Empty>
    );
  const width = table.divider.cells.length;
  const height = table.rows.length;
  const options = doc.tables.map((_, i) => ({ value: i, label: gt`Table ${{ number: i + 1 }}` }));
  const resize = (axis: Axis, remove?: number) => {
    const next = resizeTable(table, axis, remove);
    if (next.rows.length * next.divider.cells.length > MAX_TABLE_CELLS) {
      setError(gt`Tables can have up to 5,000 cells.`);
      return;
    }
    setRemoving(null);
    change(next);
    const row =
      axis === "row" && remove === undefined ? height : Math.min(active.row, next.rows.length - 1);
    const column =
      axis === "column" && remove === undefined
        ? width
        : Math.min(active.column, next.divider.cells.length - 1);
    setActive({ row, column });
    focusAfterResize(row, column);
  };
  const download = async (format: "csv" | "xlsx") => {
    setError("");
    const name =
      title
        .trim()
        .replace(/[\\/:*?"<>|]/g, "-")
        .replace(/^\.+|\.(md|csv|xlsx)$/gi, "") || "table";
    const suffix = doc.tables.length > 1 ? "-" + (index + 1) : "";
    const filename = name + suffix + "." + format;
    if (format === "csv") {
      downloadBlob(
        new Blob(["\uFEFF", tableCsv(table)], { type: "text/csv;charset=utf-8" }),
        filename,
      );
      return;
    }
    try {
      await downloadWorkbook(table, filename);
    } catch {
      setError(gt`Couldn’t export this table to Excel. Try CSV instead.`);
    }
  };
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-1 px-3 py-2">
        {options.length > 1 ? (
          <Select
            items={options}
            value={index}
            onValueChange={(value) => {
              if (value !== null) select(value);
            }}
          >
            <SelectTrigger variant="ghost" size="xs" aria-label={gt`Choose table`}>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup align="start">
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
        {!readOnly ? (
          <>
            <Button
              variant="ghost"
              size="xs"
              aria-label={gt`Add row`}
              onClick={() => resize("row")}
            >
              <PlusIcon />
              <T>Row</T>
            </Button>
            <Button
              variant="ghost"
              size="xs"
              aria-label={gt`Add column`}
              onClick={() => resize("column")}
            >
              <PlusIcon />
              <T>Column</T>
            </Button>
          </>
        ) : null}
        <div className="ms-auto" />
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="xs" aria-label={gt`Export table`} />}>
            <DownloadIcon />
            <T>Export</T>
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => void download("xlsx")}>
              <T>Excel (.xlsx)</T>
            </MenuItem>
            <MenuItem onClick={() => void download("csv")}>
              <T>CSV</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
        {!readOnly ? (
          <Menu>
            <MenuTrigger
              render={<Button variant="ghost" size="icon-xs" aria-label={gt`Table actions`} />}
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={add}>
                <PlusIcon />
                <T>Add table at end</T>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                disabled={active.row === 0}
                onClick={() => setRemoving("row")}
              >
                <Trash2Icon />
                {active.row === 0 ? gt`Delete row` : gt`Delete row ${{ row: active.row + 1 }}…`}
              </MenuItem>
              <MenuItem
                variant="destructive"
                disabled={width === 1}
                onClick={() => setRemoving("column")}
              >
                <Trash2Icon />
                {gt`Delete column ${{ column: columnName(active.column) }}…`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      {removing && !readOnly ? (
        <div
          className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2 text-xs"
          role="alert"
        >
          <span className="me-auto">
            {removing === "row"
              ? gt`Delete row ${{ row: active.row + 1 }}?`
              : gt`Delete column ${{ column: columnName(active.column) }}?`}
          </span>
          <Button size="xs" variant="outline" onClick={() => setRemoving(null)}>
            <T>Cancel</T>
          </Button>
          <Button
            size="xs"
            variant="destructive"
            onClick={() => resize(removing, active[removing])}
          >
            <T>Delete</T>
          </Button>
        </div>
      ) : null}
      {alert}
      <div key={index} className="min-h-0 flex-1 overflow-auto border-t">
        <table
          className="w-full border-separate border-spacing-0 text-sm"
          aria-label={options[index]?.label}
        >
          <thead className="sticky top-0 z-10 bg-background text-xs text-muted-foreground">
            <tr>
              <th aria-hidden className="sticky start-0 w-10 border-e border-b bg-background" />
              {table.divider.cells.map((_, column) => (
                <th
                  key={column}
                  scope="col"
                  className={cn(
                    "h-6 border-e border-b bg-muted/40 font-normal",
                    column === active.column && "text-primary",
                  )}
                >
                  {columnName(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={body}>
            {table.rows.map(({ cells }, row) => (
              <GridRow
                key={row}
                row={row}
                cells={cells}
                active={active.row === row}
                readOnly={readOnly}
                onFocus={focus}
                onEdit={edit}
                onPaste={paste}
              />
            ))}
          </tbody>
        </table>
      </div>
      {unsupported}
    </>
  );
}
