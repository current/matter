import type { MatterBotTableColumn } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import type { BotCardViewProps } from "./botCardParts";

const COLLAPSED_ROWS = 8;

function cellText(column: MatterBotTableColumn, value: string | number | null | undefined) {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") {
    return column.kind === "money"
      ? value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : value.toLocaleString();
  }
  return value;
}

/** Rows the bot found, as an inset group; long tables open in place. */
export function TableCard({ card }: BotCardViewProps<"table">) {
  const gt = useGT();
  const { columns, rows, caption } = card.payload;
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, COLLAPSED_ROWS);
  return (
    <div data-mbc-body="">
      {caption ? (
        <p data-mbc-meta="" dir="auto">
          {caption}
        </p>
      ) : null}
      <div data-mbc-table-scroll="">
        <table data-mbc-table="">
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  data-numeric={column.kind === "number" || column.kind === "money" || undefined}
                >
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- table rows have no id; the card's revision replaces the whole table
              <tr key={index}>
                {columns.map((column) => {
                  const text = cellText(column, row[column.key]);
                  return (
                    <td
                      key={column.key}
                      data-numeric={
                        column.kind === "number" || column.kind === "money" || undefined
                      }
                    >
                      {column.kind === "link" && /^https?:\/\//.test(text) ? (
                        <a href={text} target="_blank" rel="noopener noreferrer">
                          {text}
                        </a>
                      ) : (
                        text
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > COLLAPSED_ROWS ? (
        <button
          type="button"
          data-mbc-more=""
          data-scroll-anchor-ignore
          aria-expanded={all}
          onClick={() => setAll((value) => !value)}
        >
          {all ? gt`Show fewer rows` : gt`Show all ${{ count: rows.length }} rows`}
        </button>
      ) : null}
    </div>
  );
}
