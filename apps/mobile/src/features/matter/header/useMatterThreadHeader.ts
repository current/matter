import { useNavigation } from "@react-navigation/native";
import { useEnvironmentScope } from "../../../state/session";
import { botChatReadOnly } from "../app/bots/botTopics";
import { AuthOrchestrationReadScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";

import type { AppBarMenu, AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import type { ThreadGitMenuProps } from "../../threads/ThreadGitControls";
import {
  matterThreadDetail,
  jumpToMatterAttention,
  useMatterAttentionRow,
} from "../attention/useNextAttention";
import { withMatterThreadMenuItems } from "./matterThreadHeaderMenu";

/**
 * Matter's additions to the thread header's menu: Next that needs you while another chat waits
 * (never for the open one) and Recap thread…, after upstream's activity rows (side chats,
 * background work), in their own section ahead of the git rows. They
 * live in the menu so the header never grows a button that squeezes the title.
 */
export function useMatterThreadHeader(
  gitMenu: AppBarMenu | null,
  git: Pick<
    ThreadGitMenuProps,
    "environmentId" | "threadId" | "hasThread" | "gitStatus" | "tracksRepositories"
  >,
  draft: boolean,
  activityMenu?: AppBarMenu | null,
): { readonly gitMenu: AppBarMenu | null; readonly moreMenu: AppBarMenu | null } {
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
  const attention = useMatterAttentionRow(target);
  const read = useEnvironmentScope(target?.environmentId ?? null, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(target?.environmentId ?? null, AuthOrchestrationOperateScope);
  const activity = activityMenu?.items ?? [];
  if (target === null && activity.length === 0) return { gitMenu, moreMenu: null };
  const items: AppBarMenuItem[] = [...activity];
  if (target !== null && attention !== null) {
    items.push({
      id: "matter-next-attention",
      title:
        attention === "unread"
          ? gt`Next unread chat`
          : gt`Next that needs you (${{ count: attention.needsYou }})`,
      icon: "bell.badge",
      onPress: () => {
        const { next } = jumpToMatterAttention(target);
        if (next !== null) selectDetail(matterThreadDetail(next));
      },
    });
  }
  if (target && read && operate && !botChatReadOnly(target.threadId, null)) {
    items.push({
      id: "chat-artifacts",
      title: gt`Artifacts`,
      icon: "doc.on.doc",
      onPress: () => navigation.navigate("BotArtifacts", target),
    });
  }
  if (target !== null) {
    items.push({
      id: "matter-recap",
      title: gt`Recap thread…`,
      icon: "text.alignleft",
      onPress: () => navigation.navigate("MatterThreadRecap", target),
    });
  }
  return withMatterThreadMenuItems(
    gitMenu,
    items,
    {
      thread: gt({ context: "thread header menu of thread and git actions" })`Thread`,
      more: gt({ context: "thread header menu of more actions" })`More`,
    },
    git.gitStatus?.isRepo === false && git.tracksRepositories !== true,
  );
}
