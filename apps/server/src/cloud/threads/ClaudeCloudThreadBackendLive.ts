import { CLAUDE_CLOUD_ADDON_ID, CommandId, MessageId, type ThreadId } from "@t3tools/contracts";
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
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ClaudeCloudService from "../ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../ClaudeCloudSessionsApi.ts";
import { setClaudeCloudInstancesEnabled } from "./claudeCloudInstances.ts";
import * as ClaudeCloudThreadImport from "./ClaudeCloudThreadImport.ts";
import * as ClaudeCloudWorkspace from "./ClaudeCloudWorkspace.ts";
import {
  claudeCloudNativeThreadOf,
  ClaudeCloudThreadBinding,
  noteClaudeCloudBinding,
  registerClaudeCloudThreadBackend,
} from "./claudeCloudThreadBackend.ts";

const BindingJson = Schema.fromJsonString(ClaudeCloudThreadBinding);
const decodeBinding = Schema.decodeUnknownOption(BindingJson);
const encodeBinding = Schema.encodeSync(BindingJson);

const make = Effect.gen(function* () {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const sessions = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
  const workspace = yield* ClaudeCloudWorkspace.make;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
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

  const names = yield* fileSystem.readDirectory(directory).pipe(Effect.orElseSucceed(() => []));
  yield* Effect.forEach(
    names.filter((name) => name.endsWith(".json")),
    (name) =>
      readBinding(name.slice(0, -".json".length)).pipe(
        Effect.map((binding) => (binding === null ? undefined : noteClaudeCloudBinding(binding))),
      ),
    { concurrency: 16, discard: true },
  );

  const writeBinding = (binding: ClaudeCloudThreadBinding) =>
    Effect.sync(() => noteClaudeCloudBinding(binding)).pipe(Effect.andThen(saveBinding(binding)));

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

  const takePrompt = Effect.fnUntraced(
    function* (input: {
      readonly threadId: ThreadId;
      readonly uuid: string;
      readonly text: string;
    }) {
      const shell = yield* threads.getThreadShell(input.threadId);
      if (shell === null) return;
      // Both ids come from the session's own event, so a repeat finds the first one's receipt.
      const id = `claude-cloud-prompt:${input.uuid}`;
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
    setLaunchBranch: workspace.setLaunchBranch,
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
        rename: sessions.renameSession,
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
