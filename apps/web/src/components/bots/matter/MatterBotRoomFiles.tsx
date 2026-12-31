import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBotRoomAttachments } from "@t3tools/contracts/matterBotRooms";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { useGT } from "gt-react";
import { FileTextIcon, ImageIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useAssetUrlState } from "../../../assets/assetUrls";
import { AttachmentImage } from "../../media/AttachmentImage";
import { composerFileNeedsReattach } from "../../../composerDraftStore";
import {
  retryAttachmentUpload,
  useAttachmentUploadStore,
} from "../../../lib/attachmentUploadQueue";
import { formatBytes } from "../../../lib/formatBytes";
import { AttachmentFilePreview } from "../../files/AttachmentFilePreview";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Button } from "../../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../ui/dialog";
import { removeRoomUpload, type RoomUpload } from "./matterRoomUploads";

type RoomFile = MatterBotRoomAttachments[number] | RoomUpload;

function RoomImage({
  file,
  environmentId,
  open,
}: {
  file: Extract<MatterBotRoomAttachments[number], { type: "image" }>;
  environmentId: EnvironmentId;
  open: () => void;
}) {
  const preview = useAssetUrlState(environmentId, {
    _tag: "attachment",
    attachmentId: file.id,
    fileName: file.name,
    mimeType: file.mimeType,
    disposition: "inline",
  });
  const [unavailable, setUnavailable] = useState<string | null>(null);
  if (preview._tag !== "Success" || preview.url === unavailable) {
    return <RoomFileChip attachment={file} open={open} />;
  }
  return (
    <button
      type="button"
      aria-label={file.name}
      onClick={open}
      className="block min-w-0 max-w-68 overflow-hidden rounded-lg bg-background/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <AttachmentImage
        src={preview.url}
        name={file.name}
        mimeType={file.mimeType}
        alt={file.name}
        loading="lazy"
        decoding="async"
        onError={() => setUnavailable(preview.url)}
        className="block max-h-48 w-auto max-w-full object-contain"
      />
    </button>
  );
}

function RoomFileChip({
  attachment,
  draftTarget,
  locked,
  open,
}: {
  attachment: RoomFile;
  draftTarget?: ScopedThreadRef | undefined;
  locked?: boolean | undefined;
  open: () => void;
}) {
  const gt = useGT();
  const draft = "file" in attachment ? attachment : null;
  const upload = useAttachmentUploadStore((state) =>
    draft ? state.uploadsByImageId[draft.id] : undefined,
  );
  const missing = draft?.type === "file" && composerFileNeedsReattach(draft);
  const failed = upload?.status === "failed";
  const status = missing
    ? gt`Attach again`
    : failed
      ? gt`Upload failed`
      : upload?.status === "uploading"
        ? gt`Uploading…`
        : formatBytes(attachment.sizeBytes);
  const Icon = attachment.type === "image" ? ImageIcon : FileTextIcon;
  return (
    <div className="flex max-w-full shrink-0 items-center gap-0.5 rounded-lg border border-border/70 bg-background/60 px-1 text-foreground">
      <SharedTooltipTrigger
        label={attachment.name}
        render={
          <button
            type="button"
            disabled={missing}
            onClick={open}
            className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1.5 text-start hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        {draft?.type === "image" && draft.previewUrl ? (
          <img alt="" className="size-8 rounded object-contain" src={draft.previewUrl} />
        ) : (
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span className="flex min-w-0 flex-col">
          <span className="max-w-44 truncate text-xs font-medium">{attachment.name}</span>
          <span
            className={
              failed || missing ? "text-2xs text-destructive" : "text-2xs text-muted-foreground"
            }
          >
            {status}
          </span>
        </span>
      </SharedTooltipTrigger>
      {draft && draftTarget ? (
        <>
          {failed && !missing ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={locked}
              aria-label={gt`Retry upload`}
              onClick={() =>
                retryAttachmentUpload({
                  environmentId: draftTarget.environmentId,
                  draftTarget,
                  image: draft,
                })
              }
            >
              <RefreshCwIcon />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={locked}
            aria-label={gt`Remove ${{ name: draft.name }}`}
            onClick={() => removeRoomUpload(draftTarget, draft)}
          >
            <XIcon />
          </Button>
        </>
      ) : null}
    </div>
  );
}

export function MatterBotRoomFiles({
  environmentId,
  files,
  draftTarget,
  locked,
}: {
  environmentId: EnvironmentId;
  files: readonly RoomFile[];
  draftTarget?: ScopedThreadRef;
  locked?: boolean;
}) {
  const [active, setActive] = useState<string | null>(null);
  const file = files.find((item) => item.id === active);
  const gt = useGT();
  const assetId =
    file &&
    ("file" in file
      ? file.type === "file" && file.uploadEnvironmentId === environmentId
        ? file.uploadedAttachmentId
        : undefined
      : file.id);
  const kind = file && filePreviewKind(file);
  return (
    <>
      <div
        className={
          draftTarget
            ? "flex w-full min-w-0 gap-1.5 overflow-x-auto pb-1"
            : "mt-1.5 flex min-w-0 flex-wrap gap-1.5"
        }
      >
        {files.map((item) =>
          item.type === "image" && !("file" in item) ? (
            <RoomImage
              key={item.id}
              file={item}
              environmentId={environmentId}
              open={() => setActive(item.id)}
            />
          ) : (
            <RoomFileChip
              key={item.id}
              attachment={item}
              draftTarget={draftTarget}
              locked={locked}
              open={() => setActive(item.id)}
            />
          ),
        )}
      </div>
      {file ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) setActive(null);
          }}
        >
          <DialogPopup
            className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{file.name}</DialogTitle>
            <AttachmentFilePreview
              key={file.id}
              name={file.name}
              sizeBytes={file.sizeBytes}
              mimeType={file.mimeType}
              origin={draftTarget ? gt`Draft` : gt`Room`}
              {...("file" in file ? { file: file.file } : {})}
              {...(assetId ? { asset: { environmentId, attachmentId: assetId } } : {})}
              sourceOnly={kind === "markdown" || kind === "html"}
              onClose={() => setActive(null)}
            />
          </DialogPopup>
        </Dialog>
      ) : null}
    </>
  );
}
