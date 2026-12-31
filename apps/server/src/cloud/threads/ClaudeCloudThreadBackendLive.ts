import { CommandId, MessageId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as AddonConfigService from "../../bots/AddonConfigService.ts";
import * as ServerConfig from "../../config.ts";
import * as ClaudeCloudRunner from "../ClaudeCloudRunner.ts";
import { interruptEvent } from "../claudeCloudControl.ts";
import { MAX_ATTACHED_TEXT_BYTES, MAX_UPLOAD_BYTES } from "./claudeCloudAttachments.ts";
import { readClaudeCloudCommitStyle } from "./claudeCloudCommits.ts";
import { makeClaudeCloudOutbox } from "./claudeCloudOutbox.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ClaudeCloudService from "../ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../ClaudeCloudSessionsApi.ts";
import { setClaudeCloudInstancesEnabled } from "./claudeCloudInstances.ts";
import * as ClaudeCloudThreadImport from "./ClaudeCloudThreadImport.ts";
import { runsInClaudeCloudSession } from "./claudeCloudThreadSession.ts";
import * as ClaudeCloudWorkspace from "./ClaudeCloudWorkspace.ts";
import {
  claudeCloudNativeThreadOf,
  type ClaudeCloudThreadBackend,
  ClaudeCloudThreadBinding,
  noteClaudeCloudBinding,
  registerClaudeCloudThreadBackend,
  typedPromptMessageId,
} from "./claudeCloudThreadBackend.ts";

const BindingJson = Schema.fromJsonString(ClaudeCloudThreadBinding);
const decodeBinding = Schema.decodeUnknownOption(BindingJson);
const encodeBinding = Schema.encodeSync(BindingJson);

const DeletedJson = Schema.fromJsonString(
  Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
);
const decodeDeleted = Schema.decodeUnknownOption(DeletedJson);
const encodeDeleted = Schema.encodeSync(DeletedJson);

const make = Effect.gen(function* () {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const sessions = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
  const workspace = yield* ClaudeCloudWorkspace.make;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const runner = yield* ClaudeCloudRunner.ClaudeCloudRunner;
  const { stateDir, attachmentsDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const directory = path.join(stateDir, "claude-cloud-threads");
  const fileFor = (nativeThreadId: string) =>
    path.join(directory, `${nativeThreadId.replace(/[^\w-]/g, "_")}.json`);

  const readBinding = (nativeThreadId: string) =>
    fileSystem.readFileString(fileFor(nativeThreadId)).pipe(
      Effect.map((raw) => Option.getOrNull(decodeBinding(raw))),
      Effect.orElseSucceed(() => null),
    );

  const allBindings = Effect.gen(function* () {
    const names = yield* fileSystem.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
    const read = yield* Effect.forEach(
      names.filter((name) => name.endsWith(".json")),
      (name) => readBinding(name.slice(0, -".json".length)),
      { concurrency: 16 },
    );
    return read.filter((binding) => binding !== null);
  });
  for (const binding of yield* allBindings) noteClaudeCloudBinding(binding);

  /** Sessions of deleted chats, which no list offers again. */
  const deletedFile = path.join(stateDir, "claude-cloud-deleted.json");
  const deleted = new Map(
    yield* fileSystem.readFileString(deletedFile).pipe(
      Effect.map((raw) => Option.getOrElse(decodeDeleted(raw), () => [])),
      Effect.orElseSucceed(() => []),
    ),
  );
  for (const [sessionId, threadId] of deleted) {
    noteClaudeCloudBinding({ sessionId, threadId, nativeThreadId: "" });
  }
  const deletedThreads = new Set(deleted.values());

  const forgetSession = Effect.fnUntraced(function* (binding: ClaudeCloudThreadBinding) {
    const { sessionId, instanceId, threadId } = binding;
    if (sessionId !== null && !deleted.has(sessionId)) {
      yield* stopLater({ sessionId, instanceId }, true);
      deleted.set(sessionId, threadId);
      yield* writeFileStringAtomically({
        filePath: deletedFile,
        contents: encodeDeleted([...deleted]),
      }).pipe(Effect.provide(services), Effect.ignore({ log: "Warn" }));
    }
    yield* fileSystem
      .remove(fileFor(binding.nativeThreadId), { force: true })
      .pipe(Effect.ignore({ log: "Warn" }));
  });

  const forgetThread = Effect.fnUntraced(function* (threadId: ThreadId) {
    deletedThreads.add(threadId);
    const bindings = yield* allBindings;
    yield* Effect.forEach(
      bindings.filter((binding) => binding.threadId === threadId),
      forgetSession,
      { discard: true },
    );
    yield* workspace.forget(threadId);
  });

  /** A launch or a reader can still be finishing when its chat is deleted. */
  const writeBinding = (binding: ClaudeCloudThreadBinding) =>
    Effect.suspend(() => {
      if (deletedThreads.has(binding.threadId)) return forgetSession(binding);
      noteClaudeCloudBinding(binding);
      return saveBinding(binding);
    });

  const saveBinding = (binding: ClaudeCloudThreadBinding) =>
    writeFileStringAtomically({
      filePath: fileFor(binding.nativeThreadId),
      contents: encodeBinding(binding),
    }).pipe(
      Effect.provide(services),
      Effect.catchCause((cause) =>
        Effect.logWarning("claude-cloud.thread-binding-not-saved", {
          threadId: binding.threadId,
          cause,
        }),
      ),
      Effect.asVoid,
    );

  const outbox = yield* makeClaudeCloudOutbox({
    file: path.join(stateDir, "claude-cloud-owed-stops.json"),
    send: ({ sessionId, instanceId, id, archive, unarchive }) => {
      const session = { sessionId, instanceId };
      if (unarchive === true) return sessions.setArchived({ ...session, archived: false });
      return sessions.getSession(session).pipe(
        Effect.flatMap(({ state }) =>
          state === "archived"
            ? Effect.void
            : sessions
                .postSessionEvents({
                  ...session,
                  events: [interruptEvent({ requestId: id, uuid: id })],
                })
                .pipe(
                  Effect.catchIf(
                    (error) => archive && error.refused === true,
                    () => Effect.void,
                  ),
                  Effect.andThen(
                    archive ? sessions.setArchived({ ...session, archived: true }) : Effect.void,
                  ),
                ),
        ),
      );
    },
  });
  const stopLater = Effect.fnUntraced(function* (
    session: { readonly sessionId: string; readonly instanceId: ProviderInstanceId },
    archive: boolean,
  ) {
    yield* outbox.add({ ...session, archive, id: yield* randomUuidV4 });
  });

  /** The bytes of a file attached in Matter, or null when it lies elsewhere or is too large. */
  const attachmentBytes = Effect.fnUntraced(function* (file: string, max: number) {
    const [folder, target] = yield* Effect.all([
      fileSystem.realPath(attachmentsDir),
      fileSystem.realPath(file),
    ]);
    if (!target.startsWith(`${folder}${path.sep}`)) return null;
    const { size } = yield* fileSystem.stat(target);
    return Number(size) > max ? null : yield* fileSystem.readFile(target);
  });

  const readAttachment = (file: string) =>
    attachmentBytes(file, MAX_ATTACHED_TEXT_BYTES).pipe(
      Effect.map((bytes) =>
        bytes === null || bytes.includes(0) ? null : new TextDecoder().decode(bytes),
      ),
      Effect.orElseSucceed(() => null),
    );

  const uploadAttachment: ClaudeCloudThreadBackend["uploadAttachment"] = (input) =>
    attachmentBytes(input.path, MAX_UPLOAD_BYTES).pipe(
      Effect.orElseSucceed(() => null),
      Effect.flatMap((bytes) =>
        bytes === null
          ? Effect.succeed(null)
          : sessions.uploadFile({ instanceId: input.instanceId, name: input.name, bytes }).pipe(
              Effect.catchIf(
                (error) => error.code !== "api_unavailable",
                (cause) =>
                  Effect.logWarning("claude-cloud.file-not-uploaded", { cause }).pipe(
                    Effect.as(null),
                  ),
              ),
            ),
      ),
    );

  const commitStyle: ClaudeCloudThreadBackend["commitStyle"] = Effect.fnUntraced(function* ({
    cwd,
    instanceId,
  }) {
    const accounts = yield* cloud.listClaudeAccounts().pipe(Effect.orElseSucceed(() => []));
    const home = accounts.find((account) => account.instanceId === instanceId)?.resolvedHomePath;
    return yield* readClaudeCloudCommitStyle({
      settingsFiles: [
        ...(home === undefined ? [] : [path.join(home, "settings.json")]),
        path.join(cwd, ".claude", "settings.json"),
        path.join(cwd, ".claude", "settings.local.json"),
      ],
      git: (args) =>
        runner.exec({ command: "git", args, cwd, env: process.env, timeoutMs: 10_000 }),
    }).pipe(Effect.provide(services));
  });

  /** The adapter names a reply after its event. */
  const keptReply = (threadId: ThreadId, uuid: string) =>
    threads.getThreadRecords(threadId, ["messages"]).pipe(
      Effect.map(({ messages }) => messages.some(({ id }) => id.endsWith(`:native-item:${uuid}`))),
      Effect.orElseSucceed(() => false),
    );

  const takePrompt = Effect.fnUntraced(
    function* (input: {
      readonly threadId: ThreadId;
      readonly nativeThreadId: string;
      readonly uuid: string;
      readonly text: string;
    }) {
      const shell = yield* threads.getThreadShell(input.threadId);
      if (shell === null || !(yield* runsInClaudeCloudSession(threads, input))) return;
      // Both ids come from the session's own event, so a repeat finds the first one's receipt.
      const id = typedPromptMessageId(input.uuid);
      yield* threads.sendToThread({
        projectId: shell.projectId,
        commandId: CommandId.make(id),
        threadId: input.threadId,
        messageId: MessageId.make(id),
        text: input.text,
        attachments: [],
        mode: "auto",
        createdBy: "user",
        creationSource: "server",
      });
    },
    (effect, { threadId }) =>
      Effect.catchCause(effect, (cause) =>
        Effect.logWarning("claude-cloud.prompt-not-taken", { threadId, cause }),
      ),
  );

  const imports = yield* ClaudeCloudThreadImport.make({
    writeBinding,
    takePrompt,
    syncWorkspace: workspace.sync,
    dropLaunchBranch: workspace.dropLaunchBranch,
    archiveLater: ({ sessionId, instanceId }) =>
      sessionId === null ? Effect.void : stopLater({ sessionId, instanceId }, true),
    unarchiveLater: ({ sessionId, instanceId }) =>
      sessionId === null
        ? Effect.void
        : randomUuidV4.pipe(
            Effect.flatMap((id) =>
              outbox.add({ sessionId, instanceId, id, archive: false, unarchive: true }),
            ),
          ),
    owesUnarchive: outbox.owesUnarchive,
    dropOwed: outbox.drop,
    forgetThread,
    bindingOf: (sessionId) => {
      const nativeThreadId = claudeCloudNativeThreadOf(sessionId);
      return nativeThreadId === undefined ? Effect.succeed(null) : readBinding(nativeThreadId);
    },
  });

  const addons = yield* AddonConfigService.AddonConfigService;
  const scope = yield* Effect.scope;
  const enabled = yield* addons.isEnabled(CLAUDE_CLOUD_ADDON_ID);
  yield* setClaudeCloudInstancesEnabled(enabled);
  yield* addons.changes.pipe(
    Stream.filter((change) => change.id === CLAUDE_CLOUD_ADDON_ID),
    Stream.runForEach((change) =>
      setClaudeCloudInstancesEnabled(change.enabled).pipe(
        Effect.andThen(
          change.enabled
            ? imports.carryRuns.pipe(Effect.forkIn(scope), Effect.asVoid)
            : Effect.void,
        ),
      ),
    ),
    Effect.forkScoped,
  );

  yield* Effect.acquireRelease(
    Effect.sync(() =>
      registerClaudeCloudThreadBackend({
        prepareWorkspace: workspace.prepare,
        syncWorkspace: workspace.sync,
        shareWorkspace: workspace.share,
        launch: workspace.launch,
        listEventsAfter: (input) =>
          sessions.listEventsAfter(input).pipe(Effect.map((page) => page.events)),
        sendPrompt: (input) => cloud.sendFollowUp(input).pipe(Effect.asVoid),
        openSession: imports.open,
        noticeSession: imports.notice,
        postEvents: sessions.postSessionEvents,
        isArchived: (input) =>
          sessions.getSession(input).pipe(Effect.map(({ state }) => state === "archived")),
        unarchive: (sessionId) => imports.setArchived(sessionId, false),
        takePrompt,
        keptReply,
        readAttachment,
        uploadAttachment,
        commitStyle,
        stopLater: (session) => stopLater(session, false),
        settleStop: outbox.settle,
        noteCheckout: workspace.dropLaunchBranch,
        rename: imports.rename,
        ownBranch: (input) => sessions.getSession(input).pipe(Effect.map(({ branch }) => branch)),
        delegationRefusal: (instanceId) =>
          cloud.prepareAgentLaunch({ instanceId }).pipe(
            Effect.as(null),
            Effect.catch((error) =>
              Effect.succeed(`${error.message} claude_cloud_launch takes userApproved and reason.`),
            ),
          ),
        answersPrompts: cloud.currentSettings.pipe(
          Effect.map(({ settings }) => settings.promptAnswering !== "ask"),
          Effect.orElseSucceed(() => false),
        ),
        readBinding,
        writeBinding,
      }),
    ),
    () => Effect.sync(() => registerClaudeCloudThreadBackend(null)),
  );
  if (enabled) yield* imports.carryRuns.pipe(Effect.forkScoped);
});

export const layer = Layer.effectDiscard(make);
