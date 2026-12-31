import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import {
  artifactShareOrigin,
  artifactShareUrlForSlug,
  parseArtifactSlug,
  resolveCanonicalArtifactShareUrl,
} from "@t3tools/shared/matterArtifactLinks";

export {
  artifactShareOrigin,
  artifactShareUrlForSlug,
  parseArtifactSlug,
  resolveCanonicalArtifactShareUrl,
};

export function artifactLinkDraft(value: string, activeSlug?: string | null) {
  const slug = parseArtifactSlug(value);
  return { slug, keepsAddress: !!slug && slug === activeSlug };
}

export function artifactShareUrl(base: string, path: string): string | null {
  return resolveCanonicalArtifactShareUrl({ origin: base, path });
}

export function artifactFile(artifact: Pick<MatterBotArtifact, "kind" | "title" | "version">) {
  const extension =
    artifact.kind === "doc"
      ? "md"
      : artifact.kind === "html"
        ? "html"
        : artifact.kind === "ui"
          ? "json"
          : "jsx";
  const stem = artifact.title
    .replace(/\.(?:md|html|jsx|json)$/i, "")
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
          : artifact.kind === "ui"
            ? "application/json"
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
