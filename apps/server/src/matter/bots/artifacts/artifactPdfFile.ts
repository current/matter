import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import { MatterBotError } from "../MatterBotStore.ts";
import { MatterBotArtifacts } from "./MatterBotArtifacts.ts";
import { renderArtifactPdf } from "./artifactPdf.ts";
import { artifactPdfName, MAX_PDF_BYTES, PDF_MIME } from "@t3tools/shared/matterArtifactFile";

// HTTP requests and tool calls share the same browser budget. Don't queue private documents.
const printer = Semaphore.makeUnsafe(1);

export const readArtifactPdf = Effect.fn("MatterBotArtifacts.readPdf")(function* (
  botId: string,
  id: string,
  version: number,
) {
  if (!Number.isSafeInteger(version) || version < 1)
    return yield* new MatterBotError({ reason: "invalid_request" });
  const artifacts = yield* MatterBotArtifacts;
  const doc = yield* artifacts.read(botId, id, version);
  const file = yield* printArtifactPdf(doc);
  yield* artifacts.read(botId, id, version);
  return file;
});
export const printArtifactPdf = Effect.fn("printArtifactPdf")(function* (doc: {
  kind: string;
  title: string;
  content: string;
  version: number;
}) {
  if (doc.kind !== "doc" || !doc.content.trim())
    return yield* new MatterBotError({ reason: "invalid_request" });
  const executable = yield* (yield* PreviewBrowser).installed;
  if (Option.isNone(executable)) return null;
  const result = yield* Effect.promise((signal) =>
    renderArtifactPdf(executable.value, doc.title, doc.content, signal).catch(() => null),
  ).pipe(printer.withPermitsIfAvailable(1));
  if (Option.isNone(result)) return yield* new MatterBotError({ reason: "limit" });
  const bytes = result.value;
  if (
    !bytes ||
    bytes.byteLength > MAX_PDF_BYTES ||
    new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-"
  )
    return null;
  return { name: artifactPdfName(doc), mimeType: PDF_MIME, bytes };
});
