import {
  MessageId,
  ThreadId as ThreadIdSchema,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ChatAttachmentId, type ChatAttachment } from "@t3tools/contracts/chatAttachment";
import {
  type CanvasWork,
  DESIGN_CANVAS_DISABLED_MESSAGE,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  attachmentRelativePath,
  chatAttachmentStableKey,
  createDeterministicAttachmentId,
} from "../../../attachmentStore.ts";
import * as ServerConfig from "../../../config.ts";
import {
  buildDesignHandoff,
  designHandoffLinkedChats,
  resolveDesignHandoffTarget,
} from "../../../matter/design/canvasHandoff.ts";
import {
  hasCanvasRenderClient,
  requestCanvasRender,
} from "../../../matter/design/canvasRenderRequests.ts";
import { isDesignCanvasEnabled } from "../../../matter/design/designCanvasAccess.ts";
import * as MatterDesignService from "../../../matter/design/MatterDesignService.ts";
import * as ThreadLaunch from "../../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadMessageIntake from "../../../orchestration-v2/ThreadMessageIntake.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import type { StartedModes } from "../../McpToolAccess.ts";
import { threadManagementFailure } from "../../OrchestratorMcpService.ts";
import {
  assertTargetWithinLimits,
  loadCaller,
  newCommandId,
  unavailable,
} from "../../threadAccess.ts";
import { defaultWorktreeStrategy, worktreeCheckHint } from "../project/handlers.ts";

export interface DesignHandoffArgs {
  readonly workId: string;
  readonly pageId: string;
  readonly frameId: string;
  readonly layerId?: string | undefined;
  readonly target: "new_thread" | "linked_chat";
  readonly threadId?: ThreadId | undefined;
}

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const disabled = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: DESIGN_CANVAS_DISABLED_MESSAGE,
  });

/** The calling thread and the work, with the target checked against it. */
const loadHandoff = Effect.fn("MatterDesign.handoff.load")(function* (args: DesignHandoffArgs) {
  if (!isDesignCanvasEnabled()) return yield* disabled();
  const loaded = yield* loadCaller();
  const caller = loaded.caller;
  if (caller === undefined) return yield* invalid("design_handoff runs only inside a thread.");
  if (loaded.scope.client?.linked === true)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "A linked environment cannot hand designs off here.",
    });
  const design = yield* MatterDesignService.MatterDesignService;
  const work = yield* Effect.tryPromise({
    try: () => design.store.get(args.workId),
    catch: (error) => invalid(error instanceof Error ? error.message : "Design work not found."),
  });
  yield* Effect.try({
    try: () => resolveDesignHandoffTarget(work, args),
    catch: (error) => invalid(error instanceof Error ? error.message : "Design target not found."),
  });
  return { loaded, caller, design, work };
});

/**
 * Renders the target in an open editor window and stores it as the message's image. Without a
 * window (or when rendering fails) the message goes without it and says how to see the design.
 */
const persistScreenshot = Effect.fn("MatterDesign.handoff.screenshot")(function* (input: {
  readonly design: MatterDesignService.MatterDesignService["Service"];
  readonly work: CanvasWork;
  readonly args: DesignHandoffArgs;
  readonly threadId: ThreadId;
  readonly messageId: MessageId;
}) {
  if (!hasCanvasRenderClient()) return null;
  const { args } = input;
  const image = yield* Effect.tryPromise({
    try: (signal) =>
      requestCanvasRender(
        input.design.store.publish,
        {
          workId: args.workId,
          pageId: args.pageId,
          frameId: args.frameId,
          maxSide: 1600,
          ...(args.layerId === undefined ? {} : { layerId: args.layerId }),
          format: "jpeg",
        },
        signal,
      ),
    catch: () => null,
  }).pipe(Effect.orElseSucceed(() => null));
  if (image === null) return null;
  const bytes = Buffer.from(image.data, "base64");
  const rawId = createDeterministicAttachmentId(
    input.threadId,
    chatAttachmentStableKey(input.messageId, 0, bytes),
  );
  if (rawId === null) return null;
  const extension = image.mimeType === "image/png" ? "png" : "jpg";
  const attachment: ChatAttachment = {
    type: "image",
    id: ChatAttachmentId.make(rawId),
    name: `${input.work.title.replace(/[^\w .-]+/g, "").trim() || "design"}.${extension}`,
    mimeType: image.mimeType,
    sizeBytes: bytes.byteLength,
  };
  const relative = attachmentRelativePath(attachment);
  if (relative === null) return null;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const written = yield* fileSystem
    .writeFile(path.join(config.attachmentsDir, relative), bytes)
    .pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  return written ? attachment : null;
});

/** design_handoff with target new_thread: a top-level thread in a new worktree of the work's project. */
export const handoffToNewThread = Effect.fn("MatterDesign.handoff.newThread")(function* (
  args: DesignHandoffArgs,
  modes: StartedModes,
) {
  const { loaded, caller, design, work } = yield* loadHandoff(args);
  if (args.threadId !== undefined)
    return yield* invalid("threadId is only for target linked_chat; omit it for new_thread.");
  const projectId = work.projectId;
  if (projectId === null)
    return yield* invalid(
      `The work "${work.title}" is not linked to a project, so there is no codebase to build it in. Link it with design_update_canvas (linkToCurrentProject), or use target linked_chat.`,
    );
  const project = yield* ProjectService.ProjectService.pipe(
    Effect.flatMap((projects) => projects.getById(projectId)),
    Effect.mapError(unavailable),
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(invalid("The work's project was not found.")),
        onSome: Effect.succeed,
      }),
    ),
  );
  const settings = yield* ServerSettings.ServerSettingsService.pipe(
    Effect.flatMap((service) => service.getSettings),
    Effect.mapError(unavailable),
  );
  const projectSettings = resolveProjectSettings(settings, projectId, project).settings;
  // A checkout with no commit or a detached HEAD has no branch to start a worktree from.
  const base = yield* defaultWorktreeStrategy(project.workspaceRoot);
  const workspaceStrategy =
    base === undefined
      ? ({ type: "root" } as const)
      : { ...base, startFromOrigin: projectSettings.newWorktreesStartFromOrigin };
  if (workspaceStrategy.type === "worktree")
    yield* ThreadLaunch.ThreadLaunchService.pipe(
      Effect.flatMap((launches) => launches.checkWorktreeBase({ projectId, workspaceStrategy })),
      Effect.mapError((error) =>
        invalid(
          `${error.message} No thread was created. ${worktreeCheckHint(error, workspaceStrategy)}`,
        ),
      ),
    );

  const commandId = yield* newCommandId();
  const threadId = ThreadIdSchema.make(commandId);
  const messageId = MessageId.make(commandId);
  const screenshot = yield* persistScreenshot({ design, work, args, threadId, messageId });
  const prompt = buildDesignHandoff(work, args, {
    screenshotAttached: screenshot !== null,
    now: DateTime.toDateUtc(yield* DateTime.now),
  });
  const result = yield* ThreadMessageIntake.launchThread({
    commandId,
    threadId,
    projectId,
    title: prompt.title,
    titleRenamed: true,
    modelSelection: caller.modelSelection,
    runtimeMode: modes.runtimeMode,
    interactionMode: modes.interactionMode,
    ...(caller.toolOverrides === undefined ? {} : { toolOverrides: caller.toolOverrides }),
    workspaceStrategy,
    initialMessage: {
      messageId,
      senderThreadId: caller.id,
      text: prompt.text,
      attachments: screenshot === null ? [] : [screenshot],
    },
    createdBy: "agent",
    creationSource: "mcp",
    ...(modes.linkOrigin === undefined ? {} : { linkOrigin: modes.linkOrigin }),
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "ThreadManagementProviderInstanceDisabledError"
        ? invalid(error.message)
        : new OrchestratorMcpFailure({
            code: "orchestration_error",
            message: `Could not start the build thread: ${error.message}`,
          }),
    ),
  );
  const thread = result.projection.thread;
  return {
    threadId: thread.id,
    link: McpInvocationContext.threadLinkFor(loaded.scope, thread.id, thread.title),
    projectId,
    workspace: workspaceStrategy.type === "worktree" ? "new worktree" : "project checkout",
    screenshotAttached: screenshot !== null,
  };
});

/** design_handoff with target linked_chat: the message queued in a chat linked to the work. */
export const handoffToLinkedChat = Effect.fn("MatterDesign.handoff.linkedChat")(function* (
  args: DesignHandoffArgs,
) {
  const { loaded, caller, design, work } = yield* loadHandoff(args);
  const linked = designHandoffLinkedChats(work);
  if (linked.length === 0)
    return yield* invalid(
      `The work "${work.title}" has no linked chat. Use target new_thread to build it in a new thread.`,
    );
  const threadId = args.threadId ?? linked[0]!;
  if (!linked.includes(threadId))
    return yield* invalid(
      `Thread ${threadId} is not linked to the work "${work.title}". Its linked chats: ${linked.join(", ")}.`,
    );
  if (threadId === caller.id)
    return yield* invalid(
      "That linked chat is this one: build the design here, or use target new_thread.",
    );
  const target = yield* loaded.threads.getThreadShell(threadId).pipe(Effect.mapError(unavailable));
  if (target === null || target.deletedAt !== null)
    return yield* new OrchestratorMcpFailure({
      code: "thread_not_found",
      message: `The linked chat ${threadId} no longer exists.`,
    });
  yield* assertTargetWithinLimits(loaded.limits, target);

  const commandId = yield* newCommandId();
  const messageId = MessageId.make(commandId);
  const screenshot = yield* persistScreenshot({ design, work, args, threadId, messageId });
  const prompt = buildDesignHandoff(work, args, {
    screenshotAttached: screenshot !== null,
    now: DateTime.toDateUtc(yield* DateTime.now),
  });
  const attachments = screenshot === null ? [] : [screenshot];
  // The screenshot is stored already, so there is no pending upload to claim.
  const result = yield* ThreadMessageIntake.sendClaimedToThread(
    {
      projectId: target.projectId,
      commandId,
      threadId,
      messageId,
      senderThreadId: caller.id,
      text: prompt.text,
      attachments,
      // A busy chat finishes its turn first; the build follows it.
      mode: "queue",
      createdBy: "agent",
      creationSource: "mcp",
    },
    { attachments, claimedPaths: [] },
  ).pipe(Effect.mapError(threadManagementFailure));
  return {
    threadId,
    link: McpInvocationContext.threadLinkFor(loaded.scope, threadId, target.title),
    delivery: result.delivery,
    screenshotAttached: screenshot !== null,
  };
});
