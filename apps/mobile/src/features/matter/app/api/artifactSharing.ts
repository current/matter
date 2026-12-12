import type { MatterBotArtifact } from "@t3tools/contracts";
import { listensOnLoopback, normalizeHostname } from "@t3tools/shared/hostClassification";

export function artifactShareOrigin(base: string): string | null {
  try {
    const url = new URL(base);
    const host = normalizeHostname(url.hostname);
    if (
      (url.protocol !== "https:" && url.protocol !== "http:") ||
      listensOnLoopback(host) ||
      host.endsWith(".localhost") ||
      host === "localhost.localdomain" ||
      /^::ffff:(?:127\.|7f[\da-f]{2}:|0:0$)/i.test(host)
    )
      return null;
    // A prepared connection may include private URL components. Only the origin is public.
    return url.origin;
  } catch {
    return null;
  }
}

export function artifactShareUrl(base: string, path: string): string | null {
  const origin = artifactShareOrigin(base);
  if (!origin || !/^\/api\/mattr\/shared-artifact\?token=[A-Za-z0-9_-]{43}$/.test(path)) {
    return null;
  }
  return origin + path;
}

export function artifactFile(artifact: Pick<MatterBotArtifact, "kind" | "title" | "version">) {
  const extension = artifact.kind === "doc" ? "md" : artifact.kind === "html" ? "html" : "jsx";
  const stem = artifact.title
    .replace(/\.(?:md|html|jsx)$/i, "")
    .replace(/[^\p{L}\p{M}\p{N} _()-]+/gu, " ")
    .trim();
  // Leave room for the version and extension even when every character needs four UTF-8 bytes.
  const name = Array.from(stem).slice(0, 55).join("").trimEnd() || "Artifact";
  return {
    name: `${name} v${artifact.version}.${extension}`,
    mimeType:
      artifact.kind === "doc"
        ? "text/markdown"
        : artifact.kind === "html"
          ? "text/html"
          : "text/plain",
  };
}

export function artifactWordName(artifact: Pick<MatterBotArtifact, "title" | "version">) {
  return artifactFile({
    ...artifact,
    kind: "doc",
    title: artifact.title.replace(/\.docx$/i, ""),
  }).name.replace(/\.md$/, ".docx");
}

export async function artifactWordCopy(
  artifact: Pick<MatterBotArtifact, "title" | "version" | "kind"> & { readonly content: string },
) {
  if (artifact.kind !== "doc") throw new Error("Only documents can be exported as Word files.");
  const { artifactDocxBytes, DOCX_MIME } = await import("@t3tools/shared/matterArtifactDocx");
  return {
    bytes: artifactDocxBytes(artifact.content),
    attachment: { name: artifactWordName(artifact), mimeType: DOCX_MIME },
  };
}
