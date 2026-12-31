import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  readArtifactPageMessage,
  type ArtifactPageValues,
} from "@t3tools/shared/matterArtifactPage";
import { T, useGT } from "gt-react";
import { DownloadIcon, PlayIcon, RotateCcwIcon, ShieldIcon, SquareIcon } from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "../../../composerDraftStore";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useCopyToClipboard } from "../../../hooks/useCopyToClipboard";
import { useStableCallback } from "../../../hooks/useStableCallback";

import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../ui/empty";
import type { ArtifactDocument } from "./matterArtifactDocument";
import { readArtifactPageValues, saveArtifactPageValues } from "./matterArtifactPageStorage";

interface PreviewProps {
  kind: "html" | "react";
  content: string;
  /** The saved artifact, whose fields this device remembers. Absent for one never saved. */
  id?: string | undefined;
  /** The chat an answer can go to, and what to do once it is in the draft. */
  chat?: { threadRef: ScopedThreadRef; onAdded?: () => void } | undefined;
  /** A saved version the host holds back while this page runs. */
  newer?: { version: number; content: string; onOpen: () => void } | undefined;
  /** Tells the host to keep, or stop keeping, the content it passes. */
  onHold?: (hold: boolean) => void;
}
type PreviewResult = ArtifactDocument | "loading" | "failed" | "unsupported";

async function preparePreview(
  kind: PreviewProps["kind"],
  content: string,
  values: ArtifactPageValues,
) {
  try {
    const { buildArtifactDocument } = await import("./matterArtifactDocument");
    return buildArtifactDocument(kind, content, { values }) ?? "unsupported";
  } catch {
    return "failed";
  }
}

async function downloadPreview(kind: PreviewProps["kind"], content: string, title: string) {
  // The file is the page as saved, without what this person typed in it.
  const { buildArtifactDocument } = await import("./matterArtifactDocument");
  const preview = buildArtifactDocument(kind, content);
  if (!preview) return;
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

export function MatterArtifactPreview({ kind, content, id, chat, newer, onHold }: PreviewProps) {
  const gt = useGT();
  const [viewport, setViewport] = useState<"fit" | "desktop" | "mobile">("fit");
  const [reset, setReset] = useState(0);
  const [answer, setAnswer] = useState("");
  const [opened, setOpened] = useState<{ content: string; result: PreviewResult } | null>(null);
  // Consent belongs to this exact revision, including while the parser is loading.
  if (opened && opened.content !== content) setOpened(null);
  const preview = opened?.content === content ? opened.result : null;
  const saved = () => (id === undefined ? {} : readArtifactPageValues(id));
  const hear = useStableCallback((frame: HTMLIFrameElement, event: MessageEvent) => {
    // Any frame can post here. Only this page's own window speaks for it.
    if (event.source !== frame.contentWindow) return;
    const message = readArtifactPageMessage(event.data);
    if (!message) return;
    if (id !== undefined) saveArtifactPageValues(id, message.values);
    setAnswer(message.answer ?? "");
  });
  const [listen] = useState(() => (frame: HTMLIFrameElement | null) => {
    const host = frame?.ownerDocument.defaultView;
    if (!frame || !host) return;
    const listener = (event: MessageEvent) => hear(frame, event);
    host.addEventListener("message", listener);
    return () => host.removeEventListener("message", listener);
  });
  const startOver = async () => {
    const message = gt`Start over? This clears what you picked and typed on this page.`;
    const confirmed = await (requestConfirmDialog(message, {
      variant: "destructive",
      confirmLabel: gt`Start over`,
    }) ?? window.confirm(message));
    if (!confirmed) return;
    if (id !== undefined) saveArtifactPageValues(id, {});
    const result = await preparePreview(kind, content, {});
    setAnswer("");
    setReset((n) => n + 1);
    setOpened({ content, result });
  };
  const open = async () => {
    const loading = { content, result: "loading" as const };
    setOpened(loading);
    onHold?.(true);
    const result = await preparePreview(kind, content, saved());
    setOpened((latest) => (latest === loading ? { content, result } : latest));
    if (typeof result === "string") onHold?.(false);
  };
  const openNewer = async (next: NonNullable<typeof newer>) => {
    // The running page stays up until its replacement is ready.
    const result = await preparePreview(kind, next.content, saved());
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
              onClick={() => void downloadPreview(kind, content, gt`Preview`)}
            >
              <DownloadIcon aria-hidden />
            </Button>
            {preview.remembers ? (
              <Button size="xs" variant="ghost-muted" onClick={() => void startOver()}>
                <RotateCcwIcon aria-hidden />
                {gt`Start over`}
              </Button>
            ) : null}
            <Button size="xs" variant="outline" onClick={stop}>
              <SquareIcon aria-hidden />
              {gt`Stop preview`}
            </Button>
          </div>
        </div>
        <div className="@container flex min-h-0 flex-1 justify-center overflow-hidden bg-muted/40">
          <iframe
            key={`${reset}:${content}`}
            ref={listen}
            title={gt`Preview`}
            sandbox={preview.sandbox}
            referrerPolicy="no-referrer"
            srcDoc={preview.srcDoc}
            className={`h-full w-full shrink-0 border-0 bg-white scheme-light dark:scheme-dark ${viewport === "mobile" ? "max-w-[390px] ring-1 ring-border" : viewport === "desktop" ? "[zoom:min(1,calc(100cqw/1024px))]" : ""}`}
          />
        </div>
        {preview.answer ? <PageAnswer key={reset} text={answer} chat={chat} /> : null}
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
              blocked. What you pick and type stays on this device.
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

/** Drawn by the app, outside the page: a page can offer its answer but never send it. */
function PageAnswer({ text, chat }: { text: string; chat: PreviewProps["chat"] }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [added, setAdded] = useState<string | null>(null);
  const add = ({ threadRef, onAdded }: NonNullable<typeof chat>) => {
    const drafts = useComposerDraftStore.getState();
    const previous = drafts.getComposerDraft(threadRef)?.prompt ?? "";
    drafts.setPrompt(threadRef, previous.trim() ? `${previous}\n\n${text}` : text);
    setAdded(text);
    onAdded?.();
  };
  return (
    <div
      role="group"
      aria-label={gt`Your answer`}
      className="flex shrink-0 flex-wrap items-center gap-2 border-t px-3 py-2"
      data-matter-artifact-answer=""
    >
      <span role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
        {added !== null && added === text
          ? gt`Added to your draft. Read it before you send.`
          : gt`Your answer`}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={!text}
        onClick={() => copyToClipboard(text, undefined)}
      >
        {isCopied ? gt`Copied` : gt`Copy`}
      </Button>
      {chat ? (
        <Button size="sm" disabled={!text} onClick={() => add(chat)}>
          {gt`Add to chat`}
        </Button>
      ) : null}
    </div>
  );
}
