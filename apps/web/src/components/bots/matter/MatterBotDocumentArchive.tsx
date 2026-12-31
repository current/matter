import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopDocuments,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import {
  DOCUMENT_ARCHIVE_MAX_BYTES,
  DOCUMENT_ARCHIVE_MAX_FILES,
  documentArchiveSelection,
  documentArchiveSize,
  exportableDocument,
} from "@t3tools/shared/matterDocumentArchive";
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
import { toastManager } from "../../ui/toast";
import { documentController, downloadDocumentArchive } from "./matterBotDocuments.logic";
import { useMatterBotsQuery } from "./matterBotsApi";
import type { BotDocuments } from "./useBotDocuments";

export type ArchiveReview = {
  documents: MatterDesktopDocuments;
  target: BotDocuments;
  signal: AbortSignal;
};

const apiFailure = Schema.is(MatterApiError);
const maxMB = DOCUMENT_ARCHIVE_MAX_BYTES / (1024 * 1024);
type ReviewState = "ready" | "pending" | "access" | "changed" | "limit" | "failed";

export function MatterBotDocumentArchive({
  review,
  onClose,
}: {
  review: ArchiveReview;
  onClose: (reason: "return" | "changed" | "dismiss") => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const { documents, target, signal } = review;
  const [selected, setSelected] = useState<readonly MatterDesktopFile[]>([]);
  const [state, setState] = useState<ReviewState>(signal.aborted ? "access" : "ready");
  const pending = state === "pending";
  const changed = state === "changed";
  const request = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire the review with its original chat and abort the download on unmount
  useLayoutEffect(() => {
    const retire = () => setState("access");
    signal.addEventListener("abort", retire);
    return () => {
      signal.removeEventListener("abort", retire);
      request.current?.abort();
    };
  }, [signal]);
  const owner = useMatterBotsQuery(state === "access" ? null : target.path, (cancel) =>
    documentController(target, AbortSignal.any([signal, cancel, AbortSignal.timeout(60_000)])),
  );
  const controller = owner.data;
  const unavailable =
    state === "access" || (!owner.loading && (!controller || controller === "another-device"));
  const { bytes, valid } = documentArchiveSelection(selected);
  const size = documentArchiveSize(bytes, (value) => formatAttachmentSize(value, messages, locale));
  const over = selected.length > DOCUMENT_ARCHIVE_MAX_FILES || bytes > DOCUMENT_ARCHIVE_MAX_BYTES;
  const close = () => {
    request.current?.abort();
    onClose(unavailable || changed ? "dismiss" : "return");
  };
  const download = async () => {
    if (
      request.current ||
      signal.aborted ||
      !valid ||
      changed ||
      !controller ||
      controller === "another-device"
    )
      return;
    const cancel = new AbortController();
    request.current = cancel;
    setState("pending");
    const result = await downloadDocumentArchive(
      target,
      controller,
      selected,
      AbortSignal.any([signal, cancel.signal, AbortSignal.timeout(60_000)]),
    ).catch((cause: unknown) =>
      apiFailure(cause) && (cause.status === 401 || cause.status === 403) ? "access" : "failed",
    );
    if (cancel.signal.aborted || signal.aborted) return;
    request.current = null;
    if (result === "started") {
      toastManager.add({ type: "success", title: gt`Download started` });
      onClose("return");
    } else if (result === "access" || result === "changed" || result === "limit") setState(result);
    else setState("failed");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{gt`Download ZIP`}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {gt`Choose files from ${{ name: target.name }}’s Documents on ${{ host: target.host }}. The originals stay on the computer.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {unavailable || changed ? (
            <p role="alert" className="text-sm text-destructive">
              {changed
                ? gt`A file changed or someone else took control. Refresh Documents and select the files again.`
                : gt`Couldn’t confirm access. Check who has control and reopen Documents.`}
            </p>
          ) : (
            <>
              <div className="space-y-1 text-xs text-muted-foreground">
                <p>{gt`Up to ${{ count: DOCUMENT_ARCHIVE_MAX_FILES }} files, 8 MB each and ${{ total: maxMB }} MB total.`}</p>
                {documents.truncated && (
                  <p>{gt`Only some files are shown. Open Desktop apps to see the whole folder.`}</p>
                )}
              </div>
              <ul
                className="max-h-60 divide-y divide-(--mk-line) overflow-y-auto overscroll-contain"
                aria-label={gt`Documents`}
              >
                {documents.files.map((file) => {
                  const eligible = exportableDocument(file);
                  return (
                    <li key={file.name}>
                      <label className="flex items-center gap-2 py-2 pe-1 text-sm">
                        <Checkbox
                          checked={selected.includes(file)}
                          disabled={pending || !eligible}
                          onCheckedChange={(checked) => {
                            setState("ready");
                            setSelected((current) =>
                              checked
                                ? [...current, file]
                                : current.filter((item) => item !== file),
                            );
                          }}
                        />
                        <bdi className="min-w-0 flex-1 wrap-anywhere whitespace-pre-wrap">
                          {file.name}
                        </bdi>
                        <span className="text-end text-xs text-muted-foreground">
                          {formatAttachmentSize(file.bytes, messages, locale)}
                          {!eligible && (
                            <span className="block">
                              {file.bytes > MATTER_DESKTOP_FILE_BYTES
                                ? gt`Over 8 MB`
                                : gt`Unavailable for ZIP`}
                            </span>
                          )}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <p role="status" className="text-sm tabular-nums">
                {gt`${{ count: selected.length }} selected · ${{ size }}`}
              </p>
              {selected.length > 0 && !valid && (
                <p role="alert" className="text-sm text-destructive">
                  {over
                    ? gt`Select fewer files to stay within the limits.`
                    : gt`Some file names match. Select only one of each name.`}
                </p>
              )}
              {(state === "limit" || state === "failed") && (
                <p role="alert" className="text-sm text-destructive">
                  {state === "limit"
                    ? gt`The ZIP is too large. Select fewer files.`
                    : gt`Couldn’t download the ZIP. Check the connection and try again.`}
                </p>
              )}
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {changed ? (
            <>
              <Button size="sm" variant="outline" onClick={close}>
                {gt`Cancel`}
              </Button>
              <Button size="sm" onClick={() => onClose("changed")}>
                {gt`Refresh Documents`}
              </Button>
            </>
          ) : unavailable ? (
            <Button size="sm" onClick={close}>
              {gt`Done`}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={close}>
                {pending ? gt`Cancel download` : gt`Cancel`}
              </Button>
              <Button size="sm" disabled={!valid || pending || owner.loading} onClick={download}>
                {pending
                  ? gt`Preparing ZIP…`
                  : owner.loading
                    ? gt`Checking access…`
                    : gt`Download ZIP`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
