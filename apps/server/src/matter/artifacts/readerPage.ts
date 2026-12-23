import {
  type ArtifactRevision,
  prepareReaderPage,
  prepareSourcePage,
} from "@t3tools/shared/matterArtifactReader";
import { assembleReaderPage, type ReaderParts } from "@t3tools/shared/matterArtifactReaderPage";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NodeVM from "node:vm";

// Reading a page takes milliseconds, but a few kilobytes of odd Markdown can keep the parser busy
// for minutes, and every chat on this computer waits for it. Only V8 itself can stop a running parse.
const LIMIT_MS = 5_000;
const TASK = Symbol.for("matter.readerPage");
const runTask = new NodeVM.Script(`globalThis[Symbol.for("matter.readerPage")]()`);
const scope = globalThis as { [TASK]?: () => ReaderParts<string> };

export function prepareWithin(revision: ArtifactRevision, limit = LIMIT_MS): ReaderParts<string> {
  scope[TASK] = () => prepareReaderPage(revision);
  try {
    return runTask.runInThisContext({ timeout: limit });
  } catch {
    return prepareSourcePage(revision);
  } finally {
    delete scope[TASK];
  }
}

export function renderReaderPage(revision: ArtifactRevision) {
  const { pieces, csp } = assembleReaderPage(prepareWithin(revision));
  return { html: pieces.join(""), csp };
}

export function readerResponse(revision: ArtifactRevision) {
  const { html, csp } = renderReaderPage(revision);
  return HttpServerResponse.text(html, {
    contentType: "text/html; charset=utf-8",
    headers: {
      "content-security-policy": csp,
      "referrer-policy": "no-referrer",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex, nofollow, noarchive",
    },
  });
}
