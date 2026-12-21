export const MAX_PDF_BYTES = 8 * 1024 * 1024;
export const PDF_MIME = "application/pdf";

export function artifactFileStem(title: string) {
  const stem = title
    .replace(/\.(?:md|docx|pdf|csv|xlsx|html|jsx|json|txt)$/i, "")
    .replace(/[^\p{L}\p{M}\p{N}_()-]+/gu, " ")
    .trim();
  // Reserve space for the version and extension even with four-byte UTF-8 characters.
  return Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
}

export function artifactPdfName(artifact: { readonly title: string; readonly version: number }) {
  return `${artifactFileStem(artifact.title)} v${artifact.version}.pdf`;
}

const invalidDownload = () => new Error("Invalid or incomplete download.");

// Older hosts can reply with the app shell. Compressed transfers can exceed Content-Length.
export async function readMatterDownload(
  response: Response,
  signal: AbortSignal,
  contentType: string,
  sizeLimit: number | { exactBytes: number },
) {
  const limit = typeof sizeLimit === "number" ? sizeLimit : sizeLimit.exactBytes;
  const reader = response.body?.getReader();
  if (!reader) throw invalidDownload();
  const cancel = () => void reader.cancel().catch(() => undefined);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    const length = response.headers.get("content-length");
    if (
      signal.aborted ||
      response.status !== 200 ||
      response.redirected ||
      type !== contentType ||
      (length !== null && (!/^\d+$/.test(length) || Number(length) > limit))
    ) {
      throw invalidDownload();
    }

    // A reviewed ZIP has a known size. Avoid holding a second copy on the phone.
    const target = typeof sizeLimit === "number" ? null : new Uint8Array(limit);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw invalidDownload();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw invalidDownload();
      if (target) target.set(value, size - value.byteLength);
      else if (value.byteLength) chunks.push(value);
    }
    if (target) {
      if (size !== limit) throw invalidDownload();
      return target;
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return bytes;
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function readArtifactPdfResponse(response: Response, signal: AbortSignal) {
  const bytes = await readMatterDownload(response, signal, PDF_MIME, MAX_PDF_BYTES);
  if (
    String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-" ||
    !String.fromCharCode(...bytes.subarray(-32))
      .trimEnd()
      .endsWith("%%EOF")
  ) {
    throw invalidDownload();
  }
  return bytes;
}
