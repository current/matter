import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";
import { msg } from "gt-react";
import { createContext } from "react";
import { mSource as m } from "gt-react";
import { pdfPageText } from "./pdfLayout";

export const PDF_PAGE_TEXT_LIMIT = 12_000;

export type ReadPdfDraft = () => {
  editor: { insertTextAtEnd: (text: string) => boolean };
  revision: object | null;
  prompt: string;
} | null;

export type PdfPageDraft = {
  documentKey: string;
  read: ReadPdfDraft;
  onAdded: () => void;
};

export const PdfDraftContext = createContext<PdfPageDraft | null>(null);

// Keep Markdown links, context chips, path mentions and skill tokens literal in the editor.
function literal(text: string) {
  return text
    .replaceAll("](", "]\\(")
    .replace(/(^|\s)@/g, "$1\\@")
    .replace(/model:(?=[a-z][a-z0-9_-]*\/)/gi, "\\$&")
    .replace(
      SKILL_MENTION_PATTERN,
      (token, space: string) => space + "\\" + token.slice(space.length),
    );
}

export async function addPdfPageToDraft(
  read: ReadPdfDraft,
  name: string,
  page: number,
  load: () => Promise<Parameters<typeof pdfPageText>[0] | "restricted">,
) {
  const before = read();
  if (!before) return "changed";
  const items = await load();
  if (items === "restricted") return items;
  let length = 0;
  for (const item of items) {
    if ("str" in item) length += item.str.length + Number(item.hasEOL);
    if (length > PDF_PAGE_TEXT_LIMIT) return "too-long";
  }
  const text = pdfPageText(items)
    .replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, "\n")
    .trim();
  if (!text) return "empty";
  const filename = literal(name.replace(/\s+/g, " "));
  const quote = literal(text).replaceAll("\n", "\n> ");
  const label = m(msg`PDF excerpt from ${{ name: JSON.stringify(filename) }}, page ${{ page }}`);
  const addition = `${before.prompt ? "\n\n" : ""}${label}\n> ${quote}\n`;
  if (before.prompt.length + addition.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS)
    return "draft-full";
  const current = read();
  if (
    !current ||
    current.editor !== before.editor ||
    current.revision !== before.revision ||
    current.prompt !== before.prompt
  )
    return "changed";
  return current.editor.insertTextAtEnd(addition) ? "added" : "changed";
}
