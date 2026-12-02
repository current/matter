import { useNavigation } from "@react-navigation/native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import type { AppBarAction, AppBarMenu } from "../../../components/ui/AppBar.types";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import type { ThreadGitMenuProps } from "../../threads/ThreadGitControls";
import {
  matterThreadDetail,
  readMatterNextAttention,
  useMatterAttentionWaiting,
} from "../attention/useNextAttention";
import { withMatterThreadMenuItems } from "./matterThreadHeaderMenu";

/**
 * Matter's additions to the thread header: a Next button while another chat needs you (never
 * for the open one), and Recap thread… beside the ribbon's items in the git menu.
 */
export function useMatterThreadHeader(
  gitMenu: AppBarMenu | null,
  git: Pick<ThreadGitMenuProps, "environmentId" | "threadId" | "hasThread">,
  draft: boolean,
): {
  readonly actions: ReadonlyArray<AppBarAction>;
  readonly gitMenu: AppBarMenu | null;
  readonly moreMenu: AppBarMenu | null;
} {
  const gt = useGT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const target =
    !draft && git.hasThread !== false && git.threadId !== "" && git.environmentId !== ""
      ? {
          environmentId: EnvironmentId.make(String(git.environmentId)),
          threadId: ThreadId.make(String(git.threadId)),
        }
      : null;
  const waiting = useMatterAttentionWaiting(target);
  if (target === null) return { actions: [], gitMenu, moreMenu: null };
  const actions: AppBarAction[] =
    waiting > 0
      ? [
          {
            accessibilityLabel: gt("Next thread that needs you, {count} waiting", {
              count: waiting,
            }),
            icon: "bell.badge",
            onPress: () => {
              const { next } = readMatterNextAttention(target);
              if (next !== null) selectDetail(matterThreadDetail(next));
            },
          },
        ]
      : [];
  return {
    actions,
    ...withMatterThreadMenuItems(
      gitMenu,
      [
        {
          id: "matter-recap",
          title: gt("Recap thread…"),
          icon: "text.alignleft",
          onPress: () => navigation.navigate("MatterThreadRecap", target),
        },
      ],
      gt("More", { $context: "thread header menu of more actions" }),
    ),
  };
}
