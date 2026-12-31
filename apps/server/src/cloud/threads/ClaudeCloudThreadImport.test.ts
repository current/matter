import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ClaudeCloudRemoteSession } from "@t3tools/contracts/matterClaudeCloud";
import { claudeCloudInstanceId } from "@t3tools/contracts/matterClaudeCloudInstances";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderSessionRuntime from "../../persistence/ProviderSessionRuntime.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ClaudeCloudService from "../ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../ClaudeCloudSessionsApi.ts";
import * as ClaudeCloudThreadImport from "./ClaudeCloudThreadImport.ts";
import {
  type ClaudeCloudThreadBinding,
  noteClaudeCloudBinding,
} from "./claudeCloudThreadBackend.ts";

const ACCOUNT = ProviderInstanceId.make("claudeAgent");
const CLOUD = claudeCloudInstanceId(ACCOUNT);
const START = "2026-12-23T05:00:00.000Z";
const LATER = "2026-12-23T06:00:00.000Z";

/** A finished cloud chat whose thread now runs on `instanceId`, and what Matter does to it. */
const chat = Effect.fnUntraced(function* (input: {
  readonly name: string;
  readonly instanceId: ProviderInstanceId;
  readonly nativeId?: string;
  readonly owesUnarchive?: boolean;
}) {
  const threadId = ThreadId.make(`thread-${input.name}`);
  const sessionId = `session_${input.name}`;
  const nativeThreadId = `native-${input.name}`;
  const binding: ClaudeCloudThreadBinding = {
    version: 1,
    nativeThreadId,
    sessionId,
    instanceId: ACCOUNT,
    threadId,
    cursor: null,
    seen: [],
    permissionMode: "auto",
    model: null,
    effort: null,
    launchPrompt: null,
    skipToResult: false,
  };
  noteClaudeCloudBinding(binding);
  const thread = {
    id: threadId,
    title: "Fix bug X",
    providerInstanceId: input.instanceId,
    activeProviderThreadId: "active",
    archivedAt: null,
    settledAt: null,
    deletedAt: null,
    updatedAt: DateTime.makeUnsafe(START),
  };
  const dispatched: Array<string> = [];
  const taken: Array<string> = [];
  const dropped: Array<string> = [];
  // oxlint-disable t3code/no-mock-soup-in-tests -- what claude.ai shows and what the thread is told are under test; a real thread needs a cloud session
  const layers = Layer.mergeAll(
    Layer.mock(ClaudeCloudService.ClaudeCloudService)({}),
    Layer.mock(ClaudeCloudSessionsApi.ClaudeCloudSessionsApi)({
      setArchived: () => Effect.void,
      listEventsAfter: () =>
        Effect.succeed({
          events: [
            {
              type: "user",
              uuid: "typed-1",
              created_at: LATER,
              parent_tool_use_id: null,
              client_platform: "web",
              message: { role: "user", content: "Delete the old branch" },
            },
          ],
          lastId: "typed-1",
        }),
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: () => Effect.succeed(thread as never),
      getThreadRecords: () =>
        Effect.succeed({
          thread,
          runs: [{ id: "run-1", status: "completed" }],
          providerThreads: [
            {
              id: "active",
              providerInstanceId: input.instanceId,
              nativeThreadRef: { nativeId: input.nativeId ?? nativeThreadId },
            },
          ],
        } as never),
      dispatch: (command) =>
        Effect.sync(() => void dispatched.push(command.type)).pipe(Effect.as({} as never)),
      streamStoredEventsFrom: () => Stream.empty,
    }),
    Layer.mock(EventSink.EventSinkV2)({ latestSequence: () => Effect.succeed(0) }),
    IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layerSecureRandom)),
    Layer.mock(ProjectStore.ProjectStoreV2)({}),
    Layer.mock(RepositoryIdentityResolver.RepositoryIdentityResolver)({}),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({ namedProjectsRoot: "/projects" }),
    Layer.mock(ProviderSessionRuntime.ProviderSessionRuntimeRepository)({}),
    ServerSettings.layerTest(),
  );
  // oxlint-enable t3code/no-mock-soup-in-tests
  const imports = yield* ClaudeCloudThreadImport.make({
    writeBinding: () => Effect.void,
    takePrompt: ({ text }) => Effect.sync(() => void taken.push(text)),
    bindingOf: () => Effect.succeed(binding),
    syncWorkspace: () => Effect.void,
    dropLaunchBranch: () => Effect.void,
    archiveLater: () => Effect.void,
    unarchiveLater: () => Effect.void,
    owesUnarchive: () => input.owesUnarchive === true,
    dropOwed: (id) => Effect.sync(() => void dropped.push(id)),
    forgetThread: () => Effect.void,
  }).pipe(Effect.provide(layers));
  const seen = (session: Partial<ClaudeCloudRemoteSession>) =>
    imports
      .notice({
        id: sessionId,
        instanceId: ACCOUNT,
        title: "Fix bug X",
        state: "idle",
        updatedAt: LATER,
        ...session,
      } as ClaudeCloudRemoteSession)
      .pipe(Effect.andThen(TestClock.adjust("1 second")));
  return { imports, sessionId, seen, dispatched, taken, dropped };
});

/** What claude.ai can do to a session: rename it, write to it, archive it. */
const change = Effect.fnUntraced(function* (input: Parameters<typeof chat>[0]) {
  yield* TestClock.adjust("1 hour");
  const { seen, dispatched, taken } = yield* chat(input);
  yield* seen({ updatedAt: START });
  yield* seen({ title: "Renamed there" });
  yield* seen({ state: "archived", updatedAt: "2026-12-23T07:00:00.000Z" });
  return { dispatched, taken: taken.length > 0 };
});

it.effect("follows what happens to a session on claude.ai only while its chat runs there", () =>
  Effect.gen(function* () {
    expect(yield* change({ name: "cloud", instanceId: CLOUD })).toEqual({
      dispatched: ["thread.metadata.update", "thread.settle"],
      taken: true,
    });
    // Moved to the local agent, which must not run what is typed in the session it left.
    expect(yield* change({ name: "local", instanceId: ACCOUNT, nativeId: "local-1" })).toEqual({
      dispatched: [],
      taken: false,
    });
    // Another session on the same account, as after /clear.
    expect(yield* change({ name: "cleared", instanceId: CLOUD, nativeId: "native-2" })).toEqual({
      dispatched: [],
      taken: false,
    });
  }),
);

it.effect("keeps an unarchived chat open while claude.ai still has to be told", () =>
  Effect.gen(function* () {
    const { dispatched } = yield* change({ name: "owed", instanceId: CLOUD, owesUnarchive: true });
    expect(dispatched).toEqual(["thread.metadata.update"]);
  }),
);

it.effect("archiving a chat lets go of an unarchive claude.ai was still to be told about", () =>
  Effect.gen(function* () {
    const input = { name: "again", instanceId: CLOUD, owesUnarchive: true };
    const { imports, sessionId, dropped } = yield* chat(input);
    yield* imports.setArchived(sessionId, true);
    expect(dropped).toEqual([sessionId]);
  }),
);
