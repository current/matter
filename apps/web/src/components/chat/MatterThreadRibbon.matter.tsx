import { shortcutLabelForCommand } from "../../keybindings";
import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { T, useGT, Var } from "gt-react";
import {
  BotIcon,
  CircleDotIcon,
  CloudUploadIcon,
  EllipsisIcon,
  FileDiffIcon,
  HistoryIcon,
  PanelRightIcon,
  ScrollTextIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type Ref,
  type ReactNode,
} from "react";

import { useIsAddonEnabled } from "../../addons/useAddonRegistry";
import { useT3ProjectFileState } from "../../hooks/useT3ProjectFileScripts";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useClientSettings } from "../../hooks/useSettings";
import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
import {
  onWorkspaceControlsChange,
  workspaceControlsNear,
} from "../../lib/matterWorkspaceControls";
import { observeResize } from "../../lib/observeResize";
import { useRightPanelStore } from "../../rightPanelStore";
import { useProject, useQuietThreadShell, useServerConfigs } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import GitActionsControl from "../GitActionsControl";
import ProjectScriptsControl from "../ProjectScriptsControl";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { useThreadDisplayedPullRequest } from "../ThreadStatusIndicators";
import {
  Menu,
  MenuItem,
  MenuItemDetail,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useIsClaudeCloudThread } from "../../lib/claudeCloudThread.matter";
import { OpenInPicker } from "./OpenInPicker";
import type { ThreadDetailsPanelProps } from "./ThreadDetailsPanel";
import { ThreadDetailsIssueRows } from "./ThreadDetailsIssueRows";
import { MatterCommitMoreItems } from "./MatterCommitMoreItems.matter";
import type { MatterCommitMenuHandle } from "./matterCommitMenu.matter";
import { selectMatterCloudWorkspace } from "./matterCloudWorkspace.matter";
import { openMatterThreadRecap } from "./matterThreadRecapStore";
import { ThreadDetailsItemsMenuItems } from "./ThreadDetailsItemsMenu";
import { MatterDesignRibbonItem } from "../matterDesign/matterDesignEntry";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";
import { type ThreadWorkspace, useThreadWorkspaceRevision } from "../../hooks/useWorkspaceRevision";
import { resolveThreadDetailsVisibility } from "./threadDetailsItems";
import {
  MatterLineagePopoverContent,
  type MatterBackgroundWork,
  useMatterLineageModel,
  useMatterThreadAutomationCounts,
} from "./MatterWhisperPill.matter";
import {
  closeMatterLineagePopover,
  type MatterRibbonDensity,
  matterRibbonOverflows,
  openMatterLineagePopover,
  resolveMatterRibbonDensity,
  useMatterLineagePopover,
  writeMatterThreadRibbon,
} from "./matterThreadRibbon.logic";
import { useThreadDiscoveredPorts } from "../../portDiscoveryState";

export type MatterThreadRibbonProps = Pick<
  ThreadDetailsPanelProps,
  | "environmentId"
  | "threadId"
  | "projectId"
  | "worktreePath"
  | "isServerThread"
  | "draftId"
  | "composerDraftTarget"
  | "activeProjectName"
  | "activeProjectScripts"
  | "preferredScriptId"
  | "keybindings"
  | "availableEditors"
  | "showOpenInPicker"
  | "openInShortcutEnabled"
  | "gitCwd"
  | "workspaceMutationId"
  | "isGitRepo"
  | "onRunProjectScript"
  | "onAddProjectScript"
  | "onUpdateProjectScript"
  | "onDeleteProjectScript"
> & {
  /** Toggles the Diff / Review panel; absent where there is no diff to show. */
  readonly onToggleChanges?: (() => void) | undefined;
  readonly backgroundWork: MatterBackgroundWork;
  /** The inline right panel covers the header's right side, so the window controls sit over it. */
  readonly rightPanelOpen: boolean;
};

/** Marks <html> while the git chip's menu is open, so CSS can widen that one menu. */
function flagOpenGitMenu(slot: HTMLDivElement | null) {
  if (!slot) return;
  const root = slot.ownerDocument.documentElement;
  const sync = () =>
    root.toggleAttribute(
      "data-matter-ribbon-git-menu",
      slot.querySelector("[data-popup-open]") !== null,
    );
  const observer = new MutationObserver(sync);
  observer.observe(slot, { subtree: true, attributeFilter: ["data-popup-open"] });
  return () => {
    observer.disconnect();
    root.removeAttribute("data-matter-ribbon-git-menu");
  };
}

interface PrChipSnapshot {
  readonly fingerprint: string;
  readonly number: number | undefined;
  readonly issueCount: number;
  readonly statusColorClass: string | undefined;
  readonly statusTooltip: string | undefined;
  readonly StatusIcon:
    | NonNullable<ReturnType<typeof useThreadDisplayedPullRequest>["status"]>["Icon"]
    | undefined;
}

type RibbonChipItem =
  | { readonly key: "diff"; readonly gitCwd: string }
  | { readonly key: "pr"; readonly pr: PrChipSnapshot }
  | { readonly key: "git"; readonly gitCwd: string };

function RibbonChips(props: {
  readonly chips: ReadonlyArray<RibbonChipItem>;
  readonly activePr: PrChipSnapshot | null;
  readonly prPopup: ReactNode;
  readonly activeProjectName: string | undefined;
  readonly workspaceMutationId: MatterThreadRibbonProps["workspaceMutationId"];
  readonly activeThreadRef: {
    readonly environmentId: MatterThreadRibbonProps["environmentId"];
    readonly threadId: MatterThreadRibbonProps["threadId"];
  };
  readonly draftId: MatterThreadRibbonProps["draftId"];
  /** The Commit button is in More: only a running action or its result still shows here. */
  readonly commitFolded: boolean;
  readonly commitMenuRef: Ref<MatterCommitMenuHandle>;
  readonly onToggleChanges: MatterThreadRibbonProps["onToggleChanges"];
}) {
  const gt = useGT();
  const [savedPr, setSavedPr] = useState<PrChipSnapshot | null>(props.activePr);
  if (props.activePr !== null && savedPr?.fingerprint !== props.activePr.fingerprint) {
    setSavedPr(props.activePr);
  }
  const presence = useMatterPresence(props.chips, (chip) => chip.key);

  return (
    <>
      {presence.entries.map((entry) => {
        const phase = entry.phase;
        const leaving = phase === "exit";
        const item = entry.item;
        const pr = item.key === "pr" ? (leaving ? (savedPr ?? item.pr) : item.pr) : null;
        const PrStatusIcon = pr?.StatusIcon;
        return (
          <div
            key={entry.key}
            ref={(element) =>
              attachPresenceMotion(
                element,
                phase === "enter" ? "open" : leaving ? "close" : null,
                phase === "enter" ? "mtr-chip-open" : "mtr-chip-close",
                phase === "enter" || leaving
                  ? () => (leaving ? presence.exited(entry.key) : presence.entered(entry.key))
                  : undefined,
                phase === "enter" ? { activeSpan: 240 / 350 } : undefined,
              )
            }
            data-matter-ribbon-item={entry.key}
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            aria-hidden={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget || phase === "steady") return;
              if (phase === "exit") presence.exited(entry.key);
              else presence.entered(entry.key);
            }}
          >
            <div
              data-matter-ribbon-kind={entry.key}
              data-matter-ribbon-slot={leaving ? undefined : entry.key}
              ref={item.key === "git" && !leaving ? flagOpenGitMenu : undefined}
            >
              {item.key === "diff" ? (
                <GitActionsControl
                  showActions={false}
                  showChanges
                  gitCwd={item.gitCwd}
                  name={props.activeProjectName ?? ""}
                  workspaceMutationId={props.workspaceMutationId}
                  activeThreadRef={props.activeThreadRef}
                  {...(props.draftId ? { draftId: props.draftId } : {})}
                  {...(props.onToggleChanges ? { onOpenChanges: props.onToggleChanges } : {})}
                />
              ) : item.key === "pr" && pr !== null ? (
                leaving ? (
                  <button type="button" data-matter-ribbon-chip="pr">
                    {pr.number !== undefined ? (
                      <>
                        <PullRequestGlyph.pullRequest aria-hidden data-matter-ribbon-icon />
                        <span data-matter-ribbon-num>#{pr.number}</span>
                        {PrStatusIcon ? (
                          <PrStatusIcon
                            aria-hidden
                            data-matter-ribbon-status
                            className={pr.statusColorClass}
                          />
                        ) : null}
                      </>
                    ) : (
                      <>
                        <CircleDotIcon aria-hidden data-matter-ribbon-icon />
                        <span data-matter-ribbon-num>{pr.issueCount}</span>
                      </>
                    )}
                  </button>
                ) : (
                  <Popover>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <PopoverTrigger
                            render={
                              <button
                                type="button"
                                data-matter-ribbon-chip="pr"
                                aria-label={
                                  pr.number !== undefined
                                    ? gt`Pull request #${{ number: pr.number }}`
                                    : gt`Linked issues`
                                }
                              />
                            }
                          />
                        }
                      >
                        {pr.number !== undefined ? (
                          <>
                            <PullRequestGlyph.pullRequest aria-hidden data-matter-ribbon-icon />
                            <span data-matter-ribbon-num>#{pr.number}</span>
                            {PrStatusIcon ? (
                              <PrStatusIcon
                                aria-hidden
                                data-matter-ribbon-status
                                className={pr.statusColorClass}
                              />
                            ) : null}
                          </>
                        ) : (
                          <>
                            <CircleDotIcon aria-hidden data-matter-ribbon-icon />
                            <span data-matter-ribbon-num>{pr.issueCount}</span>
                          </>
                        )}
                      </TooltipTrigger>
                      <TooltipPopup side="bottom">
                        {pr.statusTooltip ?? gt`Pull requests and issues`}
                      </TooltipPopup>
                    </Tooltip>
                    {props.prPopup}
                  </Popover>
                )
              ) : item.key === "git" ? (
                <GitActionsControl
                  showActions
                  showChanges={false}
                  compact={props.commitFolded}
                  commitMenuRef={props.commitMenuRef}
                  gitCwd={item.gitCwd}
                  name={props.activeProjectName ?? ""}
                  workspaceMutationId={props.workspaceMutationId}
                  activeThreadRef={props.activeThreadRef}
                  {...(props.draftId ? { draftId: props.draftId } : {})}
                  {...(props.onToggleChanges ? { onOpenChanges: props.onToggleChanges } : {})}
                />
              ) : null}
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * The Topbar Ribbon: the thread's primary diff, pull request, git and More chips in the 38pt shell
 * topbar, in place of the docked Thread Details card. Open in, project actions, previous agents /
 * lineage and the full card stay one click away in the More menu, and PR / diff fold into More as
 * the header narrows.
 */
/** Reads the workspace revision itself, so a finished tool renders the ribbon and not the chat. */
export function MatterThreadRibbonHost(
  props: Omit<MatterThreadRibbonProps, "workspaceMutationId"> & {
    readonly workspace: ThreadWorkspace;
  },
) {
  const { workspace, ...rest } = props;
  return (
    <MatterThreadRibbon {...rest} workspaceMutationId={useThreadWorkspaceRevision(workspace)} />
  );
}

export function MatterThreadRibbon(props: MatterThreadRibbonProps) {
  const gt = useGT();
  const visible = useClientSettings(resolveThreadDetailsVisibility);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const moreSlotRef = useRef<HTMLDivElement | null>(null);
  const commitMenuRef = useRef<MatterCommitMenuHandle | null>(null);
  const [density, setDensity] = useState<MatterRibbonDensity>("full");
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(null);
  const threadRef = { environmentId: props.environmentId, threadId: props.threadId };
  const t3File = useT3ProjectFileState(
    props.environmentId,
    props.activeProjectScripts && visible.scripts ? props.gitCwd : null,
  );
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const serverConfig = useServerConfigs().get(props.environmentId);
  const thread = useQuietThreadShell(threadRef);
  const displayedPr = useThreadDisplayedPullRequest(props.environmentId, thread ?? null);
  const lineage = useMatterLineageModel({
    environmentId: props.environmentId,
    threadId: props.threadId,
    backgroundWork: props.backgroundWork,
  });
  const servers = useThreadDiscoveredPorts(threadRef);
  const automations = useMatterThreadAutomationCounts(props.environmentId, props.threadId);
  const tracksFolders = (project?.trackedFolders?.length ?? 0) > 0;
  const taskFolderQuery = useEnvironmentQuery(
    props.isServerThread && props.worktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: props.environmentId,
          input: { worktreePath: props.worktreePath },
        })
      : null,
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  // Same rules as the details card: a task folder's plain directory and No project threads get no git.
  const folderIsRepo = props.isGitRepo && taskFolder?.projectIsWorktree !== false;
  const offersGit =
    props.gitCwd !== null &&
    serverConfig !== undefined &&
    project !== null &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot);
  const showGit =
    offersGit &&
    props.activeProjectName !== undefined &&
    (folderIsRepo || (!tracksFolders && taskFolder === null));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the header and titlebar controls through ResizeObserver to size the ribbon from available content width and keep it clear of the controls
  useLayoutEffect(() => {
    const root = rootRef.current;
    const header = root?.closest<HTMLElement>("[data-chat-header]");
    if (!root || !header) return;
    const measure = () => {
      const style = getComputedStyle(header);
      const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
      const paddingRight = Number.parseFloat(style.paddingRight) || 0;
      // The window's panel toggles are fixed over the header's right end; keep the chips clear of them.
      const controlsRect = props.rightPanelOpen ? undefined : workspaceControlsNear(header);
      const headerRect = header.getBoundingClientRect();
      const contentRight = headerRect.right - paddingRight;
      const controlsInset = controlsRect ? Math.max(0, contentRight - controlsRect.left + 8) : 0;
      root.style.setProperty("--matter-ribbon-controls-inset", `${controlsInset}px`);
      // Width and padding animate together. Rounding only the width (clientWidth) can
      // briefly drop a chip at a density breakpoint, then bring it straight back.
      const availableWidth = Math.round(
        headerRect.width - paddingLeft - paddingRight - controlsInset,
      );
      setDensity(resolveMatterRibbonDensity(availableWidth));
    };
    measure();
    const stopHeader = observeResize(header, measure);
    const stopControls = onWorkspaceControlsChange(measure);
    return () => {
      stopHeader();
      stopControls();
    };
  }, [props.rightPanelOpen]);

  const issues = thread?.issues ?? [];
  const showPr = visible.branch && (displayedPr.number !== undefined || issues.length > 0);
  const showDiff = visible.changes && showGit && folderIsRepo;
  const showOpenIn = visible.openIn && props.showOpenInPicker;
  const showScripts = visible.scripts && props.activeProjectScripts !== undefined;
  const showGitActions = visible.gitActions && showGit;
  const showAgents =
    !props.draftId &&
    (visible.lineage || visible.sideChats) &&
    (lineage.previousCount > 0 || lineage.sideChatCount > 0 || lineage.rows.length > 0);
  const lineagePopover = useMatterLineagePopover();
  const ribbonLineageOpen =
    showAgents &&
    lineagePopover.threadKey === lineage.threadKey &&
    lineagePopover.anchor === "ribbon";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the external lineage popover store if the thread's lineage disappears while open
  useLayoutEffect(() => {
    if (
      !showAgents &&
      lineagePopover.threadKey === lineage.threadKey &&
      lineagePopover.anchor === "ribbon"
    ) {
      closeMatterLineagePopover();
    }
  }, [showAgents, lineagePopover.threadKey, lineagePopover.anchor, lineage.threadKey]);
  const claudeCloudEnabled = useIsAddonEnabled(CLAUDE_CLOUD_ADDON_ID);
  const inCloud = useIsClaudeCloudThread(threadRef);
  const newThread = useNewThreadHandler();
  const openCloudDraft = async () => {
    const draft = await newThread(scopeProjectRef(props.environmentId, props.projectId));
    if (draft !== null) selectMatterCloudWorkspace(draft.draftId);
  };
  const showNewCloudChat =
    claudeCloudEnabled &&
    !inCloud &&
    props.isServerThread &&
    !props.draftId &&
    project !== null &&
    project.isScratch !== true &&
    (serverConfig === undefined || !isScratchProject(project, serverConfig.scratchWorkspaceRoot));
  const overflowPr = showPr && matterRibbonOverflows(density, "pr");
  const overflowDiff = showDiff && matterRibbonOverflows(density, "diff");
  const overflowCommit = showGitActions && folderIsRepo && matterRibbonOverflows(density, "git");
  const hasMoreTopSection =
    overflowCommit ||
    (overflowDiff && props.onToggleChanges !== undefined) ||
    overflowPr ||
    showOpenIn ||
    (showScripts && props.activeProjectScripts !== undefined) ||
    showNewCloudChat;
  const activeThreadRef = threadRef;
  const openAllDetails = () =>
    useRightPanelStore.getState().setThreadPanelOpen(threadRef, "popover", true);
  const openContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof Element) || target.closest("input, textarea, a[href]")) return;
    event.preventDefault();
    setContextMenu({ x: event.clientX, y: event.clientY });
  };

  const prPopup = (
    <PopoverPopup
      data-matter-frosted=""
      data-matter-ribbon-popup="pr"
      side="bottom"
      align="end"
      sideOffset={6}
      padding="none"
    >
      <div data-matter-ribbon-panel>
        <ThreadDetailsThreadPrRows
          threadRef={threadRef}
          project={project}
          composerTarget={props.composerDraftTarget}
        />
        {issues.length > 0 ? <ThreadDetailsIssueRows links={issues} threadRef={threadRef} /> : null}
      </div>
    </PopoverPopup>
  );
  const activePr: PrChipSnapshot | null =
    showPr && !overflowPr
      ? {
          fingerprint: [
            displayedPr.number ?? "",
            issues.length,
            displayedPr.status?.colorClass ?? "",
            displayedPr.status?.tooltip ?? "",
          ].join("\0"),
          number: displayedPr.number,
          issueCount: issues.length,
          statusColorClass: displayedPr.status?.colorClass,
          statusTooltip: displayedPr.status?.tooltip,
          StatusIcon: displayedPr.status?.Icon,
        }
      : null;
  const chips: RibbonChipItem[] = [];
  if (showDiff && !overflowDiff && props.gitCwd) {
    chips.push({ key: "diff", gitCwd: props.gitCwd });
  }
  if (activePr !== null) {
    chips.push({ key: "pr", pr: activePr });
  }
  if (showGitActions && props.gitCwd) {
    chips.push({ key: "git", gitCwd: props.gitCwd });
  }

  return (
    <div
      ref={rootRef}
      role="toolbar"
      aria-label={gt`Thread actions`}
      data-matter-ribbon=""
      data-density={density}
      data-right-panel-open={props.rightPanelOpen || undefined}
      onContextMenu={openContextMenu}
    >
      <RibbonChips
        key={`${props.environmentId}:${props.threadId}`}
        chips={chips}
        activePr={activePr}
        prPopup={prPopup}
        activeProjectName={props.activeProjectName}
        workspaceMutationId={props.workspaceMutationId}
        activeThreadRef={activeThreadRef}
        draftId={props.draftId}
        commitFolded={overflowCommit}
        commitMenuRef={commitMenuRef}
        onToggleChanges={props.onToggleChanges}
      />

      <div data-matter-ribbon-kind="more" data-matter-ribbon-slot="more" ref={moreSlotRef}>
        <Menu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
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
          <MenuPopup align="end" data-matter-frosted="" keepMounted={showScripts}>
            {overflowDiff && props.onToggleChanges ? (
              <MenuItem onClick={props.onToggleChanges}>
                <FileDiffIcon aria-hidden />
                <MenuItemLabel>
                  <T>View changes</T>
                </MenuItemLabel>
              </MenuItem>
            ) : null}
            {overflowCommit && props.gitCwd ? (
              <MatterCommitMoreItems
                environmentId={props.environmentId}
                gitCwd={props.gitCwd}
                control={commitMenuRef}
              />
            ) : null}
            {overflowPr ? (
              <MenuItem onClick={openAllDetails}>
                <PullRequestGlyph.pullRequest aria-hidden />
                <MenuItemLabel>
                  {displayedPr.number !== undefined ? (
                    <T>
                      Pull request #<Var>{displayedPr.number}</Var>
                    </T>
                  ) : (
                    <T>Linked issues</T>
                  )}
                </MenuItemLabel>
              </MenuItem>
            ) : null}
            {showOpenIn ? (
              <OpenInPicker
                openFavoriteEditorShortcutLabel={shortcutLabelForCommand(
                  props.keybindings,
                  "editor.openFavorite",
                )}
                environmentId={props.environmentId}
                availableEditors={props.availableEditors}
                openInCwd={props.gitCwd}
                enableShortcut={false}
                presentation="menu"
              />
            ) : null}
            {showScripts && props.activeProjectScripts ? (
              <ProjectScriptsControl
                presentation="menu"
                onRequestMenuClose={() => setMoreMenuOpen(false)}
                environmentId={props.environmentId}
                scripts={props.activeProjectScripts}
                fileScripts={t3File.scripts}
                onActionsMenuOpen={t3File.refresh}
                preferredScriptId={props.preferredScriptId}
                onRunScript={props.onRunProjectScript}
                onAddScript={props.onAddProjectScript}
                onUpdateScript={props.onUpdateProjectScript}
                onDeleteScript={props.onDeleteProjectScript}
              />
            ) : null}
            {showNewCloudChat ? (
              <MenuItem onClick={() => void openCloudDraft()}>
                <CloudUploadIcon aria-hidden />
                <MenuItemLabel>
                  <T>New cloud chat</T>
                </MenuItemLabel>
              </MenuItem>
            ) : null}
            <MatterDesignRibbonItem environmentId={props.environmentId} threadId={props.threadId} />
            {hasMoreTopSection ? <MenuSeparator /> : null}
            {showAgents ? (
              <MenuItem
                onClick={() =>
                  openMatterLineagePopover(
                    lineage.threadKey,
                    "ribbon",
                    lineage.previousCount > 0 ? "previous" : "main",
                  )
                }
              >
                {lineage.previousCount > 0 ? (
                  <>
                    <HistoryIcon aria-hidden />
                    <MenuItemLabel>
                      <T>Previous agents</T>
                    </MenuItemLabel>
                    <MenuItemDetail>{lineage.previousCount}</MenuItemDetail>
                  </>
                ) : (
                  <>
                    <BotIcon aria-hidden />
                    <MenuItemLabel>
                      <T>Lineage</T>
                    </MenuItemLabel>
                  </>
                )}
              </MenuItem>
            ) : null}
            {props.isServerThread && !props.draftId ? (
              <MenuItem onClick={() => openMatterThreadRecap(threadRef)}>
                <ScrollTextIcon aria-hidden />
                <MenuItemLabel>
                  <T>Recap thread…</T>
                </MenuItemLabel>
              </MenuItem>
            ) : null}
            <MenuItem onClick={openAllDetails}>
              <PanelRightIcon aria-hidden />
              <MenuItemLabel>
                <T>All thread details</T>
              </MenuItemLabel>
            </MenuItem>
            <MenuSub>
              <MenuSubTrigger>
                <SlidersHorizontalIcon aria-hidden />
                <MenuItemLabel>
                  <T>Choose what to show</T>
                </MenuItemLabel>
              </MenuSubTrigger>
              <MenuSubPopup>
                <ThreadDetailsItemsMenuItems />
              </MenuSubPopup>
            </MenuSub>
            <MenuSeparator />
            <MenuItem onClick={() => writeMatterThreadRibbon(false)}>
              <MenuItemLabel>
                <T>Use the classic details card</T>
              </MenuItemLabel>
            </MenuItem>
          </MenuPopup>
        </Menu>
        <Popover
          open={ribbonLineageOpen}
          onOpenChange={(next) => {
            if (!next) closeMatterLineagePopover();
          }}
        >
          <PopoverPopup
            anchor={moreSlotRef}
            data-matter-frosted=""
            data-matter-lineage-popup="ribbon"
            side="bottom"
            align="end"
            sideOffset={6}
            padding="none"
          >
            {ribbonLineageOpen ? (
              <MatterLineagePopoverContent
                environmentId={props.environmentId}
                threadId={props.threadId}
                backgroundWork={props.backgroundWork}
                view={lineagePopover.view}
                model={lineage}
                serverCount={servers.length}
                automationCount={automations.bound}
              />
            ) : null}
          </PopoverPopup>
        </Popover>
      </div>

      <Menu open={contextMenu !== null} onOpenChange={(open) => !open && setContextMenu(null)}>
        <MenuPopup
          anchor={
            contextMenu
              ? { getBoundingClientRect: () => new DOMRect(contextMenu.x, contextMenu.y, 0, 0) }
              : undefined
          }
          align="start"
          side="bottom"
        >
          <ThreadDetailsItemsMenuItems />
          <MenuSeparator />
          <MenuItem onClick={openAllDetails}>
            <T>All thread details</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </div>
  );
}
