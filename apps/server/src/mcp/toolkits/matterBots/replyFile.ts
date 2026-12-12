import {
  ChatAttachmentId,
  ChatFileAttachment,
  isMatterBotDirectChat,
  type MatterBot,
  matterBotMainThreadId,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PendingUploadOwners } from "../../../assets/PendingUploadOwners.ts";
import {
  attachmentFileExtension,
  createAttachmentId,
  resolveAttachmentPath,
} from "../../../attachmentStore.ts";
import { ServerConfig } from "../../../config.ts";
import { MatterBotArtifacts } from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import { artifactReplyFile } from "../../../matter/bots/artifacts/artifactReplyFile.ts";
import { attachBotReply } from "../../../matter/bots/artifacts/attachBotReply.ts";
import { MatterBotService } from "../../../matter/bots/MatterBotService.ts";
import * as Claims from "../../../orchestration-v2/AttachmentClaims.ts";
import { McpClientInput } from "../../McpClientInput.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { McpAttachmentInput } from "../attachment/input.ts";
import type { BotReplyFileInput } from "./tools.ts";

type Input = typeof BotReplyFileInput.Type;
const isFile = Schema.is(ChatFileAttachment);
const isSupported = Schema.is(McpAttachmentInput);
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const inactive = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: "Files can only be attached during an active reply in this bot's own conversation.",
  });

const currentRun = Effect.fn("MatterBots.replyRun")(function* (bot: MatterBot) {
  const { scope, threads, caller } = yield* loadCaller();
  const main = bot.mainThreadId;
  if (
    !caller?.activeRunId ||
    !caller.activeProviderThreadId ||
    !scope.thread ||
    scope.thread.subagent ||
    scope.thread.threadId !== caller.id ||
    scope.thread.providerInstanceId !== caller.providerInstanceId ||
    !bot.enabled ||
    bot.archivedAt ||
    main !== matterBotMainThreadId(bot.id) ||
    (bot.projectId !== null && bot.projectId !== caller.projectId) ||
    !isMatterBotDirectChat(caller, main)
  )
    return yield* inactive();
  if (caller.id !== main) {
    const parent = yield* threads.getThreadShell(main).pipe(Effect.mapError(unavailable));
    if (
      !caller.id.startsWith("matter-topic-") ||
      !parent ||
      parent.projectId !== caller.projectId ||
      !isMatterBotDirectChat(parent, main)
    )
      return yield* inactive();
  }
  const sessions = Option.getOrUndefined(yield* Effect.serviceOption(McpClientInput))?.sessions;
  if (!sessions) return yield* inactive();
  const session = yield* sessions.read(caller.id);
  if (
    !session?.botScoped ||
    session.providerSessionId !== scope.thread.providerSessionId ||
    session.providerInstanceId !== scope.thread.providerInstanceId
  )
    return yield* inactive();
  const { runs } = yield* threads
    .getProjectThreadRecords({ projectId: caller.projectId, threadId: caller.id }, ["runs"], {
      runIds: [caller.activeRunId],
    })
    .pipe(Effect.mapError(unavailable));
  const run = runs.find((r) => r.id === caller.activeRunId && r.threadId === caller.id);
  if (
    !run ||
    run.providerThreadId !== caller.activeProviderThreadId ||
    run.providerInstanceId !== scope.thread.providerInstanceId ||
    run.unattended ||
    run.activeAttemptId === null ||
    run.completedAt !== null ||
    (run.status !== "running" && run.status !== "waiting")
  )
    return yield* inactive();
  return run;
});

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
  const artifacts = yield* MatterBotArtifacts;
  const artifact = yield* artifacts
    .read(bot.id, artifactId, version)
    .pipe(Effect.mapError(() => invalid("That saved revision is unavailable in this bot.")));
  const file = artifactReplyFile(artifact, format ?? "source");
  if (!file)
    return yield* invalid(
      "Use source, docx for a document, or csv for a document with one supported table.",
    );
  const id = createAttachmentId(threadId, attachmentFileExtension(file.name));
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
  const run = yield* currentRun(bot);
  const service = yield* MatterBotService;
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { attachment, rollback } = yield* stageReply(bot, run.threadId, input);
      const current = yield* restore(
        Effect.gen(function* () {
          const live = yield* service.botForThread(run.threadId).pipe(Effect.mapError(unavailable));
          if (!live || live.id !== bot.id) return yield* inactive();
          const latest = yield* currentRun(live);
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
