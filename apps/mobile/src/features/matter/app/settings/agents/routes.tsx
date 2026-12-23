import type { useGT } from "gt-react-native";

import { pageOptions } from "../../navigation/matterScreenOptions";
import type { MatterSettingsStack } from "../MatterSettingsTab";
import { ClaudeAccountScreen } from "./ClaudeAccountScreen";
import { DelegationScreen } from "./DelegationScreen";
import { IssueTrackerScreen } from "./IssueTrackerScreen";
import { ProjectScreen } from "./ProjectScreen";
import { ProjectsScreen } from "./ProjectsScreen";
import { ProviderAccountScreen } from "./ProviderAccountScreen";
import { ProvidersScreen } from "./ProvidersScreen";
import { SourceControlProviderScreen } from "./SourceControlProviderScreen";
import { SourceControlScreen } from "./SourceControlScreen";
import { ThreadsScreen } from "./ThreadsScreen";
import { WorktreesScreen } from "./WorktreesScreen";

export type AgentPagesParamList = {
  Providers: undefined;
  /** One provider account on one machine. */
  ProviderAccount: { readonly environmentId: string; readonly instanceId: string };
  /** A Claude account on a config folder; no `instanceId` adds one. */
  ClaudeAccount: { readonly environmentId: string; readonly instanceId?: string };
  Threads: undefined;
  /** Account switching and delegation, under Threads. */
  Delegation: undefined;
  Worktrees: undefined;
  SourceControl: undefined;
  SourceControlProvider: { readonly environmentId: string; readonly kind: string };
  IssueTracker: {
    readonly environmentId: string;
    readonly tracker: string;
    readonly accountId?: string;
  };
  Projects: undefined;
  Project: { readonly projectKey: string };
};

export function agentPages(Stack: MatterSettingsStack, gt: ReturnType<typeof useGT>) {
  return [
    <Stack.Screen
      key="Providers"
      name="Providers"
      component={ProvidersScreen}
      options={pageOptions(gt`Providers`)}
    />,
    <Stack.Screen
      key="ProviderAccount"
      name="ProviderAccount"
      component={ProviderAccountScreen}
      options={pageOptions("")}
    />,
    <Stack.Screen
      key="ClaudeAccount"
      name="ClaudeAccount"
      component={ClaudeAccountScreen}
      options={pageOptions("")}
    />,
    <Stack.Screen
      key="Threads"
      name="Threads"
      component={ThreadsScreen}
      options={pageOptions(gt`Chat Defaults`)}
    />,
    <Stack.Screen
      key="Delegation"
      name="Delegation"
      component={DelegationScreen}
      options={pageOptions(gt`Accounts & Delegation`)}
    />,
    <Stack.Screen
      key="Worktrees"
      name="Worktrees"
      component={WorktreesScreen}
      options={pageOptions(gt`Worktrees`)}
    />,
    <Stack.Screen
      key="SourceControl"
      name="SourceControl"
      component={SourceControlScreen}
      options={pageOptions(gt`Source Control`)}
    />,
    <Stack.Screen
      key="SourceControlProvider"
      name="SourceControlProvider"
      component={SourceControlProviderScreen}
      options={pageOptions("")}
    />,
    <Stack.Screen
      key="IssueTracker"
      name="IssueTracker"
      component={IssueTrackerScreen}
      options={pageOptions("")}
    />,
    <Stack.Screen
      key="Projects"
      name="Projects"
      component={ProjectsScreen}
      options={pageOptions(gt`Projects`)}
    />,
    <Stack.Screen
      key="Project"
      name="Project"
      component={ProjectScreen}
      options={pageOptions("")}
    />,
  ];
}
