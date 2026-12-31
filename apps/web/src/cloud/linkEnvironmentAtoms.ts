import { createCloudLinkCommands } from "@t3tools/client-runtime/cloud-link";
import * as Effect from "effect/Effect";
import { getMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { resolveCloudPublicConfig } from "./publicConfig";
import { ensureRelayClientAvailable } from "./relayClientInstall";

export const cloudLinkCommands = createCloudLinkCommands(
  connectionAtomRuntime,
  "web",
  Effect.map(
    Effect.promise(() => getMessages()),
    (m) => ({
      relayUrl: resolveCloudPublicConfig().relayUrl,
      m,
      prepareTunnel: ensureRelayClientAvailable,
    }),
  ),
);

<<<<<<< refs/up/ours
export const linkEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:link-environment",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: {
    readonly target: CloudLinkTarget;
    readonly clerkToken: string;
    readonly mode?: CloudLinkMode;
  }) => linkEnvironmentToCloud(input),
});

export const unlinkEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:unlink-environment",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: {
    readonly target: CloudLinkTarget;
    readonly clerkToken: string | null;
    readonly linkedRelayUrl?: string | null;
  }) => unlinkEnvironmentFromCloud(input),
});

export const updateEnvironmentPreferences = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:update-environment-preferences",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: {
    readonly target: CloudLinkTarget;
    readonly publishAgentActivity: boolean;
    readonly holdWebhooksWhileOffline?: boolean;
  }) => updateCloudPreferences(input),
});

export const checkReachability = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:check-reachability",
  execute: (input: { readonly target: CloudLinkTarget }) => checkCloudReachability(input),
});

export const readLinkState = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:read-link-state",
  execute: (input: { readonly target: CloudLinkTarget }) => readCloudLinkState(input),
});
||||||| refs/up/base
export const linkEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:link-environment",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: {
    readonly target: CloudLinkTarget;
    readonly clerkToken: string;
    readonly mode?: CloudLinkMode;
  }) => linkEnvironmentToCloud(input),
});

export const unlinkEnvironment = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:unlink-environment",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: { readonly target: CloudLinkTarget; readonly clerkToken: string | null }) =>
    unlinkEnvironmentFromCloud(input),
});

export const updateEnvironmentPreferences = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:update-environment-preferences",
  scheduler: cloudLinkScheduler,
  concurrency: cloudLinkConcurrency,
  execute: (input: {
    readonly target: CloudLinkTarget;
    readonly publishAgentActivity: boolean;
    readonly holdWebhooksWhileOffline?: boolean;
  }) => updateCloudPreferences(input),
});

export const checkReachability = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:check-reachability",
  execute: (input: { readonly target: CloudLinkTarget }) => checkCloudReachability(input),
});

export const readLinkState = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:cloud:read-link-state",
  execute: (input: { readonly target: CloudLinkTarget }) => readCloudLinkState(input),
});
=======
export const {
  link: linkEnvironment,
  unlink: unlinkEnvironment,
  updatePreferences: updateEnvironmentPreferences,
  checkReachability,
  readLinkState,
} = cloudLinkCommands;
>>>>>>> refs/up/theirs
