import { renderReaderPage, type ArtifactRevision } from "@t3tools/shared/matterArtifactReader";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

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
