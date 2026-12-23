import {
  ARTIFACT_MEDIA_POLICY,
  buildReaderArtifactDocument,
} from "@t3tools/shared/matterArtifactDocument";
import { parseAndValidateMatterUiSpec } from "@t3tools/shared/matterJsonRenderCatalog";

const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

export function prepareArtifactPreview(kind: "html" | "react", content: string) {
  try {
    const frame = buildReaderArtifactDocument(kind, content);
    if (!frame) return "unsupported";

    // srcdoc inherits this policy too. Only the shared reader's fixed controls can run,
    // inside an opaque frame with no forms, popups, downloads or parent navigation.
    const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; style-src 'unsafe-inline'; ${ARTIFACT_MEDIA_POLICY}; script-src ${frame.scriptHash ?? "'none'"}`;
    const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<iframe style="position:fixed;inset:0;width:100%;height:100%;border:0;background:white" sandbox="${frame.sandbox}" srcdoc="${escapeAttribute(frame.srcDoc)}"></iframe>`;
    return { html, javaScriptEnabled: frame.sandbox === "allow-scripts" };
  } catch {
    return "failed";
  }
}

export function allowArtifactDocument(request: { readonly url: string }) {
  return request.url === "about:blank" || request.url === "about:srcdoc";
}

export function prepareUiArtifactPreview(content: string) {
  return parseAndValidateMatterUiSpec(content);
}
