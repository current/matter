import type { ParamListBase } from "@react-navigation/native";
import type { useGT } from "gt-react-native";

import type { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import type { PullRequestParams } from "../../../pull-requests/usePullRequestDiff";
import { pageOptions, searchFieldOptions } from "../navigation/matterScreenOptions";
import { PullRequestChecksScreen } from "./PullRequestChecksScreen";
import { PullRequestFilesScreen } from "./PullRequestFilesScreen";
import { PullRequestScreen } from "./PullRequestScreen";
import { PullRequestsScreen } from "./PullRequestsScreen";

/**
 * `PullRequest` takes the classic route's params, so a pull request link that pushes
 * `PullRequest` from shared code (markdown links, `useOpenPullRequest`) lands here too.
 */
export type PullRequestPagesParamList = {
  PullRequests: undefined;
  PullRequest: PullRequestParams;
  PullRequestFiles: PullRequestParams;
  PullRequestChecks: PullRequestParams;
};

type StackWithPullRequests<ParamList extends ParamListBase & PullRequestPagesParamList> =
  ReturnType<typeof createV5StackNavigator<ParamList>>;

/** The list and everything under it, for any stack whose param list includes them. */
export function pullRequestPages<ParamList extends ParamListBase & PullRequestPagesParamList>(
  Stack: StackWithPullRequests<ParamList>,
  gt: ReturnType<typeof useGT>,
  large: boolean,
) {
  return [
    <Stack.Screen
      key="PullRequests"
      name="PullRequests"
      component={PullRequestsScreen}
      // A list page keeps its large title, as Mail's mailboxes do; the detail stays inline.
      options={{
        ...pageOptions(gt`Pull Requests`),
        headerLargeTitle: large,
        headerSearchBarOptions: searchFieldOptions(gt`Search Pull Requests`, large),
      }}
    />,
    ...pullRequestDetailPages(Stack, gt),
  ];
}

/** A pull request and its own pages, for a stack that has the list as its root. */
export function pullRequestDetailPages<ParamList extends ParamListBase & PullRequestPagesParamList>(
  Stack: StackWithPullRequests<ParamList>,
  gt: ReturnType<typeof useGT>,
) {
  return [
    <Stack.Screen
      key="PullRequest"
      name="PullRequest"
      component={PullRequestScreen}
      options={pageOptions("")}
    />,
    <Stack.Screen
      key="PullRequestFiles"
      name="PullRequestFiles"
      component={PullRequestFilesScreen}
      options={pageOptions(gt`Files Changed`)}
    />,
    <Stack.Screen
      key="PullRequestChecks"
      name="PullRequestChecks"
      component={PullRequestChecksScreen}
      options={pageOptions(gt`Checks`)}
    />,
  ];
}
