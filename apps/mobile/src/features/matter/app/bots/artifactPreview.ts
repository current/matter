import { buildReaderArtifactDocument } from "@t3tools/shared/matterArtifactDocument";
import { ARTIFACT_MEDIA_POLICY, cspHash } from "@t3tools/shared/matterArtifactFrame";
import {
  readArtifactPageMessage,
  type ArtifactPageValues,
} from "@t3tools/shared/matterArtifactPage";
import { parseAndValidateMatterUiSpec } from "@t3tools/shared/matterJsonRenderCatalog";

const escapeAttribute = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

// Hands the app what the page's own frame says. The app reads it as untrusted data.
const relay = `addEventListener("message", event => {
  if (event.source === document.querySelector("iframe").contentWindow)
    ReactNativeWebView.postMessage(JSON.stringify(event.data));
});`;

export function prepareArtifactPreview(
  kind: "html" | "react",
  content: string,
  /** What this device kept from the last visit. Without it the page is not listened to. */
  values?: ArtifactPageValues,
) {
  try {
    const frame = buildReaderArtifactDocument(kind, content, values && { page: { values } });
    if (!frame) return "unsupported";

    const { remembers, answer } = frame;
    const listens = remembers || answer;
    const scripts = [frame.scriptHash, listens && cspHash(relay)].filter(Boolean).join(" ");
    // srcdoc inherits this policy too. Only the shared reader's fixed controls can run,
    // inside an opaque frame with no forms, popups, downloads or parent navigation.
    const policy = `default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; style-src 'unsafe-inline'; ${ARTIFACT_MEDIA_POLICY}; script-src ${scripts || "'none'"}`;
    const html = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">${listens ? `<script>${relay}</script>` : ""}
<iframe style="position:fixed;inset:0;width:100%;height:100%;border:0;background:white" sandbox="${frame.sandbox}" srcdoc="${escapeAttribute(frame.srcDoc)}"></iframe>`;
    return { html, javaScriptEnabled: frame.sandbox === "allow-scripts", remembers, answer };
  } catch {
    return "failed";
  }
}

export function readArtifactPagePost(data: string) {
  try {
    return readArtifactPageMessage(JSON.parse(data));
  } catch {
    return null;
  }
}

export function allowArtifactDocument(request: { readonly url: string }) {
  return request.url === "about:blank" || request.url === "about:srcdoc";
}

export function prepareUiArtifactPreview(content: string) {
  return parseAndValidateMatterUiSpec(content);
}
