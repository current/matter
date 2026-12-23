import {
  type ClaudeSettings,
  type OrchestrationV2ProviderCapabilities,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
} from "@t3tools/provider-core/server/driver";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import type * as Path from "effect/Path";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import {
  CLAUDE_CLOUD_DRIVER,
  claudeCloudAccountInstanceId,
} from "../../cloud/threads/claudeCloudInstances.ts";
import { makeClaudeCloudQueryRunner } from "../../cloud/threads/claudeCloudQueryRunner.ts";
import { claudeCloudThreadBackend } from "../../cloud/threads/claudeCloudThreadBackend.ts";
import { makeDriverRemap, remapIdAllocator } from "../../cloud/threads/driverRemap.ts";
import {
  CLAUDE_PROVIDER,
  ClaudeAgentSdkQueryRunner,
  ClaudeProviderCapabilities,
} from "../../orchestration-v2/Adapters/ClaudeAdapterSupport.ts";
import { ClaudeDriver, type ClaudeDriverEnv } from "./ClaudeDriver.ts";

/** What a session in Anthropic's sandbox can't do that a local Claude can. */
export const ClaudeCloudProviderCapabilities = {
  ...ClaudeProviderCapabilities,
  threads: {
    ...ClaudeProviderCapabilities.threads,
    canRollbackThread: false,
    canForkThread: false,
    canForkFromTurn: false,
    canForkWhileSourceRunning: false,
  },
  // The event log holds whole messages; partial ones never leave the sandbox.
  streaming: {
    ...ClaudeProviderCapabilities.streaming,
    streamsAssistantText: false,
    streamsReasoning: false,
  },
  tools: {
    ...ClaudeProviderCapabilities.tools,
    supportsMcpTools: false,
    supportsDynamicToolCallbacks: false,
    supportsBackgroundWait: false,
  },
  checkpointing: {
    ...ClaudeProviderCapabilities.checkpointing,
    appCanCheckpointFilesystem: false,
    providerCanRollbackConversation: false,
    providerRollbackReturnsSnapshot: false,
  },
} satisfies OrchestrationV2ProviderCapabilities;

const remapSnapshot =
  (continuationKey: string) =>
  (snapshot: ServerProvider): ServerProvider => {
    const { setup: _setup, ...rest } = snapshot;
    return {
      ...rest,
      driver: CLAUDE_CLOUD_DRIVER,
      continuation: { groupKey: continuationKey },
    };
  };

/**
 * Claude Cloud as a provider: the Claude adapter over a session's event log instead of a local CLI.
 * Its instances mirror the signed-in Claude accounts while the add-on is on.
 */
export const ClaudeCloudDriver: ProviderDriver<ClaudeSettings, ClaudeDriverEnv, Path.Path> = {
  driverKind: CLAUDE_CLOUD_DRIVER,
  metadata: {
    displayName: "Claude Cloud",
    supportsMultipleInstances: true,
    hasDefaultInstance: false,
  },
  configSchema: ClaudeDriver.configSchema,
  defaultConfig: ClaudeDriver.defaultConfig,
  create: Effect.fn("ClaudeCloudDriver.create")(function* (input) {
    const accountInstanceId: ProviderInstanceId = claudeCloudAccountInstanceId(input.instanceId);
    const runner = yield* makeClaudeCloudQueryRunner({
      accountInstanceId,
      backend: claudeCloudThreadBackend,
    });
    const idAllocator = yield* IdAllocator.IdAllocatorV2;
    const instance = yield* ClaudeDriver.create(input).pipe(
      Effect.provideService(ClaudeAgentSdkQueryRunner, runner),
      Effect.provideService(
        IdAllocator.IdAllocatorV2,
        remapIdAllocator(idAllocator, CLAUDE_PROVIDER, CLAUDE_CLOUD_DRIVER),
      ),
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: CLAUDE_CLOUD_DRIVER,
      instanceId: input.instanceId,
    });
    const mapSnapshot = remapSnapshot(continuationIdentity.continuationKey);
    const { auth: _auth, consumeResetCredit: _consume, snapshotForCwd, ...base } = instance;
    return {
      ...base,
      driverKind: CLAUDE_CLOUD_DRIVER,
      continuationIdentity,
      snapshot: {
        ...instance.snapshot,
        getSnapshot: instance.snapshot.getSnapshot.pipe(Effect.map(mapSnapshot)),
        refresh: instance.snapshot.refresh.pipe(Effect.map(mapSnapshot)),
        streamChanges: instance.snapshot.streamChanges.pipe(Stream.map(mapSnapshot)),
      },
      ...(snapshotForCwd === undefined
        ? {}
        : {
            snapshotForCwd: (cwd: string) =>
              snapshotForCwd(cwd).pipe(
                Effect.map((snapshot) => ({ ...snapshot, ...mapSnapshot(snapshot) })),
              ),
          }),
      orchestrationAdapter: makeDriverRemap({
        inner: CLAUDE_PROVIDER,
        outer: CLAUDE_CLOUD_DRIVER,
        capabilities: ClaudeCloudProviderCapabilities,
      }).adapter(instance.orchestrationAdapter),
    };
  }),
};
