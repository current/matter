import { MAX_TABLE_CELLS } from "./matterArtifactTable.ts";
import { strToU8, zipSync } from "fflate";
import {
  documentNodes,
  escapeText,
  nodeText,
  type DocumentNode,
} from "./matterArtifactDocumentExport.ts";

const word = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const opc = "http://schemas.openxmlformats.org/package/2006";
const mime = "application/vnd.openxmlformats-officedocument.wordprocessingml";
const codeFont = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>';

function run(text: string, style = "") {
  if (!text) return "";
  const value = escapeText(text).replace(
    /\r\n?|\n|\t/g,
    (ch) => `</w:t><w:${ch === "\t" ? "tab" : "br"}/><w:t xml:space="preserve">`,
  );
  return `<w:r><w:rPr>${style}</w:rPr><w:t xml:space="preserve">${value}</w:t></w:r>`;
}

type Marks = { strong?: boolean; emphasis?: boolean; delete?: boolean };

function inline(node: DocumentNode, marks: Marks = {}): string {
  if (node.type === "strong" || node.type === "emphasis" || node.type === "delete") {
    marks = { ...marks, [node.type]: true };
  }
  if ("children" in node) return node.children.map((child) => inline(child, marks)).join("");
  let style = node.type === "inlineCode" || node.type === "code" ? codeFont : "";
  if (marks.strong) style += "<w:b/>";
  if (marks.emphasis) style += "<w:i/>";
  if (marks.delete) style += "<w:strike/>";
  return run(nodeText(node), style);
}

const headings = [40, 32, 28, 26, 24, 22]
  .map(
    (size, i) =>
      `<w:style w:type="paragraph" w:styleId="Heading${i + 1}">
    <w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>
    <w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${i}"/></w:pPr>
    <w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>
  </w:style>`,
  )
  .join("");

const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
  .map((edge) => `<w:${edge} w:val="single" w:sz="4" w:color="B6BEC7"/>`)
  .join("");

function table(node: Extract<DocumentNode, { type: "table" }>) {
  const width = node.children.reduce((max, row) => Math.max(max, row.children.length), 0);
  // Word allows 63 columns. Never expand a ragged Markdown table into a huge rectangle.
  if (width > 63 || width * node.children.length > MAX_TABLE_CELLS) {
    return node.children
      .map((row) => `<w:p>${row.children.map((cell) => inline(cell)).join(run(" | "))}</w:p>`)
      .join("");
  }
  const grid = `<w:gridCol w:w="${Math.floor(9360 / width)}"/>`.repeat(width);
  const rows = node.children.map((row, i) => {
    const cells = Array.from({ length: width }, (_, column) => {
      const cell = row.children[column];
      const alignment = node.align?.[column] ?? "left";
      const text = cell ? inline(cell, { strong: i === 0 }) : "";
      return `<w:tc><w:p><w:pPr><w:spacing w:before="60" w:after="60"/><w:jc w:val="${alignment}"/></w:pPr>${text}</w:p></w:tc>`;
    });
    return `<w:tr>${i === 0 ? "<w:trPr><w:tblHeader/></w:trPr>" : ""}${cells.join("")}</w:tr>`;
  });
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join("")}</w:tbl>`;
}

function wordBody(content: string) {
  const lists: string[] = [];
  function blocks(nodes: DocumentNode[], depth = 0, numId = 0, prefix = ""): string {
    const indent = (first: boolean) =>
      depth
        ? `<w:ind w:left="${Math.min(depth, 9) * 540}"${first && numId ? ' w:hanging="360"' : ""}/>`
        : "";
    const marker = numId ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` : "";
    const body: string[] = [];
    if ((prefix || numId) && nodes[0]?.type !== "paragraph" && nodes[0]?.type !== "heading") {
      body.push(`<w:p><w:pPr>${marker}${indent(true)}</w:pPr>${run(prefix)}</w:p>`);
    }
    for (const node of nodes) {
      if (node.type === "list") {
        const id = lists.length + 1;
        lists.push(
          `<w:num w:numId="${id}"><w:abstractNumId w:val="${node.ordered ? 1 : 0}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="${node.start ?? 1}"/></w:lvlOverride></w:num>`,
        );
        for (const item of node.children)
          body.push(blocks(item.children, depth + 1, id, nodeText(item)));
      } else if (node.type === "blockquote" || node.type === "footnoteDefinition") {
        body.push(blocks(node.children, depth + 1, 0, nodeText(node)));
      } else if (node.type === "table") {
        body.push(table(node));
      } else if (node.type !== "definition") {
        const heading = node.type === "heading" ? `<w:pStyle w:val="Heading${node.depth}"/>` : "";
        const rule =
          node.type === "thematicBreak"
            ? '<w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr>'
            : "";
        const first = body.length === 0;
        body.push(
          `<w:p><w:pPr>${heading}${first ? marker : ""}${rule}${indent(first)}</w:pPr>${first ? run(prefix) : ""}${inline(node)}</w:p>`,
        );
      }
    }
    return body.join("");
  }
  const body = blocks(documentNodes(content));
  return { body, lists: lists.join("") };
}

export const DOCX_MIME = mime + ".document";

export function artifactDocxBytes(content: string) {
  const { body, lists } = wordBody(content);
  return zipSync(
    {
      "[Content_Types].xml": strToU8(`<Types xmlns="${opc}/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="${mime}.document.main+xml"/>
      <Override PartName="/word/styles.xml" ContentType="${mime}.styles+xml"/>
      <Override PartName="/word/numbering.xml" ContentType="${mime}.numbering+xml"/>
    </Types>`),
      "_rels/.rels": strToU8(`<Relationships xmlns="${opc}/relationships">
      <Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/>
    </Relationships>`),
      "word/_rels/document.xml.rels": strToU8(`<Relationships xmlns="${opc}/relationships">
      <Relationship Id="rId1" Type="${office}/styles" Target="styles.xml"/>
      <Relationship Id="rId2" Type="${office}/numbering" Target="numbering.xml"/>
    </Relationships>`),
      "word/styles.xml": strToU8(`<w:styles xmlns:w="${word}">
      <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
        <w:name w:val="Normal"/><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr>
        <w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr>
      </w:style>${headings}
    </w:styles>`),
      "word/numbering.xml": strToU8(`<w:numbering xmlns:w="${word}">
      <w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl></w:abstractNum>
      <w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
      ${lists}
    </w:numbering>`),
      "word/document.xml": strToU8(
        `<w:document xmlns:w="${word}"><w:body>${body || "<w:p/>"}</w:body></w:document>`,
      ),
    },
    { level: 1 },
  );
}
