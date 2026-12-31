import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import {
  MATTER_DESKTOP_FILE_BYTES,
  MatterDesktopDocuments,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import {
  DownloadIcon,
  FolderIcon,
  PaperclipIcon,
  RefreshCwIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { MatterApiError, matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { requestConfirmDialog } from "../../../confirmDialog";
import { useRenderedAppearance } from "../../../hooks/useTheme";
import { useFormattingLocale } from "../../../i18n/I18nProvider";
import { readEnvironment } from "../../../state/environments";
import { PierreEntryIcon } from "../../chat/PierreEntryIcon";
import { downloadBlob } from "../../matterDesign/lib/downloadBlob";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogFooter,
} from "../../ui/dialog";
import { Empty, EmptyMedia, EmptyHeader, EmptyTitle, EmptyDescription } from "../../ui/empty";
import { Spinner } from "../../ui/spinner";
import { toastManager } from "../../ui/toast";
import { attachDocumentToDraft } from "./matterDocumentDraft";
import { documentBytes, validDocumentName } from "./matterBotDocuments.logic";
import { MatterBotDocumentArchive, type ArchiveReview } from "./MatterBotDocumentArchive.tsx";
import { MatterBotFolderCopy, type FolderSelection } from "./MatterBotFolderCopy.tsx";
import { folderEntries, reviewFolder } from "./matterBotFolderCopy.logic";
import { useBotDocuments } from "./useBotDocuments";
import { useMatterBotsQuery } from "./matterBotsApi";

const decodeFiles = Schema.decodeUnknownSync(MatterDesktopDocuments);
const apiFailure = Schema.is(MatterApiError);

function fileContent(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onabort = () => reject(new Error("Aborted"));
    reader.onload = () => {
      const value = reader.result;
      if (typeof value !== "string" || !value.includes(";base64,"))
        return reject(new Error("Invalid file"));
      resolve(value.slice(value.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

type Props = {
  config: MatterApiConfig;
  path: string;
  /** This device may change the folder: no other device has control. */
  allowUpload: boolean;
  /** Desktop apps share the folder. Without them it holds what the browser downloads. */
  apps: boolean;
};
export function MatterComputerDocuments({ config, path, allowUpload, apps }: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost-muted"
        className="ms-auto"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <FolderIcon />
        {gt`Documents`}
      </Button>
      {open && (
        <Files
          config={config}
          path={path + "/documents"}
          allowUpload={allowUpload}
          apps={apps}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Files({ config, path, allowUpload, apps, onClose }: Props & { onClose: () => void }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const messages = useMessages();
  const theme = useRenderedAppearance();
  const target = useBotDocuments({ config, path, allowUpload });
  const [folder, setFolder] = useState<FolderSelection | null>(null);
  const [archive, setArchive] = useState<ArchiveReview | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const picking = useRef<AbortSignal | null>(null);
  const [revision, reload] = useState(0);
  const [error, showError] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const locked = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useMatterBotsQuery(JSON.stringify([config.baseUrl, path, revision]), (signal) =>
    matterApiRequest(config, path, { signal }).then(decodeFiles),
  );
  const refresh = () => {
    reload((n) => n + 1);
    showError("");
  };
  const transfer = async (item: File | MatterDesktopFile, attach = false) => {
    if (locked.current || (attach && !target)) return;
    const uploading = "size" in item;
    const { name } = item;
    if (!validDocumentName(name)) {
      showError(
        gt`Choose a document, spreadsheet, presentation, text file or image with a short filename.`,
      );
      return;
    }
    if (
      uploading
        ? !allowUpload || item.size > MATTER_DESKTOP_FILE_BYTES
        : item.bytes > MATTER_DESKTOP_FILE_BYTES
    ) {
      showError(gt`Choose a file up to 8 MB.`);
      return;
    }
    locked.current = true;
    setPending(uploading ? "" : attach ? "draft/" + name : name);
    showError("");
    try {
      if (uploading) {
        const data = await fileContent(item);
        await matterApiRequest(config, path + "/upload", { method: "POST", body: { name, data } });
        refresh();
      } else {
        const signal = attach ? target?.begin() : undefined;
        const bytes = documentBytes(
          item,
          await matterApiRequest(config, path + "/download", {
            method: "POST",
            body: { name },
            ...(signal ? { signal } : {}),
          }),
        );
        if (!attach) {
          downloadBlob(new Blob([bytes], { type: "application/octet-stream" }), name);
        } else if (target && signal && (await target.validate(signal))) {
          const limit = readEnvironment(target.thread.environmentId)?.serverConfig?.environment
            .capabilities.fileAttachments?.maxUploadBytes;
          const result = attachDocumentToDraft(target.thread, name, bytes, limit);
          if (result === "added") {
            toastManager.add({ type: "success", title: gt`Added ${{ name }} to the chat draft` });
            onClose();
          } else {
            showError(
              result === "duplicate"
                ? gt`A file with this name is already in the draft.`
                : gt`This file doesn’t fit in the draft. Check the attachment limits.`,
            );
          }
        } else {
          showError(gt`Check this bot’s chat and your access on the host.`);
        }
      }
    } catch (cause) {
      const status = apiFailure(cause) ? cause.status : 0;
      showError(
        status === 409 && uploading
          ? gt`Check who has control and choose a name that isn’t in Documents.`
          : status === 413
            ? gt`The file or folder is too large. Free up space or choose a smaller file.`
            : gt`Couldn’t transfer the file. Refresh Documents and check the connection.`,
      );
    }
    locked.current = false;
    setPending(null);
  };
  const remove = async (file: MatterDesktopFile) => {
    if (locked.current || !file.revision) return;
    const { name } = file;
    const text = gt`Delete “${{ name }}” from this bot’s computer? This can’t be undone.`;
    const confirmed =
      (await requestConfirmDialog(text, {
        confirmLabel: gt`Delete`,
        variant: "destructive",
      })) ?? window.confirm(text);
    if (!confirmed || locked.current) return;
    locked.current = true;
    setPending("delete/" + name);
    showError("");
    try {
      await matterApiRequest(config, path + "/delete", {
        method: "POST",
        body: { name, revision: file.revision },
      });
      refresh();
    } catch (cause) {
      const status = apiFailure(cause) ? cause.status : 0;
      // Someone else may have deleted or changed it: show the folder as it is now.
      if (status === 404 || status === 409) reload((n) => n + 1);
      showError(
        status === 404
          ? gt`That file is already gone.`
          : status === 409
            ? gt`The file changed, or another device has control. Check the list and try again.`
            : gt`Couldn’t delete the file. Refresh Documents and check the connection.`,
      );
    }
    locked.current = false;
    setPending(null);
  };
  if (archive) {
    return (
      <MatterBotDocumentArchive
        review={archive}
        onClose={(reason) => {
          setArchive(null);
          if (reason === "changed") refresh();
          if (reason === "dismiss") onClose();
        }}
      />
    );
  }
  if (folder) {
    return (
      <MatterBotFolderCopy
        selection={folder}
        onClose={() => {
          setFolder(null);
          refresh();
        }}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !locked.current) onClose();
      }}
    >
      <DialogPopup className="max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle>{gt`Documents`}</DialogTitle>
            {list.data?.canExportArchive === true && list.data.files.length > 0 && !list.error && (
              <Button
                size="sm"
                variant="ghost-muted"
                aria-haspopup="dialog"
                disabled={!allowUpload || !target || pending !== null || list.loading}
                onClick={() => {
                  if (!target || !list.data || locked.current) return;
                  showError("");
                  setArchive({ documents: list.data, target, signal: target.reviewSignal() });
                }}
              >
                <DownloadIcon />
                {gt`Download ZIP…`}
              </Button>
            )}
          </div>
          <DialogDescription>
            {apps
              ? gt`These files stay on this bot’s computer when it sleeps. Transfer documents or images up to 8 MB each.`
              : gt`Documents and images the bot downloads in its browser stay here when its computer sleeps.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {list.loading && !list.data ? (
            <div className="flex justify-center py-10" role="status" aria-label={gt`Loading…`}>
              <Spinner />
            </div>
          ) : list.error ? (
            <p
              role="alert"
              className="text-sm text-destructive"
            >{gt`Couldn’t load Documents. Check the connection and refresh.`}</p>
          ) : list.data?.files.length ? (
            <ul className="divide-y divide-(--mk-line)" aria-label={gt`Documents`}>
              {list.data.files.map((file) => (
                <li key={file.name} className="flex min-w-0 items-center gap-3 py-2">
                  <PierreEntryIcon pathValue={file.name} kind="file" theme={theme} />
                  <div className="min-w-0 flex-1">
                    <p className="wrap-anywhere text-sm font-medium">{file.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {formatAttachmentSize(file.bytes, messages, locale)} ·{" "}
                      {new Date(file.updatedAt).toLocaleString(locale, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </p>
                  </div>
                  {file.bytes > MATTER_DESKTOP_FILE_BYTES ? (
                    <span className="text-xs text-muted-foreground">{gt`Over 8 MB`}</span>
                  ) : (
                    <>
                      {target && file.bytes > 0 && (
                        <Button
                          variant="ghost-muted"
                          size="icon-sm"
                          aria-label={gt`Attach ${{ name: file.name }} to chat draft`}
                          title={gt`Attach to chat draft`}
                          disabled={pending !== null || list.loading}
                          onClick={() => void transfer(file, true)}
                        >
                          {pending === "draft/" + file.name ? <Spinner /> : <PaperclipIcon />}
                        </Button>
                      )}
                      <Button
                        variant="ghost-muted"
                        size="icon-sm"
                        aria-label={gt`Download ${{ name: file.name }}`}
                        disabled={pending !== null}
                        onClick={() => void transfer(file)}
                      >
                        {pending === file.name ? <Spinner /> : <DownloadIcon />}
                      </Button>
                    </>
                  )}
                  {list.data?.canDelete === true && file.revision && (
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={gt`Delete ${{ name: file.name }}`}
                      disabled={!allowUpload || pending !== null || list.loading}
                      onClick={() => void remove(file)}
                    >
                      {pending === "delete/" + file.name ? <Spinner /> : <Trash2Icon />}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FolderIcon />
                </EmptyMedia>
                <EmptyTitle>{gt`No documents yet`}</EmptyTitle>
                <EmptyDescription>
                  {apps
                    ? gt`Save a file in Documents from a desktop app or upload one here.`
                    : gt`Files the bot downloads in its browser show up here.`}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {list.data?.truncated && (
            <p className="mt-2 text-sm text-muted-foreground">
              {apps
                ? gt`Only some files are shown. Open Desktop apps to see the whole folder.`
                : gt`Only some files are shown.`}
            </p>
          )}
          {error && (
            <p className="mt-2 text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <input
            type="file"
            hidden
            ref={input}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void transfer(file);
            }}
          />
          <Button
            size="icon-sm"
            variant="ghost-muted"
            disabled={pending !== null || list.loading}
            aria-label={gt`Refresh`}
            onClick={refresh}
          >
            {list.loading ? <Spinner /> : <RefreshCwIcon />}
          </Button>
          {apps && (
            <Button
              size="sm"
              variant="outline"
              disabled={!allowUpload || pending !== null}
              onClick={() => input.current?.click()}
            >
              {pending === "" ? <Spinner /> : <UploadIcon />}
              {gt`Upload file`}
            </Button>
          )}
          <input
            ref={picker}
            type="file"
            hidden
            onChange={(event) => {
              const files = event.currentTarget.files;
              const signal = picking.current;
              picking.current = null;
              if (!files?.length) {
                showError(gt`No files found. Choose a folder with documents.`);
                return;
              }
              if (
                !signal ||
                signal.aborted ||
                !target ||
                !allowUpload ||
                !list.data ||
                list.loading ||
                list.error
              ) {
                showError(gt`Access changed. Refresh Documents and choose the folder again.`);
              } else {
                const review = reviewFolder(files, list.data);
                if (review === "large")
                  showError(
                    gt`Choose a folder with at most ${{ count: folderEntries }} files, including subfolders.`,
                  );
                else if (review === "invalid")
                  showError(gt`Choose one folder without a hidden or sensitive name.`);
                else if (review === "incomplete")
                  showError(gt`Documents has too many entries to check for existing files.`);
                else setFolder({ review, target, signal });
              }
              event.currentTarget.value = "";
            }}
          />
          {apps ? (
            <Button
              size="sm"
              variant="outline"
              className="me-auto"
              disabled={
                !allowUpload ||
                !target ||
                pending !== null ||
                list.loading ||
                !list.data ||
                !!list.error
              }
              onClick={() => {
                const input = picker.current;
                if (!input || !target) return;
                if (!("webkitdirectory" in input)) {
                  showError(gt`This browser can only upload individual files.`);
                  return;
                }
                showError("");
                picking.current = target.reviewSignal();
                input.webkitdirectory = true;
                input.click();
              }}
            >{gt`Choose folder…`}</Button>
          ) : (
            <span className="me-auto" />
          )}
          <Button size="sm" disabled={pending !== null} onClick={onClose}>{gt`Done`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
