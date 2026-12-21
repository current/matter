import type { MessageId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { use, useRef, type ReactNode } from "react";

import { usePanelAnimationSettings, usePanelPresence } from "../../../../panelAnimations";
import { cn } from "../../../../lib/utils";
import { requestMatterMessageReveal } from "../../../chat/matterMessageReply.matter";
import { MatterSegmented } from "../../../matter/kit/MatterSegmented";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../../../ui/empty";
import { ArtifactStageContext } from "../MatterBotArtifacts";
import { MatterBotWorkspace, type ComputerLayout } from "../MatterBotWorkspace";
import { BotStageButton } from "./BotChatHeader";
import type { BotStageSegment } from "./botStageState";

export type BotLibraryView = "artifacts" | "files" | "knowledge";

/**
 * The panel beside a bot's chat: its computer, what its runs did, and what it made. Closed until
 * asked for; below 880px it covers the chat, which stays mounted with its draft.
 */
export function BotStage({
  header,
  chatActions,
  more,
  open,
  segment: selectedSegment,
  onSegment,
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
  children,
}: {
  header: ReactNode;
  chatActions: ReactNode;
  more: ReactNode;
  open: boolean;
  segment: BotStageSegment;
  onSegment: (segment: BotStageSegment) => void;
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
  children: ReactNode;
}) {
  const gt = useGT();
  const artifacts = use(ArtifactStageContext);
  const { active, durationMs } = usePanelAnimationSettings();
  const { present, value } = usePanelPresence(open, selectedSegment, active, null, durationMs);
  const segment = value ?? selectedSegment;
  // An open artifact keeps its editor, and so the panel, mounted while something else shows.
  const held = artifacts?.held === true;
  const pendingReveal = useRef<(ScopedThreadRef & { messageId: MessageId }) | null>(null);
  const labels: Record<BotStageSegment, string> = {
    computer: gt({ context: "bot stage segment" })`Computer`,
    activity: gt({ context: "bot stage segment" })`Activity`,
    library: gt({ context: "bot stage segment" })`Library`,
  };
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
      title={labels[segment]}
      tabs={
        <>
          {chatActions}
          <div className="flex min-w-0 flex-1 items-center">
            <div
              role="group"
              aria-label={gt`Stage`}
              data-right-panel-tab-list=""
              className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
            >
              {(["computer", "activity", "library"] as const).map((value) => (
                <BotStageButton
                  key={value}
                  panel
                  segment={value}
                  active={segment === value}
                  onToggle={() => (value === segment ? onClose() : onSegment(value))}
                />
              ))}
            </div>
          </div>
          {more}
        </>
      }
      panelHidden={!open}
      floatable={open && segment === "computer" && floatable}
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
                {!present ? null : segment === "computer" ? (
                  renderComputer(layout.floating ? controls : null, layout)
                ) : segment === "activity" ? (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{activity}</div>
                ) : null}
                {held || (present && segment === "library" && libraryView === "artifacts") ? (
                  <div
                    className={cn(
                      "flex min-h-0 flex-1 flex-col",
                      !(present && segment === "library" && libraryView === "artifacts") &&
                        "hidden",
                    )}
                  >
                    {artifacts?.pane}
                  </div>
                ) : null}
                {present && segment === "library" && libraryView !== "artifacts" ? (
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
