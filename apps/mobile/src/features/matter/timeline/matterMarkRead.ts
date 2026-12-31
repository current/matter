import {
  MATTER_MARK_READ_MENU_ID,
  withMatterMarkRead,
} from "@t3tools/client-runtime/matter/thread-menu";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-react-native";

import type { MenuAction } from "@react-native-menu/menu";
import type { MessageResolver } from "../../../i18n/messages";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";

const MARK_AS_READ = msg("Mark as read");

/** Desktop's Mark as read in a row's menu: an unread row's reverse of Mark unread. */
export function withMatterMarkReadMenuAction(
  thread: Pick<EnvironmentThreadShell, "latestRun" | "lastVisitedAt">,
  actions: MenuAction[],
  resolve: MessageResolver,
): MenuAction[] {
  return [
    ...withMatterMarkRead(actions, hasUnseenCompletion(thread), {
      id: MATTER_MARK_READ_MENU_ID,
      title: resolve(MARK_AS_READ),
      image: "envelope.open",
    }),
  ];
}

/** Reads the thread as of now, as opening it would. */
export function markMatterThreadRead(
  visitThread: (input: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadId: ThreadId; readonly visitedAt: string };
  }) => unknown,
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): void {
  void visitThread({
    environmentId: thread.environmentId,
    input: { threadId: thread.id, visitedAt: new Date().toISOString() },
  });
}
