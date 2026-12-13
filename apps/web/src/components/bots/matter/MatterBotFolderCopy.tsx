import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { useLayoutEffect, useRef, useState } from "react";
import { MatterApiError } from "../../../addons/matterApi";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import {
  batchFiles,
  batchMB,
  copyFolder,
  folderTotals,
  type FolderResult,
  type reviewFolder,
} from "./matterBotFolderCopy.logic";
import type { BotDocuments } from "./useBotDocuments";

export type FolderSelection = {
  review: Exclude<ReturnType<typeof reviewFolder>, string>;
  target: BotDocuments;
  signal: AbortSignal;
};

const apiFailure = Schema.is(MatterApiError);

export function MatterBotFolderCopy({
  selection,
  onClose,
}: {
  selection: FolderSelection;
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { review, target, signal } = selection;
  const { eligible, skipped, root } = review;
  const [selected, setSelected] = useState<readonly File[]>([]);
  const [results, setResults] = useState<ReadonlyMap<string, FolderResult>>(new Map());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(signal.aborted);
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retire the pick with the original session, even while the review is idle
  useLayoutEffect(() => {
    const retire = () => setExpired(true);
    signal.addEventListener("abort", retire);
    return () => {
      signal.removeEventListener("abort", retire);
      request.current?.abort();
    };
  }, [signal]);
  const remaining = selected.filter((file) => !results.has(file.name));
  const { bytes, over } = folderTotals(remaining);
  const copied = eligible.filter((file) => results.get(file.name) === "copied");
  const finished = !pending && results.size > 0 && !remaining.length;
  const skippedCount = Object.values(skipped).reduce((a, b) => a + b, 0);
  const copy = async () => {
    if (request.current || signal.aborted || !remaining.length || over) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError("");
    try {
      const result = await copyFolder(
        target,
        remaining,
        AbortSignal.any([signal, controller.signal, AbortSignal.timeout(60_000)]),
        (name, status) => setResults((current) => new Map(current).set(name, status)),
      );
      if (result === "access") setExpired(true);
      else if (result === "limit") setError(gt`Check the space and file count in Documents.`);
      else if (result !== "done")
        setError(gt`Couldn’t confirm the copy. Check Documents before retrying.`);
    } catch (cause) {
      const status = apiFailure(cause) ? cause.status : 0;
      if (status === 401 || status === 403) setExpired(true);
      else
        setError(
          controller.signal.aborted
            ? gt`Copy canceled. A file already sent may still arrive. Retry skips existing names.`
            : status === 409
              ? gt`A file already exists or another device has control. Nothing was replaced.`
              : status === 413
                ? gt`Documents is full. Free up space or select fewer files.`
                : gt`Copy stopped. Check the files and connection. Retry skips existing names.`,
        );
    }
    request.current = null;
    setPending(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        if (request.current) request.current.abort();
        else onClose();
      }}
    >
      <DialogPopup className="max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Copy from ${{ root }}`}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {gt`Choose files to copy once to ${{ name: target.name }}’s Documents on ${{ host: target.host }}. Existing files stay as they are. Changes won’t sync.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {expired ? (
            <p
              role="alert"
              className="text-sm text-destructive"
            >{gt`Access changed. Check Documents for any copies and choose the folder again.`}</p>
          ) : (
            <>
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>{gt`Top-level documents and images only. Up to ${{ count: batchFiles }} files, 8 MB each and ${{ total: batchMB }} MB total.`}</p>
                {skippedCount > 0 && (
                  <details>
                    <summary className="cursor-pointer">{gt`Skipped ${{ count: skippedCount }} · ${{ existing: skipped.conflict }} already in Documents`}</summary>
                    <p>{gt`${{ nested: skipped.nested }} in subfolders · ${{ large: skipped.oversized }} over 8 MB · ${{ duplicates: skipped.ambiguous }} with duplicate names`}</p>
                    <p>{gt`${{ count: skipped.excluded }} hidden, sensitive, JSON or unsupported files`}</p>
                  </details>
                )}
              </div>
              {eligible.length ? (
                <ul
                  className="max-h-60 divide-y divide-(--mk-line) overflow-y-auto overscroll-contain"
                  aria-label={gt`Files in ${{ root }}`}
                >
                  {eligible.map((file) => {
                    const result = results.get(file.name);
                    return (
                      <li key={file.name}>
                        <label className="flex items-center gap-2 py-2 pe-1 text-sm">
                          <Checkbox
                            checked={result ? result === "copied" : selected.includes(file)}
                            disabled={pending || !!result}
                            onCheckedChange={(checked) =>
                              setSelected((current) =>
                                checked
                                  ? [...current, file]
                                  : current.filter((item) => item !== file),
                              )
                            }
                          />
                          <bdi className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">
                            {file.name}
                          </bdi>
                          <span className="text-xs text-muted-foreground">
                            {result === "copied"
                              ? gt`Copied`
                              : result === "exists"
                                ? gt`Already in Documents`
                                : formatAttachmentSize(file.size, messages, locale)}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm">{gt`No new documents to copy.`}</p>
              )}
              {eligible.length > 0 && (
                <p role="status" className="text-sm tabular-nums">
                  {pending
                    ? gt`Copying… ${{ count: remaining.length }} remaining`
                    : finished
                      ? copied.length
                        ? gt`${{ count: copied.length }} copied · ${{ size: formatAttachmentSize(folderTotals(copied).bytes, messages, locale) }}`
                        : gt`Already in Documents`
                      : results.size
                        ? gt`${{ copied: copied.length }} copied · ${{ count: remaining.length }} selected · ${{ size: bytes.toLocaleString(locale) }} bytes`
                        : gt`${{ count: remaining.length }} of ${{ available: eligible.length }} selected · ${{ size: bytes.toLocaleString(locale) }} bytes`}
                </p>
              )}
              {over && (
                <p
                  role="alert"
                  className="text-sm text-destructive"
                >{gt`Select fewer files to stay within the limits.`}</p>
              )}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {pending ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => request.current?.abort()}
            >{gt`Cancel copy`}</Button>
          ) : (
            <>
              <Button
                variant={finished || expired || !eligible.length ? "default" : "outline"}
                size="sm"
                onClick={onClose}
              >
                {results.size || expired || !eligible.length ? gt`Done` : gt`Cancel`}
              </Button>
              {!finished && !expired && eligible.length > results.size && (
                <Button size="sm" disabled={over || !remaining.length} onClick={copy}>
                  {error ? gt`Retry selected` : gt`Copy to Documents`}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
