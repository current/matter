import { zipSync } from "fflate";
import { escapeText } from "./matterArtifactDocumentExport.ts";
import { MAX_TABLE_CELLS, type ArtifactTable } from "./matterArtifactTable.ts";

const sheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const opc = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml";
export const XLSX_MIME = mime + ".sheet";

const maxLineWidth = 48;
const normal = '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>';
function style(font: number, fill: number) {
  return `<xf numFmtId="49" fontId="${font}" fillId="${fill}" borderId="0" xfId="0"
    applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1">
    <alignment vertical="center" wrapText="1"/>
  </xf>`;
}

const styles = `<styleSheet xmlns="${sheet}">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF243951"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF0F4F8"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1">${normal}</cellStyleXfs>
  <cellXfs count="4">${normal}${style(1, 2)}${style(0, 0)}${style(0, 3)}</cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function columnName(index: number) {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

function cellText(value: string) {
  // SpreadsheetML decodes literal _xHHHH_ tokens after XML parsing. XML also normalizes raw CR.
  return escapeText(value)
    .replace(/_(?=x[0-9a-fA-F]{4}_)/g, "_x005F_")
    .replaceAll("\r", "&#13;");
}

function worksheet({ rows, divider }: ArtifactTable) {
  const width = divider.cells.length;
  if (
    !Array.isArray(rows) ||
    !Array.isArray(divider.cells) ||
    !width ||
    !rows.length ||
    rows.length * width > MAX_TABLE_CELLS
  ) {
    throw new RangeError("Invalid table dimensions");
  }
  const widths = Array<number>(width).fill(12);
  const names = Array.from({ length: width }, (_, i) => columnName(i));
  let remaining = 256 * 1024;
  const data = [];
  for (const [i, { cells }] of rows.entries()) {
    if (!Array.isArray(cells) || cells.length !== width)
      throw new Error("Inconsistent table width");
    const format = i === 0 ? 1 : i % 2 === 1 ? 2 : 3;
    let lines = 1;
    const entries = [];
    for (const [j, value] of cells.entries()) {
      if (
        typeof value !== "string" ||
        value.length > 32767 ||
        value.length > remaining ||
        /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(value)
      ) {
        throw new RangeError("Cell text cannot be exported to XLSX");
      }
      remaining -= value.length;
      const parts = value.split(/\r\n?|\n/);
      if (parts.length > 254) throw new RangeError("Too many line breaks for an XLSX cell");
      let wrapped = 0;
      for (const part of parts) {
        const length = part.replace(/[\u2e80-\u9fff\uac00-\ud7af\uff01-\uff60]/g, "  ").length;
        widths[j] = Math.max(widths[j]!, Math.min(maxLineWidth, length) + 4);
        wrapped += Math.max(1, Math.ceil(length / maxLineWidth));
      }
      lines = Math.max(lines, wrapped);
      entries.push(
        `<c r="${names[j]}${i + 1}" s="${format}" t="inlineStr"><is><t xml:space="preserve">${cellText(value)}</t></is></c>`,
      );
    }
    const height = Math.min(408, lines * 16 + (i === 0 ? 10 : 6));
    data.push(`<row r="${i + 1}" ht="${height}" customHeight="1">${entries.join("")}</row>`);
  }
  const columns = widths.map(
    (size, i) => `<col min="${i + 1}" max="${i + 1}" width="${size}" customWidth="1"/>`,
  );
  return `<worksheet xmlns="${sheet}">
    <dimension ref="A1:${names[width - 1]}${rows.length}"/>
    <sheetViews><sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
      <selection pane="bottomLeft" activeCell="A2" sqref="A2"/>
    </sheetView></sheetViews>
    <cols>${columns.join("")}</cols>
    <sheetData>${data.join("")}</sheetData>
  </worksheet>`;
}

export function artifactXlsxBytes(table: ArtifactTable) {
  const utf8 = new TextEncoder();
  return zipSync(
    {
      "[Content_Types].xml": utf8.encode(`<Types xmlns="${opc}/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
        <Override PartName="/xl/workbook.xml" ContentType="${XLSX_MIME}.main+xml"/>
        <Override PartName="/xl/worksheets/sheet1.xml" ContentType="${mime}.worksheet+xml"/>
        <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
      </Types>`),
      "_rels/.rels": utf8.encode(`<Relationships xmlns="${opc}/relationships">
        <Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/>
      </Relationships>`),
      "xl/workbook.xml": utf8.encode(`<workbook xmlns="${sheet}" xmlns:r="${office}">
        <bookViews><workbookView/></bookViews>
        <sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`),
      "xl/_rels/workbook.xml.rels": utf8.encode(`<Relationships xmlns="${opc}/relationships">
        <Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/>
      </Relationships>`),
      "xl/styles.xml": utf8.encode(styles),
      "xl/worksheets/sheet1.xml": utf8.encode(worksheet(table)),
    },
    { level: 1 },
  );
}
