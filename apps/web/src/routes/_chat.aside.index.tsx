import {
  type AsideActivity,
  groupAsideSessions,
  isAsideUnread,
} from "@t3tools/client-runtime/matter/aside";
import { ASIDE_ADDON_ID } from "@t3tools/contracts/matterAside";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, part, plural } from "gt-react";

import { useIsAddonEnabled } from "../addons/useAddonRegistry";
import { AsideDisabled } from "../components/aside/AsideDisabled";
import { ASIDE_ACTIVITY_LABELS } from "../components/aside/asideChat.logic";
import { useAsideSeen } from "../components/aside/asideSeen";
import { refreshAsideList, useAsideReportedChildren } from "../components/aside/asideStore";
import {
  type MatterSessionListItem,
  MatterSessionListPage,
} from "../components/matter/MatterSessionListPage";
import { useAsideCrewSessions } from "../components/sidebar/matter/MatterAsideCrew";

const STATE: Readonly<Record<AsideActivity, MatterSessionListItem["state"]>> = {
  needs_input: "needs",
  running: "running",
  failed: "failed",
  idle: "done",
};

function AsideChatsPage() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const state = useAsideCrewSessions(true);
  const seen = useAsideSeen();
  const children = useAsideReportedChildren();
  const items =
    state?.sessions == null
      ? null
      : groupAsideSessions(state.sessions, children).map(({ session, activity, liveChildren }) => ({
          key: session.id,
          title: session.title || gt`Untitled Aside chat`,
          state: STATE[activity],
          stateLabel: m(ASIDE_ACTIVITY_LABELS[activity]),
          meta:
            liveChildren.length > 0
              ? gt`${plural({ count: liveChildren.length }, { one: part`${{ count: liveChildren.length }} subagent at work`, other: part`${{ count: liveChildren.length }} subagents at work` })}`
              : null,
          updatedAt: session.updatedAt,
          unread: isAsideUnread({ ...session, activity }, seen[session.id] ?? null),
          open: () => void navigate({ to: "/aside/$sessionId", params: { sessionId: session.id } }),
        }));
  return (
    <MatterSessionListPage
      label={gt`Aside`}
      newLabel={gt`New chat`}
      onNew={() => void navigate({ to: "/aside/new" })}
      items={items}
      error={state?.error ?? null}
      onRetry={() => void refreshAsideList()}
      searchLabel={gt`Search Aside chats`}
      emptyTitle={gt`No Aside chats`}
      emptyDescription={<T>Chats you start here or in Aside show up here.</T>}
    />
  );
}

function AsideChatsRoute() {
  if (!useIsAddonEnabled(ASIDE_ADDON_ID)) return <AsideDisabled />;
  return <AsideChatsPage />;
}

export const Route = createFileRoute("/_chat/aside/")({
  component: AsideChatsRoute,
});
