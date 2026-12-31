import { EnvironmentId, MessageId, RunId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { collectComposerInlineTokens } from "@t3tools/shared/composerInlineTokens";
import { collectComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import * as DateTime from "effect/DateTime";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import {
  abortComposerDraftOperations,
  hasComposerDraftOperations,
} from "../../../../state/composerDraftOperations";
import {
  captureComposerDraftInsertion,
  composerDraftsAtom,
  composerDraftsLoadedAtom,
  getComposerDraftSnapshot,
  rememberComposerDraftSelection,
} from "../../../../state/use-composer-drafts";
import { currentPdfMessage, isQuotablePdf, startPdfQuote } from "./chatPdfQuoteSession";
import type { ChatTurnEntry, ChatUserItem } from "./chatTranscriptRows";

const io = vi.hoisted(() => ({
  authorize: vi.fn(),
  download: vi.fn(),
  read: vi.fn(),
  dispose: vi.fn(),
  editing: vi.fn(),
}));
vi.mock("../../../../state/assets", () => ({ refreshAssetUrl: io.authorize }));
vi.mock("../../../../state/thread-outbox", () => ({}));
vi.mock("../../../../state/queued-run-edit", () => ({
  getQueuedRunEdit: io.editing,
  isQueuedRunEditSaving: () => false,
}));
vi.mock("../../../../lib/attachmentDownload", () => ({
  downloadAttachmentForPreview: io.download,
}));
vi.mock("../../../../../modules/t3-native-controls", () => ({ readPdfPageText: io.read }));
vi.mock("expo-file-system", () => ({
  File: class {
    size = 123;
  },
}));

const file = {
  type: "file",
  name: "Notes.pdf",
  id: "sent",
  mimeType: "application/pdf",
  sizeBytes: 123,
} as const;
const threadId = matterBotMainThreadId("scout");
const thread = { environmentId: EnvironmentId.make("office"), threadId };
const key = scopedThreadKey(thread.environmentId, threadId);
const run = {
  id: RunId.make("run"),
  threadId,
  userMessageId: MessageId.make("message"),
  status: "completed",
} as const;

it("accepts a completed local PDF and rejects inherited, routine, cancelled and replaced sources", () => {
  const updatedAt = DateTime.makeUnsafe(10);
  const item: ChatUserItem = {
    type: "user_message",
    id: TurnItemId.make("item"),
    messageId: run.userMessageId,
    threadId,
    runId: run.id,
    createdBy: "user",
    creationSource: "mobile",
    inputIntent: "turn_start",
    status: "completed",
    parentItemId: null,
    text: "",
    attachments: [file],
    updatedAt,
    startedAt: updatedAt,
    completedAt: updatedAt,
    ordinal: 1,
    title: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
  };
  const row: ChatTurnEntry = {
    item,
    sourceItemId: item.id,
    sourceThreadId: threadId,
    position: 0,
    visibility: "local",
  };
  expect(currentPdfMessage(item, file, [row], run)).toBe(true);
  expect(currentPdfMessage(item, file, [{ ...row, visibility: "inherited" }], run)).toBe(false);
  expect(currentPdfMessage(item, file, [row], { ...run, status: "cancelled" })).toBe(false);
  expect(
    currentPdfMessage(
      item,
      file,
      [{ ...row, item: { ...item, updatedAt: DateTime.makeUnsafe(20) } }],
      run,
    ),
  ).toBe(false);
  expect(currentPdfMessage(item, { ...file, name: "Other.pdf" }, [row], run)).toBe(false);
  const reply = {
    ...item,
    type: "assistant_message",
    id: TurnItemId.make("reply"),
    messageId: MessageId.make("answer"),
    streaming: false,
  } as const;
  const answer = { ...row, sourceItemId: reply.id, item: reply };
  expect(currentPdfMessage(reply, file, [row, answer], run)).toBe(true);
  const delivered = { ...reply, delivery: "async" as const };
  expect(currentPdfMessage(delivered, file, [row, { ...answer, item: delivered }], run)).toBe(true);
  const commentary = { ...delivered, text: "I’m working on it." };
  expect(currentPdfMessage(commentary, file, [row, { ...answer, item: commentary }], run)).toBe(
    false,
  );
  expect(
    currentPdfMessage(
      reply,
      file,
      [{ ...row, item: { ...item, createdBy: "system" } }, answer],
      run,
    ),
  ).toBe(false);
  expect(isQuotablePdf({ ...file, name: "/host/Notes.pdf" })).toBe(false);
  expect(isQuotablePdf({ ...file, sizeBytes: 8 * 1024 * 1024 + 1 })).toBe(false);
  expect(isQuotablePdf({ ...file, mimeType: "application/octet-stream" })).toBe(false);
});

const draft = {
  text: "keep [file](t3-context://v1/file/local)",
  attachments: [{ ...file, id: "local", fileUri: "file:///draft" }],
  importedShareIds: ["untouched"],
};
function setup() {
  vi.useFakeTimers();
  vi.resetAllMocks();
  onTestFinished(() => {
    abortComposerDraftOperations(key);
    vi.useRealTimers();
  });
  appAtomRegistry.set(composerDraftsAtom, { [key]: draft });
  appAtomRegistry.set(composerDraftsLoadedAtom, true);
  rememberComposerDraftSelection(key, draft.text, { start: 1, end: 3 });
  io.authorize.mockResolvedValue("signed");
  io.download.mockResolvedValue({ uri: "file:///copy", dispose: io.dispose });
  io.read.mockResolvedValue({ pageCount: 2, text: "one" });
  return vi.fn(() => true);
}

it("quotes only the reviewed page once from one authorized copy without replacing the selection or files", async () => {
  const allowed = setup();
  const session = startPdfQuote(thread, file, allowed, vi.fn())!;
  expect(startPdfQuote(thread, file, allowed, vi.fn())).toBeNull();
  const first = (await session.read(1))!;
  io.read.mockResolvedValueOnce({ pageCount: 2, text: "two\r\n\rthree\u2028four" });
  const second = (await session.read(2))!;
  expect(io.authorize).toHaveBeenCalledOnce();
  expect(io.download).toHaveBeenCalledWith({
    url: "signed",
    attachment: file,
    signal: expect.any(AbortSignal),
  });
  expect(io.read.mock.calls).toEqual([
    ["file:///copy", 1],
    ["file:///copy", 2],
  ]);
  expect(session.add(first)).toBe(false);
  expect(getComposerDraftSnapshot(key)).toEqual(draft);
  expect(session.add(second)).toBe(true);
  expect(session.add(second)).toBe(false);
  const text =
    draft.text + '\n\nPDF excerpt from "Notes.pdf", page 2\n> two\n> \n> three\n> four\n\n';
  expect(getComposerDraftSnapshot(key)).toEqual({ ...draft, text });
  expect(captureComposerDraftInsertion(key)).toEqual({ text, start: 1, end: 3 });
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(hasComposerDraftOperations(key)).toBe(false);
});

it("waits for a native read to settle before releasing the copy after discard", async () => {
  const allowed = setup();
  const started = Promise.withResolvers<void>();
  const result = Promise.withResolvers<{ pageCount: number; text: string }>();
  io.read.mockImplementationOnce(() => {
    started.resolve();
    return result.promise;
  });
  const session = startPdfQuote(thread, file, allowed, vi.fn())!;
  const reading = session.read(1);
  await started.promise;
  abortComposerDraftOperations(key);
  expect(io.dispose).not.toHaveBeenCalled();
  result.resolve({ pageCount: 1, text: "late" });
  expect(await reading).toBeUndefined();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(getComposerDraftSnapshot(key)).toEqual(draft);
});

it.each(["changed", "queued", "revoked"])(
  "discards a preview if the draft or access is %s",
  async (reason) => {
    const allowed = setup();
    const session = startPdfQuote(thread, file, allowed, vi.fn())!;
    const shown = (await session.read(1))!;
    if (reason === "changed")
      appAtomRegistry.set(composerDraftsAtom, { [key]: { ...draft, text: "edited" } });
    if (reason === "queued") io.editing.mockReturnValue({});
    if (reason === "revoked") allowed.mockReturnValue(false);
    expect(session.add(shown)).toBe(false);
    expect(getComposerDraftSnapshot(key).text).toBe(reason === "changed" ? "edited" : draft.text);
    expect(io.dispose).toHaveBeenCalledOnce();
    expect(hasComposerDraftOperations(key)).toBe(false);
  },
);

it("keeps file and skill mentions in PDF text literal and allows skipping a blank page", async () => {
  const allowed = setup();
  io.read.mockResolvedValueOnce({ pageCount: 2, text: "  " }).mockResolvedValueOnce({
    pageCount: 2,
    text: "@proposal $report [file](t3-context://v1/file/local) [a.md](/tmp/a.md)",
  });
  const session = startPdfQuote(thread, file, allowed, vi.fn())!;
  expect(session.add((await session.read(1))!)).toBe(false);
  expect(session.add((await session.read(2))!)).toBe(true);
  const quote = getComposerDraftSnapshot(key).text.slice(draft.text.length);
  expect(collectComposerInlineTokens(quote)).toEqual([]);
  expect(collectComposerContextReferences(quote)).toEqual([]);
});

it.each(["changed size", "protected PDF", "oversized page"])(
  "releases the temporary file on %s",
  async (reason) => {
    const allowed = setup();
    if (reason === "protected PDF") io.read.mockRejectedValueOnce(new Error());
    if (reason === "oversized page")
      io.read.mockResolvedValueOnce({ pageCount: 1, text: "x".repeat(12001) });
    const closed = vi.fn();
    const requested = reason === "changed size" ? { ...file, sizeBytes: 124 } : file;
    const session = startPdfQuote(thread, requested, allowed, closed)!;
    expect(await session.read(1)).toBeUndefined();
    if (reason === "changed size") expect(io.read).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledWith("failed");
    expect(io.dispose).toHaveBeenCalledOnce();
    expect(hasComposerDraftOperations(key)).toBe(false);
    expect(getComposerDraftSnapshot(key)).toEqual(draft);
  },
);

it("releases a late download without passing it to PDFKit after closing", async () => {
  const allowed = setup();
  const started = Promise.withResolvers<void>();
  const download = Promise.withResolvers<{ uri: string; dispose: () => void }>();
  io.download.mockImplementationOnce(() => {
    started.resolve();
    return download.promise;
  });
  const session = startPdfQuote(thread, file, allowed, vi.fn())!;
  const reading = session.read(1);
  await started.promise;
  session.close();
  download.resolve({ uri: "file:///copy", dispose: io.dispose });
  await reading;
  expect(io.read).not.toHaveBeenCalled();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(hasComposerDraftOperations(key)).toBe(false);
});
