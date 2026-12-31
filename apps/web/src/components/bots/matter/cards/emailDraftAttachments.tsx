import type {
  MatterBotCardAttachmentResponse,
  MatterBotCardAttachmentUpload,
  MatterBotEmailDraftAttachment,
} from "@t3tools/contracts/matterBotCards";
import { useGT } from "gt-react";
import { DownloadIcon, PaperclipIcon, XIcon } from "lucide-react";

import { matterApiFetch, type MatterApiConfig } from "../../../../addons/matterApi";
import { formatBytes } from "../../../../lib/formatBytes";
import { CardButton } from "./botCardParts";

const UPLOAD_ANSWER_MS = 60_000;
const DOWNLOAD_ANSWER_MS = 20_000;

const attachmentsPath = (botId: string, cardId: string) =>
  `/api/mattr/native-bots/${encodeURIComponent(botId)}/cards/${encodeURIComponent(cardId)}/attachments`;

/** A file still on its way to the bot's computer, or one that didn't get there. */
export interface PendingUpload {
  readonly key: string;
  readonly name: string;
  readonly size: number;
  readonly failed: boolean;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.slice(result.indexOf(",") + 1));
    });
    reader.addEventListener("error", () => reject(reader.error ?? new Error("read_failed")));
    reader.readAsDataURL(file);
  });
}

/** Puts a file under the card on the bot's computer; it joins the draft with the next edit. */
export async function uploadDraftAttachment(
  config: MatterApiConfig,
  botId: string,
  cardId: string,
  file: File,
): Promise<MatterBotEmailDraftAttachment | null> {
  try {
    const body: MatterBotCardAttachmentUpload = {
      name: file.name.slice(0, 255) || "file",
      contentType: file.type.slice(0, 255) || "application/octet-stream",
      contentBase64: await readBase64(file),
    };
    const response = await matterApiFetch(config, attachmentsPath(botId, cardId), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      answerWithinMs: UPLOAD_ANSWER_MS,
    });
    if (!response.ok) return null;
    const json = (await response.json()) as MatterBotCardAttachmentResponse;
    return json.attachment;
  } catch {
    return null;
  }
}

/** Saves a draft's file from the bot's computer, under its own name. */
export async function downloadDraftAttachment(
  config: MatterApiConfig,
  botId: string,
  cardId: string,
  file: MatterBotEmailDraftAttachment,
): Promise<boolean> {
  try {
    const response = await matterApiFetch(
      config,
      `${attachmentsPath(botId, cardId)}/${encodeURIComponent(file.id)}`,
      { answerWithinMs: DOWNLOAD_ANSWER_MS },
    );
    if (!response.ok) return false;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    return true;
  } catch {
    return false;
  }
}

/** A draft's files: saved from the card when reading it, removable while editing. */
export function DraftAttachmentList({
  files,
  uploads = [],
  opening = null,
  onOpen,
  onRemove,
  onDropUpload,
}: {
  readonly files: readonly MatterBotEmailDraftAttachment[];
  readonly uploads?: readonly PendingUpload[];
  readonly opening?: string | null;
  readonly onOpen?: (file: MatterBotEmailDraftAttachment) => void;
  readonly onRemove?: (id: string) => void;
  readonly onDropUpload?: (key: string) => void;
}) {
  const gt = useGT();
  if (files.length === 0 && uploads.length === 0) return null;
  return (
    <ul
      data-mbc-attachments=""
      aria-label={gt({ context: "files attached to an email" })`Attachments`}
    >
      {files.map((file) => {
        const body = (
          <>
            <span data-mbc-file-glyph="" aria-hidden>
              <PaperclipIcon />
            </span>
            <span data-mbc-file-text="">
              <span data-mbc-file-name="" dir="auto">
                {file.name}
              </span>
              <span data-mbc-file-detail="">{formatBytes(file.size)}</span>
            </span>
          </>
        );
        return (
          <li key={file.id} data-mbc-attachment="">
            {onOpen ? (
              <button
                type="button"
                data-mbc-file=""
                aria-busy={opening === file.id || undefined}
                aria-label={gt`Save ${{ name: file.name }}`}
                onClick={() => onOpen(file)}
              >
                {body}
                <DownloadIcon data-mbc-file-open="" aria-hidden />
              </button>
            ) : (
              <div data-mbc-file="">
                {body}
                {onRemove ? (
                  <CardButton
                    variant="quiet"
                    data-mbc-icon=""
                    aria-label={gt`Remove ${{ name: file.name }}`}
                    onClick={() => onRemove(file.id)}
                  >
                    <XIcon aria-hidden />
                  </CardButton>
                ) : null}
              </div>
            )}
          </li>
        );
      })}
      {uploads.map((upload) => (
        <li key={upload.key} data-mbc-attachment="">
          <div data-mbc-file="" data-mbc-upload={upload.failed ? "failed" : "busy"}>
            <span data-mbc-file-glyph="" aria-hidden>
              <PaperclipIcon />
            </span>
            <span data-mbc-file-text="" aria-busy={!upload.failed || undefined}>
              <span data-mbc-file-name="" dir="auto">
                {upload.name}
              </span>
              <span data-mbc-file-detail="" role={upload.failed ? "status" : undefined}>
                {upload.failed
                  ? gt`Couldn't upload`
                  : gt`Uploading ${{ size: formatBytes(upload.size) }}…`}
              </span>
            </span>
            {upload.failed && onDropUpload ? (
              <CardButton
                variant="quiet"
                data-mbc-icon=""
                aria-label={gt`Remove ${{ name: upload.name }}`}
                onClick={() => onDropUpload(upload.key)}
              >
                <XIcon aria-hidden />
              </CardButton>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
