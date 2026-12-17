import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  cloudChatThreadId,
  matterCloudChatActions,
} from "@t3tools/client-runtime/matter/cloud-chats";
import { claudeCloudSessionUrl, type ClaudeCloudRemoteSession } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArchiveIcon,
  CloudDownloadIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  LinkIcon,
  MailIcon,
  MailOpenIcon,
  ScrollTextIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  SquareIcon,
  Undo2Icon,
} from "lucide-react";

import type { MatterApiConfig } from "../../addons/matterApi";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { openMatterThreadRecap } from "../chat/MatterThreadRecap.matter";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  markCloudChatRead,
  markCloudChatUnread,
  setCloudChatPinned,
  useCloudChatMarks,
} from "./cloudChatMarks";
import {
  archiveCloudSession,
  bringBackCloudSession,
  stopCloudSession,
} from "./cloudSessionCommands";

/**
 * A cloud chat's topbar chips, drawn as a thread's Topbar Ribbon: Bring it back where a thread
 * keeps its Git chip, then More. Only what Claude's sessions API can do is offered.
 */
export function CloudSessionRibbon({
  config,
  sessionId,
  session,
  instanceId,
  projectId,
  onRename,
}: {
  config: MatterApiConfig;
  sessionId: string;
  session: ClaudeCloudRemoteSession | null;
  instanceId: string | null;
  projectId: string | null;
  onRename: () => void;
}) {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const marks = useCloudChatMarks();
  const { copyToClipboard } = useCopyToClipboard<undefined>({
    onCopy: () => toastManager.add({ type: "success", title: gt`Link copied` }),
  });
  const url = session?.url ?? claudeCloudSessionUrl(sessionId);
  const can = session === null ? null : matterCloudChatActions(session.state);
  const target = { sessionId, instanceId };
  const pinned = sessionId in marks.pinned;
  const unread = sessionId in marks.unread;
  const bringBack = () =>
    bringBackCloudSession({ ...target, projectId: session?.tracked?.projectId ?? projectId });
  return (
    <div
      role="toolbar"
      aria-label={gt`Thread actions`}
      data-matter-ribbon=""
      data-right-panel-open=""
      data-matter-cloud-ribbon=""
    >
      {can?.bringBack ? (
        <div data-matter-ribbon-slot="git">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  data-matter-ribbon-chip="bring-back"
                  data-claude-cloud-teleport=""
                  aria-label={gt`Bring it back`}
                  onClick={bringBack}
                />
              }
            >
              <CloudDownloadIcon aria-hidden data-matter-ribbon-icon />
              <span>{gt`Bring back`}</span>
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              <T>Bring it back: continue this session's branch in a local worktree</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      ) : null}
      <div data-matter-ribbon-slot="more">
        <Menu>
          <Tooltip>
            <TooltipTrigger
              render={
                <MenuTrigger
                  render={
                    <button
                      type="button"
                      data-matter-ribbon-chip="more"
                      aria-label={gt`More thread actions`}
                    />
                  }
                />
              }
            >
              <EllipsisIcon aria-hidden data-matter-ribbon-icon />
            </TooltipTrigger>
            <TooltipPopup side="bottom">
              <T>More thread actions</T>
            </TooltipPopup>
          </Tooltip>
          <MenuPopup align="end" data-matter-frosted="">
            {can?.archive ? (
              <MenuItem onClick={() => setCloudChatPinned(sessionId, !pinned)}>
                {pinned ? <PinOffIcon aria-hidden /> : <PinIcon aria-hidden />}
                <MenuItemLabel>{pinned ? gt`Unpin` : gt`Pin`}</MenuItemLabel>
              </MenuItem>
            ) : null}
            <MenuItem
              onClick={() =>
                unread
                  ? markCloudChatRead(sessionId, session?.updatedAt ?? new Date().toISOString())
                  : markCloudChatUnread(sessionId)
              }
            >
              {unread ? <MailIcon aria-hidden /> : <MailOpenIcon aria-hidden />}
              <MenuItemLabel>{unread ? gt`Mark as read` : gt`Mark unread`}</MenuItemLabel>
            </MenuItem>
            <MenuItem onClick={onRename}>
              <PencilIcon aria-hidden />
              <MenuItemLabel>{gt`Rename…`}</MenuItemLabel>
            </MenuItem>
            {environmentId !== null ? (
              <MenuItem
                onClick={() =>
                  openMatterThreadRecap(
                    scopeThreadRef(environmentId, cloudChatThreadId(sessionId)),
                    session?.title ?? null,
                  )
                }
              >
                <ScrollTextIcon aria-hidden />
                <MenuItemLabel>
                  <T>Recap thread…</T>
                </MenuItemLabel>
              </MenuItem>
            ) : null}
            {can?.stop ? (
              <>
                <MenuSeparator />
                <MenuItem
                  data-claude-cloud-header-stop=""
                  onClick={() =>
                    void stopCloudSession(config, target, {
                      stopFailed: gt`Couldn't stop the session`,
                    })
                  }
                >
                  <SquareIcon aria-hidden />
                  <MenuItemLabel>{gt({
                    context: "verb, stops the running agent",
                  })`Stop`}</MenuItemLabel>
                </MenuItem>
              </>
            ) : null}
            <MenuSeparator />
            <MenuItem render={<a href={url} target="_blank" rel="noreferrer noopener" />}>
              <ExternalLinkIcon aria-hidden />
              <MenuItemLabel>{gt`Open in claude.ai`}</MenuItemLabel>
            </MenuItem>
            <MenuItem onClick={() => copyToClipboard(url, undefined)}>
              <LinkIcon aria-hidden />
              <MenuItemLabel>{gt`Copy link`}</MenuItemLabel>
            </MenuItem>
            {can !== null ? (
              <>
                <MenuSeparator />
                <MenuItem
                  data-claude-cloud-archive={can.unarchive ? "restore" : "archive"}
                  onClick={() =>
                    void archiveCloudSession(config, target, !can.unarchive, {
                      archived: gt`Session archived`,
                      unarchived: gt`Session restored`,
                      archiveFailed: gt`Couldn't archive the session`,
                      unarchiveFailed: gt`Couldn't restore the session`,
                    })
                  }
                >
                  {can.unarchive ? <Undo2Icon aria-hidden /> : <ArchiveIcon aria-hidden />}
                  <MenuItemLabel>
                    {can.unarchive
                      ? gt({ context: "verb, brings back an archived cloud session" })`Unarchive`
                      : gt({ context: "verb, archives a cloud session" })`Archive`}
                  </MenuItemLabel>
                </MenuItem>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}
