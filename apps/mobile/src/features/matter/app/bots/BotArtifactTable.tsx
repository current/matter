import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import {
  appendTable,
  editCell,
  MAX_TABLE_CELLS,
  pasteTable,
  readTableDocument,
  resizeTable,
  updateTable,
  type ArtifactTable,
} from "@t3tools/shared/matterArtifactTable";
import { useGT, useLocale } from "gt-react-native";
import { type Ref, useRef, useState } from "react";
import { Keyboard, StyleSheet, TextInput, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MButton } from "../ui/MButton";
import { MRow } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { exceedsArtifactLimit, type TableFormat } from "./BotArtifactTable.logic";

const PAGE_SIZE = 10;
type Cell = { row: number; column: number };
type Axis = keyof Cell;

function columnName(index: number): string {
  const prefix = index < 26 ? "" : columnName(Math.floor(index / 26) - 1);
  return prefix + String.fromCharCode(65 + (index % 26));
}

export function BotArtifactTable(props: {
  content: string;
  selected: number;
  onSelect: (index: number) => void;
  onFocus: () => void;
  onChange: ((content: string) => void) | null;
  onShare: (table: ArtifactTable, number: number, format: TableFormat) => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const [cached, setCached] = useState(() => readTableDocument(props.content));
  const doc = cached.content === props.content ? cached : readTableDocument(props.content);
  const index = doc.tables[props.selected] ? props.selected : 0;
  const table = doc.tables[index];
  const [active, setActive] = useState<Cell>({ row: 0, column: 0 });
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  const columns = useRef<LegendListRef>(null);
  const editable = !!props.onChange && !props.disabled;
  const select = (number: number) => {
    Keyboard.dismiss();
    setError("");
    setActive({ row: 0, column: 0 });
    setOffset(0);
    props.onSelect(number);
  };
  const commit = (next: typeof doc) => {
    if (!editable) return false;
    if (exceedsArtifactLimit(next.content)) {
      setError(gt`Keep the content under 256 KB.`);
      return false;
    }
    setError("");
    setCached(next);
    props.onChange?.(next.content);
    return true;
  };
  const add = () => {
    const next = appendTable(doc.content);
    if (!next) {
      setError(gt`Couldn’t add a table. Check for an unclosed block in Markdown.`);
    } else if (commit(next)) select(next.tables.length - 1);
  };
  const change = useStableCallback((row: number, column: number, value: string) => {
    if (!editable || !table) return;
    const next = /[\r\n\t]/.test(value)
      ? pasteTable(table, row, column, value)
      : editCell(table, row, column, value);
    if (next === "occupied") setError(gt`Paste into empty cells to keep existing values.`);
    else if (next === "invalid")
      setError(gt`Paste a rectangle of single-line cells separated by tabs.`);
    else if (next === "large") setError(gt`This selection is too large for the table.`);
    else commit(updateTable(doc, index, next));
  });
  const resize = useStableCallback((axis: Axis, remove?: number) => {
    if (!editable || !table) return;
    const width = table.divider.cells.length;
    const height = table.rows.length;
    const added = axis === "row" ? width : height;
    if (remove === undefined && width * height + added > MAX_TABLE_CELLS) {
      setError(gt`Tables can have up to 5,000 cells.`);
      return;
    }
    const next = resizeTable(table, axis, remove);
    if (!commit(updateTable(doc, index, next))) return;
    Keyboard.dismiss();
    const row =
      axis === "row" && remove === undefined ? height : Math.min(active.row, next.rows.length - 1);
    const column =
      axis === "column" && remove === undefined
        ? width
        : Math.min(active.column, next.divider.cells.length - 1);
    setActive({ row, column });
    if (axis === "row") setOffset(Math.floor(Math.max(0, row - 1) / PAGE_SIZE) * PAGE_SIZE);
    if (column === width) {
      requestAnimationFrame(() => {
        void columns.current?.scrollToEnd({ animated: true });
      });
    }
  });
  const remove = (axis: Axis) => {
    Dialog.confirm({
      title:
        axis === "row"
          ? gt`Delete row ${{ row: active.row + 1 }}?`
          : gt`Delete column ${{ column: columnName(active.column) }}?`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => resize(axis, active[axis]),
    });
  };
  const note = (
    <>
      {error ? (
        <MText accessibilityRole="alert" variant="footnote" color="errorInk" style={styles.note}>
          {error}
        </MText>
      ) : null}
      {doc.unsupported ? (
        <MText variant="footnote" color="secondaryInk" style={styles.note}>
          {gt`Some tables need Markdown editing. Use standalone tables with equal row widths and up to 5,000 cells.`}
        </MText>
      ) : null}
    </>
  );
  if (!table) {
    return (
      <View>
        {editable ? (
          <MRow
            title={gt`Add Table`}
            subtitle={gt`Add a table at the end of this document, then type or paste cells from a spreadsheet.`}
            detailColor="secondaryInk"
            subtitleLines={0}
            action
            accessory="none"
            onPress={add}
          />
        ) : (
          <MRow title={gt`No editable tables`} />
        )}
        {note}
      </View>
    );
  }
  const title = gt`Table ${{ number: index + 1 }}`;
  const count = table.rows.length - 1;
  const page = (start: number) => {
    Keyboard.dismiss();
    setOffset(start);
    setActive({ row: start + 1, column: active.column });
    setError("");
  };
  return (
    <View>
      <View style={styles.toolbar}>
        {doc.tables.length > 1 ? (
          <AccessibleMenuView
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Choose table`}
            accessibilityValue={{ text: title }}
            shouldOpenOnLongPress={false}
            actions={doc.tables.map((_, i) => ({
              id: String(i),
              title: gt`Table ${{ number: i + 1 }}`,
              state: index === i ? "on" : "off",
            }))}
            onPressAction={({ nativeEvent }) => select(Number(nativeEvent.event))}
          >
            <View style={styles.selector}>
              <MText weight="600" style={{ color: tint }}>
                {title}
              </MText>
              <MSymbol name="chevron.up.chevron.down" size={13} tintColor={tint} />
            </View>
          </AccessibleMenuView>
        ) : (
          <MText weight="600">{title}</MText>
        )}
        <View style={styles.spacer} />
        <AccessibleMenuView
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Share Table`}
          accessibilityState={{ disabled: props.disabled }}
          shouldOpenOnLongPress={false}
          actions={[
            {
              id: "xlsx",
              title: gt`Excel (.xlsx)`,
              image: "tablecells",
              attributes: { disabled: props.disabled },
            },
            {
              id: "csv",
              title: "CSV",
              image: "doc.plaintext",
              attributes: { disabled: props.disabled },
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (!props.disabled && (event === "csv" || event === "xlsx"))
              props.onShare(table, index + 1, event);
          }}
        >
          <View style={styles.menu}>
            <MSymbol
              name="square.and.arrow.up"
              size={21}
              tintColor={props.disabled ? MatterColors.secondaryInk : tint}
            />
          </View>
        </AccessibleMenuView>
        {editable ? (
          <AccessibleMenuView
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Table Actions`}
            shouldOpenOnLongPress={false}
            actions={[
              { id: "row", title: gt`Add Row`, image: "plus" },
              { id: "column", title: gt`Add Column`, image: "plus" },
              { id: "table", title: gt`Add Table at End`, image: "tablecells.badge.ellipsis" },
              {
                id: "deleteRow",
                title:
                  active.row === 0 ? gt`Delete Row` : gt`Delete Row ${{ row: active.row + 1 }}…`,
                image: "trash",
                attributes: { destructive: true, disabled: active.row === 0 },
              },
              {
                id: "deleteColumn",
                title: gt`Delete Column ${{ column: columnName(active.column) }}…`,
                image: "trash",
                attributes: { destructive: true, disabled: table.divider.cells.length === 1 },
              },
            ]}
            onPressAction={({ nativeEvent: { event } }) => {
              if (event === "row" || event === "column") resize(event);
              else if (event === "table") add();
              else if (event === "deleteRow") remove("row");
              else if (event === "deleteColumn") remove("column");
            }}
          >
            <View style={styles.menu}>
              <MSymbol name="ellipsis.circle" size={22} tintColor={tint} />
            </View>
          </AccessibleMenuView>
        ) : null}
      </View>
      {note}
      <TableGrid
        key={index}
        ref={columns}
        table={table}
        offset={offset}
        editable={editable}
        active={active}
        onFocus={(cell) => {
          setActive(cell);
          props.onFocus();
          setError("");
        }}
        onChange={change}
      />
      {count > PAGE_SIZE ? (
        <View style={styles.toolbar}>
          <MButton
            title={gt`Previous`}
            size="small"
            variant="plain"
            disabled={!offset}
            onPress={() => page(offset - PAGE_SIZE)}
          />
          <MText variant="footnote" color="secondaryInk" tabular>
            {gt`${{ start: offset + 1 }}–${{ end: Math.min(count, offset + PAGE_SIZE) }} of ${{ count }}`}
          </MText>
          <MButton
            title={gt`Next`}
            size="small"
            variant="plain"
            disabled={offset + PAGE_SIZE >= count}
            onPress={() => page(offset + PAGE_SIZE)}
          />
        </View>
      ) : null}
    </View>
  );
}

function TableGrid({
  ref,
  ...props
}: {
  ref: Ref<LegendListRef>;
  table: ArtifactTable;
  offset: number;
  editable: boolean;
  active: Cell;
  onFocus: (cell: Cell) => void;
  onChange: (row: number, column: number, text: string) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const scale = useMatterGlyphScale();
  const locale = useLocale();
  const [viewport, setViewport] = useState(0);
  const { table, offset } = props;
  const width = Math.max(
    Math.round(148 * scale),
    Math.floor(viewport / table.divider.cells.length),
  );
  const rows = [
    0,
    ...Array.from(
      { length: Math.min(PAGE_SIZE, table.rows.length - 1 - offset) },
      (_, i) => offset + i + 1,
    ),
  ];
  const charactersPerLine = Math.max(1, Math.floor((width - 24) / (9 * scale)));
  const lines = rows.map((row) =>
    table.rows[row]!.cells.reduce(
      (count, cell) => Math.max(count, Math.min(3, Math.ceil(cell.length / charactersPerLine))),
      1,
    ),
  );
  const heights = lines.map((count) => Math.ceil((count * 21 + 3) * scale) + 22);

  return (
    <View style={styles.grid}>
      <View style={{ width: 45 * scale }} accessibilityElementsHidden>
        <View style={styles.letter} />
        {rows.map((row, index) => (
          <View key={row} style={[styles.number, { height: heights[index] }]}>
            <MText tabular maxFontSizeMultiplier={2} variant="caption1" color="secondaryInk">
              {row + 1}
            </MText>
          </View>
        ))}
      </View>
      {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- Only the enclosing vertical MGroupedScreen drives the sheet's header. */}
      <LegendList
        ref={ref}
        horizontal
        style={styles.spacer}
        keyboardShouldPersistTaps="handled"
        onLayout={(event) => setViewport(event.nativeEvent.layout.width)}
        data={table.divider.cells}
        extraData={{ ...props, width, heights, tint, locale }}
        getFixedItemSize={() => width}
        drawDistance={width * 2}
        keyExtractor={(_, column) => columnName(column)}
        renderItem={({ index: column }) => {
          const letter = columnName(column);
          return (
            <View style={{ width }}>
              <View style={styles.letter}>
                <MText
                  variant="caption1"
                  weight="600"
                  color="secondaryInk"
                  maxFontSizeMultiplier={2}
                >
                  {letter}
                </MText>
              </View>
              {rows.map((row, index) => {
                const address = letter + (row + 1);
                const label = row === 0 ? gt`Header ${{ address }}` : gt`Cell ${{ address }}`;
                const value = table.rows[row]!.cells[column]!;
                const selected =
                  props.editable && props.active.row === row && props.active.column === column;
                return (
                  <View
                    key={row}
                    style={[
                      styles.cell,
                      { height: heights[index] },
                      row === 0 && styles.header,
                      selected && {
                        borderWidth: 2,
                        borderEndWidth: 2,
                        borderBottomWidth: 2,
                        borderColor: tint,
                      },
                    ]}
                  >
                    {props.editable ? (
                      <TextInput
                        accessibilityLabel={label}
                        value={value}
                        placeholder={row === 0 ? gt`Header` : undefined}
                        placeholderTextColor={MatterColors.placeholder}
                        autoCapitalize="none"
                        autoCorrect={false}
                        spellCheck={false}
                        multiline
                        submitBehavior="blurAndSubmit"
                        returnKeyType="done"
                        selectionColor={tint}
                        maxFontSizeMultiplier={2}
                        onFocus={() => props.onFocus({ row, column })}
                        onChangeText={(text) => props.onChange(row, column, text)}
                        style={[styles.input, row === 0 && styles.bold]}
                      />
                    ) : (
                      <MText
                        selectable
                        accessibilityLabel={label}
                        accessibilityValue={{ text: value }}
                        variant="callout"
                        tabular
                        numberOfLines={lines[index]}
                        maxFontSizeMultiplier={2}
                        style={[styles.value, row === 0 && styles.bold]}
                      >
                        {value}
                      </MText>
                    )}
                  </View>
                );
              })}
            </View>
          );
        }}
      />
    </View>
  );
}

const rule = {
  borderColor: MatterColors.separator,
  borderBottomWidth: StyleSheet.hairlineWidth,
  borderEndWidth: StyleSheet.hairlineWidth,
};
const styles = StyleSheet.create({
  toolbar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: MatterColors.separator,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    paddingStart: 16,
    paddingEnd: 8,
    paddingVertical: 6,
    minHeight: 56,
    rowGap: 10,
  },
  selector: { flexDirection: "row", alignItems: "center", minHeight: 44, gap: 6 },
  menu: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  spacer: { flex: 1 },
  note: { paddingHorizontal: 16, paddingBottom: 12 },
  grid: {
    flexDirection: "row",
    borderColor: MatterColors.separator,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  letter: {
    ...rule,
    backgroundColor: MatterColors.secondaryFill,
    height: 36,
    justifyContent: "center",
    alignItems: "center",
  },
  number: {
    ...rule,
    backgroundColor: MatterColors.secondaryFill,
    justifyContent: "center",
    alignItems: "center",
  },
  cell: { ...rule, justifyContent: "center", overflow: "hidden" },
  header: { backgroundColor: MatterColors.secondaryFill },
  input: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: MatterColors.label,
    fontSize: 16,
    fontVariant: ["tabular-nums"],
  },
  value: { paddingHorizontal: 10 },
  bold: { fontWeight: "600" },
});
