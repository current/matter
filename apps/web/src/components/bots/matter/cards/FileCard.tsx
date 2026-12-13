import { useGT } from "gt-react";
import { ChevronRightIcon, FileTextIcon } from "lucide-react";
import { use } from "react";

import { ArtifactChatContext } from "../MatterArtifactTurnCards";
import type { BotCardViewProps } from "./botCardParts";

/** A file the bot made: one of its artifacts (opens in the artifact reader) or a Documents file. */
export function FileCard({ card }: BotCardViewProps<"file">) {
  const gt = useGT();
  const artifacts = use(ArtifactChatContext);
  const { ref, note } = card.payload;
  const artifact =
    "artifactId" in ref && artifacts
      ? [...artifacts.cards.values()].flat().find(({ item }) => item.id === ref.artifactId)?.item
      : undefined;
  const name =
    "documentPath" in ref
      ? (ref.documentPath.split("/").pop() ?? ref.documentPath)
      : (artifact?.title ?? card.title ?? gt`Artifact`);
  const detail =
    "documentPath" in ref
      ? ref.documentPath
      : ref.version !== undefined
        ? gt`Version ${{ version: ref.version }}`
        : gt`Latest version`;
  const body = (
    <>
      <span data-mbc-file-glyph="" aria-hidden>
        <FileTextIcon />
      </span>
      <span data-mbc-file-text="">
        <span data-mbc-file-name="" dir="auto">
          {name}
        </span>
        <span data-mbc-file-detail="" dir="auto">
          {detail}
        </span>
      </span>
    </>
  );
  return (
    <div data-mbc-body="">
      {note ? (
        <div data-mbc-text="" dir="auto">
          {note}
        </div>
      ) : null}
      {artifact && artifacts ? (
        <button
          type="button"
          data-mbc-file=""
          onClick={() =>
            artifacts.onOpen(
              artifact,
              "version" in ref && ref.version ? ref.version : artifact.version,
            )
          }
        >
          {body}
          <ChevronRightIcon data-mbc-file-open="" aria-hidden />
        </button>
      ) : (
        <div data-mbc-file="">{body}</div>
      )}
    </div>
  );
}
