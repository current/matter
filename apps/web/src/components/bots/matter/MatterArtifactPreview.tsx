import { T, useGT } from "gt-react";
import { DownloadIcon, PlayIcon, RotateCcwIcon, ShieldIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import type { ArtifactDocument } from "./matterArtifactDocument";

interface PreviewProps {
  kind: "html" | "react";
  content: string;
  /** A saved version the host holds back while this page runs. */
  newer?: { version: number; content: string; onOpen: () => void } | undefined;
  /** Tells the host to keep, or stop keeping, the content it passes. */
  onHold?: (hold: boolean) => void;
}
type PreviewResult = ArtifactDocument | "loading" | "failed" | "unsupported";

async function preparePreview(kind: PreviewProps["kind"], content: string) {
  try {
    const { buildArtifactDocument } = await import("./matterArtifactDocument");
    return buildArtifactDocument(kind, content) ?? "unsupported";
  } catch {
    return "failed";
  }
}

function downloadPreview(preview: ArtifactDocument, title: string) {
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.setAttribute("sandbox", preview.sandbox);
  frame.referrerPolicy = "no-referrer";
  frame.srcdoc = preview.srcDoc;
  // Serialize the frame itself so the downloaded file retains the isolation of the in-app preview.
  const page =
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Matter</title><style>iframe{position:fixed;inset:0;width:100%;height:100%;border:0;color-scheme:light dark}</style>' +
    frame.outerHTML;
  downloadBlob(new Blob([page], { type: "text/html;charset=utf-8" }), "matter-preview.html");
}

export function MatterArtifactPreview({ kind, content, newer, onHold }: PreviewProps) {
  const gt = useGT();
  const [viewport, setViewport] = useState<"fit" | "desktop" | "mobile">("fit");
  const [reset, setReset] = useState(0);
  const [opened, setOpened] = useState<{ content: string; result: PreviewResult } | null>(null);
  // Consent belongs to this exact revision, including while the parser is loading.
  if (opened && opened.content !== content) setOpened(null);
  const preview = opened?.content === content ? opened.result : null;
  const open = async () => {
    const loading = { content, result: "loading" as const };
    setOpened(loading);
    onHold?.(true);
    const result = await preparePreview(kind, content);
    setOpened((latest) => (latest === loading ? { content, result } : latest));
    if (typeof result === "string") onHold?.(false);
  };
  const openNewer = async (next: NonNullable<typeof newer>) => {
    // The running page stays up until its replacement is ready.
    const result = await preparePreview(kind, next.content);
    setOpened({ content: next.content, result });
    next.onOpen();
  };
  const stop = () => {
    setOpened(null);
    onHold?.(false);
  };

  if (preview && typeof preview === "object") {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5">
          <MatterSegmented<"fit" | "desktop" | "mobile">
            label={gt`Preview size`}
            value={viewport}
            onChange={setViewport}
            options={[
              { value: "fit", label: gt`Fit` },
              { value: "desktop", label: gt`Desktop` },
              { value: "mobile", label: gt`Mobile` },
            ]}
          />
          <div className="ms-auto flex items-center gap-1.5">
            <span role="status" className="text-xs text-muted-foreground">
              {newer ? gt`Newer version ready` : null}
            </span>
            {newer ? (
              <Button size="xs" variant="outline" onClick={() => void openNewer(newer)}>
                {gt`Open version ${{ version: newer.version }}`}
              </Button>
            ) : null}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Download offline preview`}
              title={gt`Download offline preview`}
              onClick={() => downloadPreview(preview, gt`Preview`)}
            >
              <DownloadIcon aria-hidden />
            </Button>
            <Button size="xs" variant="ghost-muted" onClick={() => setReset((n) => n + 1)}>
              <RotateCcwIcon aria-hidden />
              {gt`Reset`}
            </Button>
            <Button size="xs" variant="outline" onClick={stop}>
              <SquareIcon aria-hidden />
              {gt`Stop preview`}
            </Button>
          </div>
        </div>
        <div className="@container flex min-h-0 flex-1 justify-center overflow-hidden bg-muted/40">
          <iframe
            key={`${reset}:${content}`}
            title={gt`Preview`}
            sandbox={preview.sandbox}
            referrerPolicy="no-referrer"
            srcDoc={preview.srcDoc}
            className={`h-full w-full shrink-0 border-0 bg-white scheme-light dark:scheme-dark ${viewport === "mobile" ? "max-w-[390px] ring-1 ring-border" : viewport === "desktop" ? "[zoom:min(1,calc(100cqw/1024px))]" : ""}`}
          />
        </div>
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
            <T>Preview unavailable</T>
          ) : (
            <T>Offline preview</T>
          )}
        </EmptyTitle>
        <EmptyDescription>
          {preview === "unsupported" ? (
            kind === "react" ? (
              <T>
                Switch to Source to read this app. For a preview, ask for simple JSX with local
                data, inline styles and SVG charts.
              </T>
            ) : (
              <T>
                Switch to Source to read this page. For a preview, ask for self-contained HTML with
                visible content that works without scripts.
              </T>
            )
          ) : preview === "failed" ? (
            <T>We couldn’t load the preview. Try again or open Source to read the file.</T>
          ) : (
            <T>
              Try local controls in an isolated view. Scripts from the app and network requests are
              blocked. Changes disappear when you stop.
            </T>
          )}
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
