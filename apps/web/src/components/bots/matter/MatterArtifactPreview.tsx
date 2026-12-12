import { msg, T, useGT, useMessages } from "gt-react";
import { PlayIcon, ShieldIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import type { ArtifactDocument } from "./matterArtifactDocument";

type PreviewProps = { kind: "html" | "react"; content: string };

async function preparePreview(kind: PreviewProps["kind"], content: string) {
  try {
    const { buildArtifactDocument } = await import("./matterArtifactDocument");
    return buildArtifactDocument(kind, content) ?? "unsupported";
  } catch {
    return "failed";
  }
}

export function MatterArtifactPreview({ kind, content }: PreviewProps) {
  // Consent belongs to this exact revision, including while the parser is loading.
  return <PreviewRevision key={`${kind}:${content}`} kind={kind} content={content} />;
}

function PreviewRevision({ kind, content }: PreviewProps) {
  const gt = useGT();
  const m = useMessages();
  const [preview, setPreview] = useState<
    ArtifactDocument | "loading" | "failed" | "unsupported" | null
  >(null);
  const open = async () => {
    setPreview("loading");
    setPreview(await preparePreview(kind, content));
  };

  if (preview && typeof preview === "object") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 justify-end border-b px-3 py-1.5">
          <Button size="xs" variant="outline" onClick={() => setPreview(null)}>
            <SquareIcon aria-hidden />
            {gt`Stop preview`}
          </Button>
        </div>
        <iframe
          title={gt`Preview`}
          sandbox={preview.sandbox}
          referrerPolicy="no-referrer"
          srcDoc={preview.srcDoc}
          className="min-h-0 w-full flex-1 border-0 bg-white scheme-light"
        />
      </div>
    );
  }

  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldIcon aria-hidden />
        </EmptyMedia>
        <EmptyTitle role="status">
          {preview === "failed" || preview === "unsupported" ? (
            m(msg("Could not preview this file."))
          ) : (
            <T>Preview</T>
          )}
        </EmptyTitle>
        <EmptyDescription>
          <T>
            You can try HTML controls and simple JSX counters and toggles. Custom scripts and
            external resources are blocked.
          </T>
        </EmptyDescription>
      </EmptyHeader>
      {preview !== "unsupported" && (
        <Button
          size="sm"
          variant="outline"
          disabled={preview === "loading"}
          onClick={() => void open()}
        >
          <PlayIcon aria-hidden />
          {preview === "loading" ? (
            gt`Loading…`
          ) : preview === "failed" ? (
            <T>Retry</T>
          ) : (
            gt`Open preview`
          )}
        </Button>
      )}
    </Empty>
  );
}
