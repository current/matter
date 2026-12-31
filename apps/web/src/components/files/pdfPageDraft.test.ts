import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts/chatAttachment";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { collectComposerInlineTokens } from "@t3tools/shared/composerInlineTokens";
import { expect, it, vi } from "vite-plus/test";
import { addPdfPageToDraft, PDF_PAGE_TEXT_LIMIT, type ReadPdfDraft } from "./pdfPageDraft";

function setup(prompt = "Check the totals") {
  const insertTextAtEnd = vi.fn((_text: string) => true);
  const original = { prompt, revision: {}, editor: { insertTextAtEnd } };
  let draft: ReturnType<ReadPdfDraft> = original;
  return {
    insertTextAtEnd,
    original,
    update(value: ReturnType<ReadPdfDraft>) {
      draft = value;
    },
    add: (str: string) =>
      addPdfPageToDraft(
        () => draft,
        "Report.pdf",
        3,
        async () => [{ str, hasEOL: false }],
      ),
  };
}

it("appends one quoted page without activating composer references or breaking the quote", async () => {
  const { original, insertTextAtEnd } = setup();
  const result = await addPdfPageToDraft(
    () => original,
    "Report\nQ3.pdf",
    2,
    async () => [
      { str: "Total ", hasEOL: false },
      { str: "$45", hasEOL: true },
      { type: "endMarkedContent" },
      { str: "First\r\nSecond\u2028Third", hasEOL: true },
      {
        str: "@notes model:codex/alpha $report $2nd [file](t3-context://v1/file/file_a) [a.md](/a.md)",
        hasEOL: false,
      },
    ],
  );
  expect(result).toBe("added");
  expect(insertTextAtEnd).toHaveBeenCalledOnce();
  const text = insertTextAtEnd.mock.calls[0]![0];
  expect(text).toContain(
    '\n\nPDF excerpt from "Report Q3.pdf", page 2\n> Total $45\n> First\n> Second\n> Third\n> ',
  );
  expect(collectComposerContextReferences(text)).toEqual([]);
  expect(collectComposerInlineTokens(text)).toEqual([]);
});

it("discards a pending read on access loss, draft replacement, editing or a new composer", async () => {
  const { add, original, update, insertTextAtEnd } = setup();
  for (const change of [
    null,
    { ...original, revision: {} },
    { ...original, prompt: "Edited" },
    { ...original, editor: { insertTextAtEnd } },
  ]) {
    update(original);
    const result = add("Confidential draft");
    update(change);
    expect(await result).toBe("changed");
  }
  expect(insertTextAtEnd).not.toHaveBeenCalled();
});

it("rejects copy restrictions, empty pages and both size limits without a partial insert", async () => {
  const draft = setup();
  expect(
    await addPdfPageToDraft(
      () => draft.original,
      "Private.pdf",
      1,
      async () => "restricted",
    ),
  ).toBe("restricted");
  expect(await draft.add(" \n\t")).toBe("empty");
  expect(await draft.add("a".repeat(PDF_PAGE_TEXT_LIMIT + 1))).toBe("too-long");
  expect(draft.insertTextAtEnd).not.toHaveBeenCalled();
  const full = setup("x".repeat(PROVIDER_SEND_TURN_MAX_INPUT_CHARS - 5));
  expect(await full.add("fits")).toBe("draft-full");
  expect(full.insertTextAtEnd).not.toHaveBeenCalled();
});
