import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import { artifactPlainText } from "@t3tools/shared/matterArtifactExcerpt";
import { extractMatterUiExcerpt } from "@t3tools/shared/matterJsonRenderCatalog";

/** What a host keeps beside a saved version for its card in the chat. Clients cut it to one line. */
export function artifactCardText({
  kind,
  title,
  content,
}: Pick<MatterChatArtifact, "kind" | "title"> & { content: string }): string {
  const text =
    kind === "ui"
      ? extractMatterUiExcerpt(content, title)
      : artifactPlainText(content, kind, title);
  const words = text.replace(/[^\S\n]+/g, " ").trim();
  // Most pages open with their title, which the card already shows.
  const body = words.toLowerCase().startsWith(title.trim().toLowerCase())
    ? words.slice(title.trim().length).trim()
    : words;
  return Array.from(body).slice(0, 320).join("");
}
