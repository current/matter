import {
  ChatAttachmentId,
  ChatFileAttachment,
  type MatterBot,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { PendingUploadOwners } from "../../../assets/PendingUploadOwners.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  resolveAttachmentPath,
} from "../../../attachmentStore.ts";
import { ServerConfig } from "../../../config.ts";
import { MatterBotArtifacts } from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import { readArtifactPdf } from "../../../matter/bots/artifacts/artifactPdfFile.ts";
import { artifactReplyFile } from "../../../matter/bots/artifacts/artifactReplyFile.ts";
import { attachBotReply } from "../../../matter/bots/artifacts/attachBotReply.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { unavailable } from "../../threadAccess.ts";
import { McpAttachmentInput } from "../attachment/input.ts";
import { directChatRun, inactive } from "./activeRun.ts";
import type { BotReplyFileInput } from "./tools.ts";

type Input = typeof BotReplyFileInput.Type;
const isFile = Schema.is(ChatFileAttachment);
const isSupported = Schema.is(McpAttachmentInput);
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const stageReply = Effect.fn("MatterBots.stageReply")(function* (
  bot: MatterBot,
  threadId: ThreadId,
  input: Input,
) {
  const { upload, artifactId, version, format } = input;
  if (upload) {
    if (artifactId !== undefined || version !== undefined || format !== undefined)
      return yield* invalid("Choose one upload or one saved artifact revision.");
    const owners = yield* PendingUploadOwners;
    const scope = yield* Invocation.McpInvocationContext;
    const release = Claims.attachmentIsPendingUpload(upload)
      ? yield* owners.reserve(upload.id, Invocation.pendingUploadOwner(scope))
      : undefined;
    if (!release) return yield* invalid("Use a pending upload prepared in this conversation.");
    const claimed = yield* Claims.claimPendingAttachments({ threadId, attachments: [upload] }).pipe(
      Effect.onError(() => release),
      Effect.mapError(() => invalid("Check that the upload completed and its metadata matches.")),
    );
    const attachment = claimed.attachments[0];
    const rollback = Claims.releaseClaimedAttachments(claimed.claimedPaths).pipe(
      Effect.andThen(release),
    );
    if (!isSupported(attachment)) {
      yield* rollback;
      return yield* invalid("Use a file or image upload.");
    }
    return { attachment, rollback };
  }
  if (artifactId === undefined || version === undefined)
    return yield* invalid("Provide artifactId and version for one saved revision, or an upload.");
  return yield* stageArtifactCopy(bot, threadId, { artifactId, version, format });
});

const prepareArtifact = Effect.fn("MatterBots.prepareArtifact")(function* (
  botId: string,
  artifactId: string,
  version: number,
  format: Input["format"],
) {
  if (format === "pdf") {
    const pdf = yield* readArtifactPdf(botId, artifactId, version).pipe(
      Effect.mapError((error) =>
        invalid(
          error.reason === "limit"
            ? "The host is already exporting a PDF. Try again later."
            : "Use a saved document revision in this bot for PDF export.",
        ),
      ),
    );
    if (!pdf)
      return yield* invalid(
        "The host couldn’t export this PDF. Ask before using a different format.",
      );
    return pdf;
  }
  const artifacts = yield* MatterBotArtifacts;
  const artifact = yield* artifacts
    .read(botId, artifactId, version)
    .pipe(Effect.mapError(() => invalid("That saved revision is unavailable in this bot.")));
  const file = artifactReplyFile(artifact, format ?? "source");
  if (!file)
    return yield* invalid(
      "Use source, docx or pdf for a document, or xlsx or csv for a document with one supported table.",
    );
  return file;
});

export const stageArtifactCopy = Effect.fn("MatterBots.stageArtifactCopy")(function* (
  bot: MatterBot,
  destination: string,
  { artifactId, version, format }: { artifactId: string; version: number; format: Input["format"] },
) {
  // Rendering owns no attachment yet. A cancelled turn should stop Chrome before staging.
  const file = yield* prepareArtifact(bot.id, artifactId, version, format).pipe(
    Effect.interruptible,
  );
  const id = createAttachmentId(destination, attachmentFileExtension(file.name));
  if (!id) return yield* unavailable();
  const attachment: ChatFileAttachment = {
    type: "file",
    id: ChatAttachmentId.make(id),
    name: file.name,
    mimeType: file.mimeType,
    sizeBytes: file.bytes.byteLength,
  };
  if (!isFile(attachment)) return yield* unavailable();
  const { attachmentsDir } = yield* ServerConfig;
  const path = resolveAttachmentPath({ attachmentsDir, attachment });
  if (!path) return yield* unavailable();
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(attachmentsDir, { recursive: true }).pipe(Effect.mapError(unavailable));
  const rollback = Claims.releaseClaimedAttachments([path]);
  yield* fs.open(path, { flag: "wx", mode: 0o600 }).pipe(
    Effect.flatMap((handle) => handle.writeAll(file.bytes).pipe(Effect.onError(() => rollback))),
    Effect.scoped,
    Effect.mapError(unavailable),
  );
  return { attachment, rollback };
});

export const deliverReplyFile = Effect.fn("MatterBots.deliverReplyFile")(function* (
  bot: MatterBot,
  input: Input,
) {
  const run = yield* directChatRun(bot);
  const service = yield* MatterBotService;
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { attachment, rollback } = yield* stageReply(bot, run.threadId, input);
      const current = yield* restore(
        Effect.gen(function* () {
          const live = yield* service.botForThread(run.threadId).pipe(Effect.mapError(unavailable));
          if (!live || live.id !== bot.id) return yield* inactive();
          const latest = yield* directChatRun(live);
          if (latest.id !== run.id || latest.activeAttemptId !== run.activeAttemptId)
            return yield* inactive();
          return latest;
        }),
      ).pipe(Effect.onError(() => rollback));
      // Publishing can fail after a durable write. Only clean up a proven noncommit.
      const messageId = yield* attachBotReply({ run: current, attachment }).pipe(
        Effect.mapError(unavailable),
      );
      if (messageId === null) {
        yield* rollback;
        return yield* inactive();
      }
      if (input.upload) yield* (yield* PendingUploadOwners).forget(input.upload.id);
      return { messageId, attachment };
    }),
  );
});
