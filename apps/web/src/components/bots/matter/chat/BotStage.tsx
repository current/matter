import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { use, useLayoutEffect, useRef, type ReactNode } from "react";

import { usePanelAnimationSettings, usePanelPresence } from "../../../../panelAnimations";
import { observeResize } from "../../../../lib/observeResize";
import { cn } from "../../../../lib/utils";
import { requestMatterMessageReveal } from "../../../chat/matterMessageReply.matter";
import { MatterSegmented } from "../../../matter/kit/MatterSegmented";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../../ui/empty";
import { ScrollArea } from "../../../ui/scroll-area";
import { ArtifactStageContext } from "../MatterBotArtifacts";
import { MatterBotWorkspace, type ComputerLayout } from "../MatterBotWorkspace";
import { BotSectionButton, BotStageButton } from "./BotChatHeader";
import { useBotSectionLabels, type BotPageSection } from "./BotMoreMenu";
import type { BotStageSegment } from "./botStageState";

export type BotLibraryView = "artifacts" | "files" | "knowledge";

type BotPanelView = BotStageSegment | BotPageSection;

const DEFAULT_SEGMENTS: readonly BotStageSegment[] = ["computer", "activity", "library"];

function isBotStageSegment(view: BotPanelView): view is BotStageSegment {
  return view === "computer" || view === "activity" || view === "library";
}

/**
 * The unified right panel beside a bot's chat: its computer, activity, library, and bot options
 * (settings, overview, memory, routines, email, calls, files). Closed until asked for;
 * below 880px it covers the chat, which stays mounted with its draft.
 */
export function BotStage({
  header,
  floatingHeader,
  chatActions,
  more,
  segments = DEFAULT_SEGMENTS,
  open,
  segment: selectedSegment,
  section: selectedSection = null,
  onSegment,
  onSettings = null,
  onClose,
  storedWidth,
  onWidthChange,
  floatable,
  threadRef,
  renderComputer,
  activity,
  libraryView,
  librarySwitch,
  renderFiles,
  knowledge,
  renderSection = null,
  children,
}: {
  header: ReactNode;
  floatingHeader?: ReactNode;
  chatActions: ReactNode;
  more: ReactNode;
  segments?: readonly BotStageSegment[];
  open: boolean;
  segment: BotStageSegment;
  section?: BotPageSection | null;
  onSegment: (segment: BotStageSegment) => void;
  /** Opens the settings section, which then keeps a tab after the segments. */
  onSettings?: (() => void) | null;
  onClose: () => void;
  storedWidth: number | null;
  onWidthChange: (width: number) => void;
  /** The computer may leave the stage and float over the chat. */
  floatable: boolean;
  threadRef: ScopedThreadRef | null;
  /** The Computer segment. `controls` is set only while it floats, when the stage has no bar. */
  renderComputer: (controls: ReactNode, layout: ComputerLayout) => ReactNode;
  /** The Activity segment: the run trail. */
  activity: ReactNode;
  libraryView: BotLibraryView;
  /** The Artifacts and Files switch, which the artifacts library also shows in its own bar. */
  librarySwitch: ReactNode;
  renderFiles: ((onReveal: (messageId: MessageId) => void) => ReactNode) | null;
  /** The Knowledge shelf: the bot's memory, and its bar's actions. */
  knowledge: { readonly body: ReactNode; readonly actions: ReactNode };
  renderSection?:
    | ((section: BotPageSection, onReveal: (messageId: MessageId) => void) => ReactNode)
    | null;
  children: ReactNode;
}) {
  const gt = useGT();
  const sectionLabels = useBotSectionLabels();
  const artifacts = use(ArtifactStageContext);
  const { active, durationMs } = usePanelAnimationSettings();
  const selectedView: BotPanelView = selectedSection ?? selectedSegment;
  const { present, value } = usePanelPresence(open, selectedView, active, null, durationMs);
  const view = value ?? selectedView;
  const activeSection = isBotStageSegment(view) ? null : view;
  // An open artifact keeps its editor, and so the panel, mounted while something else shows.
  const held = artifacts?.held === true;
  const pendingReveal = useRef<(ScopedThreadRef & { messageId: MessageId }) | null>(null);
  const segmentLabels: Record<BotStageSegment, string> = {
    computer: gt({ context: "bot stage segment" })`Computer`,
    activity: gt({ context: "bot stage segment" })`Activity`,
    library: gt({ context: "bot stage segment" })`Library`,
  };
  const title = isBotStageSegment(view) ? segmentLabels[view] : sectionLabels[view];
  const reveal = (messageId: MessageId, layout: ComputerLayout) => {
    if (!threadRef) return;
    const target = { ...threadRef, messageId };
    if (!layout.covers) {
      requestMatterMessageReveal(target);
      return;
    }
    pendingReveal.current = target;
    layout.showChat();
  };
  return (
    <MatterBotWorkspace
      header={header}
      floatingHeader={floatingHeader}
      title={title}
      viewKey={view}
      tabs={
        <>
          {chatActions}
          <div className="flex min-w-0 flex-1 items-center">
            <BotStageTabs view={view} label={gt`Stage`}>
              {segments.map((segmentValue) => (
                <BotStageButton
                  key={segmentValue}
                  panel
                  segment={segmentValue}
                  active={view === segmentValue}
                  onToggle={() => (segmentValue === view ? onClose() : onSegment(segmentValue))}
                />
              ))}
              {onSettings ? (
                <BotSectionButton
                  panel
                  section="settings"
                  active={view === "settings"}
                  onToggle={view === "settings" ? onClose : onSettings}
                />
              ) : null}
              {activeSection && !(onSettings && activeSection === "settings") ? (
                <BotSectionButton panel section={activeSection} active onToggle={onClose} />
              ) : null}
            </BotStageTabs>
          </div>
          {more}
        </>
      }
      panelHidden={!open}
      floatable={open && view === "computer" && floatable}
      storedWidth={storedWidth}
      onWidthChange={onWidthChange}
      onClose={onClose}
      onChatShown={() => {
        const target = pendingReveal.current;
        pendingReveal.current = null;
        if (
          target &&
          target.environmentId === threadRef?.environmentId &&
          target.threadId === threadRef.threadId
        )
          requestMatterMessageReveal(target);
      }}
      renderPanel={
        present || held
          ? (controls, layout) => (
              <>
                {!present ? null : activeSection !== null ? (
                  <div
                    data-matter-bot-panel-section={activeSection}
                    data-matter-bot-panes={
                      activeSection === "memory" || activeSection === "email" ? "" : undefined
                    }
                    className="flex min-h-0 min-w-0 flex-1 flex-col"
                  >
                    {renderSection?.(activeSection, (messageId) => reveal(messageId, layout))}
                  </div>
                ) : view === "computer" ? (
                  renderComputer(layout.floating ? controls : null, layout)
                ) : view === "activity" ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{activity}</div>
                ) : null}
                {held || (present && view === "library" && libraryView === "artifacts") ? (
                  <div
                    className={cn(
                      "flex min-h-0 flex-1 flex-col",
                      !(present && view === "library" && libraryView === "artifacts") && "hidden",
                    )}
                  >
                    {artifacts?.pane}
                  </div>
                ) : null}
                {present && view === "library" && libraryView !== "artifacts" ? (
                  <>
                    <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
                      {librarySwitch}
                      {libraryView === "knowledge" ? (
                        <div className="ms-auto flex items-center gap-1">{knowledge.actions}</div>
                      ) : null}
                    </div>
                    {libraryView === "files"
                      ? renderFiles?.((messageId) => reveal(messageId, layout))
                      : knowledge.body}
                  </>
                ) : null}
              </>
            )
          : null
      }
    >
      {artifacts?.strips}
      {children}
    </MatterBotWorkspace>
  );
}

/** The right panel's scrolling tab strip, for the stage's tabs. */
function BotStageTabs({
  view,
  label,
  children,
}: {
  view: BotPanelView;
  label: string;
  children: ReactNode;
}) {
  const strip = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the open tab's DOM node into view when it changes or the strip or its labels resize
  useLayoutEffect(() => {
    const tabs = strip.current;
    const viewport = tabs?.parentElement;
    if (!tabs || !viewport) return;
    return observeResize([viewport, tabs], () =>
      tabs
        .querySelector(
          `[data-matter-bot-stage-toggle="${view}"], [data-matter-bot-section-tab="${view}"]`,
        )
        ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
    );
  }, [view]);
  return (
    <ScrollArea
      radius="none"
      hideScrollbars
      scrollFade
      className="min-w-0 flex-1"
      role="group"
      aria-label={label}
      data-right-panel-tab-list=""
    >
      <div ref={strip} className="flex h-full w-max min-w-full items-center gap-0.5">
        {children}
      </div>
    </ScrollArea>
  );
}

/**
 * The library's shelves: what the bot made, the files that passed through its chat (when it has
 * one), and what it knows.
 */
export function BotLibrarySwitch({
  view,
  files,
  onChange,
}: {
  view: BotLibraryView;
  files: boolean;
  onChange: (view: BotLibraryView) => void;
}) {
  const gt = useGT();
  return (
    <MatterSegmented<BotLibraryView>
      label={gt`Library`}
      value={view}
      onChange={onChange}
      options={[
        { value: "artifacts", label: gt({ context: "bot library shelf" })`Artifacts` },
        ...(files
          ? [{ value: "files" as const, label: gt({ context: "bot library shelf" })`Files` }]
          : []),
        { value: "knowledge", label: gt({ context: "bot library shelf" })`Knowledge` },
      ]}
    />
  );
}

/** A segment with nothing to show, and why. */
export function BotStageNote({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <Empty
      className="flex-1"
      size="compact"
      data-matter-bot-stage-note=""
      data-matter-content-unavailable=""
    >
      <EmptyHeader>
        {icon ? <EmptyMedia variant="icon">{icon}</EmptyMedia> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {children}
    </Empty>
  );
}
