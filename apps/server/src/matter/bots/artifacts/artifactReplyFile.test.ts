import { expect, it } from "@effect/vitest";
import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import { artifactReplyFile } from "./artifactReplyFile.ts";

const doc: MatterBotArtifactDetail = {
  id: "ccceef8b-56ed-4c50-b708-8db55b6e72cf",
  botId: "notes",
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  kind: "doc",
  title: "../Résumé.md",
  version: 7,
  content: "# Résumé\r\n\r\nCafé & tea\r\n",
};

const table = '| =1+1 | Name |\n| --- | --- |\n| &#32;@cmd | a, "b" |';

it("preserves the saved Markdown bytes and distinguishes the Word copy of that revision", () => {
  expect(artifactReplyFile(doc, "source")).toEqual({
    name: "Résumé v7.md",
    mimeType: "text/markdown",
    bytes: new TextEncoder().encode(doc.content),
  });
  const word = artifactReplyFile(doc, "docx");
  expect(word).toMatchObject({
    name: "Résumé v7.docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  expect(new TextDecoder().decode(word?.bytes)).toContain("word/document.xml");
});

it("refuses unsaved revisions and source that cannot be attached intact", () => {
  expect(artifactReplyFile({ ...doc, version: 0 }, "source")).toBeNull();
  for (const content of ["", "a\ud800", "a".repeat(262145)]) {
    expect(artifactReplyFile({ ...doc, content }, "source")).toBeNull();
  }
});

it("sends app source only as inert text and keeps the version and safe extension under the filename limit", () => {
  const title = `../notes\\\u202e${"文".repeat(128)}.html`;
  const content = "<script>throw new Error()</script>";
  for (const kind of ["html", "react"] as const) {
    const app = { ...doc, title, kind, content };
    const source = artifactReplyFile(app, "source")!;
    expect(source.name).toMatch(kind === "html" ? / v7\.html\.txt$/ : / v7\.jsx\.txt$/);
    expect(source.name).not.toMatch(/[/\\\u202e]/);
    expect(Buffer.byteLength(source.name)).toBeLessThanOrEqual(255);
    expect(source.mimeType).toBe("text/plain");
    expect(new TextDecoder().decode(source.bytes)).toBe(content);
    expect(artifactReplyFile(app, "docx")).toBeNull();
    expect(artifactReplyFile({ ...app, content: table }, "csv")).toBeNull();
  }
});

it("delivers one unambiguous saved table as an Excel attachment", () => {
  const excel = (content: string) =>
    artifactReplyFile({ ...doc, title: "Résumé.xlsx", content }, "xlsx");
  const result = excel(table);
  expect(result).toMatchObject({
    name: "Résumé v7.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  expect(result?.bytes.slice(0, 4)).toEqual(new Uint8Array([80, 75, 3, 4]));
  expect(excel("No table")).toBeNull();
  expect(excel(table + "\n\n" + table)).toBeNull();
  expect(excel(table + "\n| extra | cells | here |")).toBeNull();
  expect(excel("| key |\n| --- |\n|" + "x".repeat(32768) + "|")).toBeNull();
});

it("exports a single table with formula protection and refuses partial or ambiguous CSVs", () => {
  const csv = (content: string) => artifactReplyFile({ ...doc, content }, "csv");
  expect(csv("# Report\n\n" + table)).toEqual({
    name: "Résumé v7.csv",
    mimeType: "text/csv",
    bytes: new TextEncoder().encode('\uFEFF"\'=1+1","Name"\r\n"\' @cmd","a, ""b"""\r\n'),
  });
  expect(csv("~~~md\n" + table + "\n~~~")).toBeNull();
  expect(csv(table + "\n\n" + table)).toBeNull();
  expect(csv(table + "\n\n" + table + "\n| extra | cells | here |")).toBeNull();
});
