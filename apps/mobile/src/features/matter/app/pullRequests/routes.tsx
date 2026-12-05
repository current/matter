import type { ParamListBase } from "@react-navigation/native";
import type { useGT } from "gt-react-native";

import type { createV5StackNavigator } from "../../../../native/createV5StackNavigator";
import type { PullRequestParams } from "../../../pull-requests/usePullRequestDiff";
import { pageOptions } from "../navigation/matterScreenOptions";
import { PullRequestScreen } from "./PullRequestScreen";
import { PullRequestsScreen } from "./PullRequestsScreen";

/**
 * `PullRequest` takes the classic route's params, so a pull request link that pushes
 * `PullRequest` from shared code (markdown links, `useOpenPullRequest`) lands here too.
 */
export type PullRequestPagesParamList = {
  PullRequests: undefined;
  PullRequest: PullRequestParams;
};

type StackWithPullRequests<ParamList extends ParamListBase & PullRequestPagesParamList> =
  ReturnType<typeof createV5StackNavigator<ParamList>>;

/** The list and the detail, for any stack whose param list includes them. */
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
      options={{ ...pageOptions(gt`Pull Requests`), headerLargeTitle: large }}
    />,
    <Stack.Screen
      key="PullRequest"
      name="PullRequest"
      component={PullRequestScreen}
      options={pageOptions("")}
    />,
  ];
}
