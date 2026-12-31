import { ChatAttachmentId, ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import {
  attachmentFileExtension,
  createAttachmentId,
  resolveAttachmentPath,
} from "../../../attachmentStore.ts";
import { ServerConfig } from "../../../config.ts";
import { releaseClaimedAttachments } from "../../../orchestration-v2/AttachmentClaims.ts";

const isFile = Schema.is(ChatFileAttachment);
const unavailable = () => "Could not copy the saved file." as const;

export const stageArtifactFile = Effect.fn("MatterBots.stageArtifactFile")(function* (
  destination: string,
  file: { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array },
) {
  const id = createAttachmentId(destination, attachmentFileExtension(file.name));
  if (!id) return yield* Effect.fail(unavailable());
  const attachment: ChatFileAttachment = {
    type: "file",
    id: ChatAttachmentId.make(id),
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.bytes.byteLength,
  };
  if (!isFile(attachment)) return yield* Effect.fail(unavailable());
  const { attachmentsDir } = yield* ServerConfig;
  const path = resolveAttachmentPath({ attachmentsDir, attachment });
  if (!path) return yield* Effect.fail(unavailable());
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(attachmentsDir, { recursive: true }).pipe(Effect.mapError(unavailable));
  const rollback = releaseClaimedAttachments([path]);
  yield* fs.open(path, { flag: "wx", mode: 0o600 }).pipe(
    Effect.flatMap((handle) => handle.writeAll(file.bytes).pipe(Effect.onError(() => rollback))),
    Effect.scoped,
    Effect.mapError(unavailable),
  );
  return { attachment, path, rollback };
});
