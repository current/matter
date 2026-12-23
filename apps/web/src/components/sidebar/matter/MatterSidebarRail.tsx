/* oxlint-disable shadcn/no-unknown-classes -- the `msr-*` classes come from the fork stylesheet matter/sidebar-rail.css, which loads outside Tailwind. */
import { useAtomValue } from "@effect/atom-react";
import { useDecisionInboxEnabled } from "../../decisions/decisionHosts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useRef, type ReactNode } from "react";

import { openCommandPalette } from "../../../commandPaletteBus";
import { useHiddenNavigationEntries } from "../../../hooks/useHiddenNavigationEntries";
import { shortcutLabelForCommand } from "../../../keybindings";
import { endWithoutAnimation, useMatterPresence } from "../../../lib/matterPresence";
import { useIssuesSupported, usePullRequestsSupported } from "../../../state/environments";
import { primaryServerKeybindingsAtom } from "../../../state/server";
import { readIssueListPreferences } from "../../issue/issueListPreferences";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { DesignGlyph, useMatterDesignEnabled } from "../../matterDesign/matterDesignEntry";
import { MATTER_DESIGN_PATH, isMatterDesignPage } from "../../matterDesign/matterDesignRoutes";
import { readPullRequestListPreferences } from "../../pullRequest/pullRequestListPreferences";
import { useSidebar } from "../../ui/sidebar";
import { useNavigateToMainApp } from "../mainAppLocation";
import {
  runNextAttention,
  startMatterNewThread,
  useMatterNeedsYouCount,
} from "./MatterAttentionCycling.matter";
import { CrewRailFaces } from "./MatterCrewBots";
import { MatterRailPins, useRailRoom } from "./MatterRailPins";
import { useMatterQuietSidebar } from "./matterQuietSidebar";
import { useMatterSidebarMorph } from "./matterSidebarMorph";
import { useCrewBots } from "./MatterRailParts";
import { MatterTip } from "./MatterSidebarParts";
import {
  BoardGlyph,
  ChecklistGlyph,
  ClockGlyph,
  ComposeGlyph,
  FolderPlusGlyph,
  GearGlyph,
  InboxGlyph,
  PullRequestOpenGlyph,
  SearchGlyph,
} from "./MatterTimelineIcons";

// Marks the sidebar wrapper while the rail is mounted, for matter/sidebar-rail.css, the way the
// status bar marks it: a `:has()` on the wrapper would restyle the whole page on every toggle.
function markRailHost(rail: HTMLElement | null) {
  const host = rail?.parentElement;
  if (!host) return;
  host.dataset.matterRailHost = "";
  return () => {
    delete host.dataset.matterRailHost;
  };
}

function RailItem({
  label,
  shortcut,
  spokenLabel,
  current,
  className,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string | null;
  spokenLabel?: string;
  current?: boolean;
  className?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <MatterTip label={shortcut ? `${label}  ${shortcut}` : label} side="right">
      <button
        type="button"
        className={className ? `msr-i ${className}` : "msr-i"}
        aria-label={spokenLabel ?? label}
        aria-current={current ? "page" : undefined}
        onClick={onClick}
      >
        {children}
      </button>
    </MatterTip>
  );
}

/**
 * The closed sidebar on desktop widths: a column of the Timeline's glyphs on the window frame,
 * centred on the open sidebar's icon column, so closing it leaves its way in rather than nothing.
 * Of the threads only the pinned ones show, under the bots.
 */
export function MatterSidebarRail() {
  const { isMobile, open } = useSidebar();
  // Tests keep upstream's shell, with nothing beside the page when the sidebar is closed.
  if (isMobile || import.meta.env.MODE === "test") return null;
  return <MatterSidebarRailContent open={open} />;
}

export function MatterSidebarRailContent({ open }: { open: boolean }) {
  const railRef = useRef<HTMLElement | null>(null);
  const room = useRailRoom(railRef);
  useMatterSidebarMorph(railRef, open);
  const gt = useGT();
  const inbox = useDecisionInboxEnabled();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const issuesSupported = useIssuesSupported();
  const pullRequestsSupported = usePullRequestsSupported();
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const pathname = useLocation({ select: (location) => location.pathname });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const designEnabled = useMatterDesignEnabled();
  const needsCount = useMatterNeedsYouCount();
  const badgePresence = useMatterPresence(
    needsCount > 0 ? [needsCount > 99 ? "99+" : String(needsCount)] : [],
    () => "needs",
  );
  const crew = useCrewBots();
  const { setOpen } = useSidebar();
  const quiet = useMatterQuietSidebar();
  const issuesShown = !quiet && issuesSupported && !hiddenEntries.includes("issues");
  const pullRequestsShown =
    !quiet && pullRequestsSupported && !hiddenEntries.includes("pullRequests");
  const onAutomations = pathname === "/settings/scheduled-tasks";
  const onSettings = pathname.startsWith("/settings") && !onAutomations;

  return (
    <nav
      ref={(node) => {
        railRef.current = node;
        return markRailHost(node);
      }}
      className="msr"
      data-matter-sidebar-rail=""
      data-state={open ? "open" : "closed"}
      inert={open}
      aria-label={gt`Sidebar navigation`}
    >
      <RailItem
        label={gt`New thread`}
        shortcut={shortcutLabelForCommand(keybindings, "chat.new")}
        onClick={startMatterNewThread}
      >
        <ComposeGlyph data-matter-morph-id="new-thread" />
      </RailItem>
      <RailItem
        label={gt`Search`}
        shortcut={shortcutLabelForCommand(keybindings, "commandPalette.toggle")}
        onClick={() => openCommandPalette()}
      >
        <SearchGlyph data-matter-morph-id="search" />
      </RailItem>
      <RailItem
        label={gt`Needs you`}
        spokenLabel={
          needsCount > 0 ? gt`Needs you, ${{ count: needsCount }} waiting` : gt`Needs you`
        }
        current={inbox && pathname === "/needs-you"}
        shortcut={inbox ? null : shortcutLabelForCommand(keybindings, "thread.nextAttention")}
        onClick={inbox ? () => void navigate({ to: "/needs-you" }) : runNextAttention}
      >
        <InboxGlyph data-matter-morph-id="needs" />
        {badgePresence.entries.map((entry) => (
          <span
            key={entry.key}
            ref={(element) => {
              if (entry.phase === "enter" || entry.phase === "exit") {
                const name = entry.phase === "enter" ? "msr-badge-in" : "msr-badge-out";
                endWithoutAnimation(element, name, () =>
                  entry.phase === "exit"
                    ? badgePresence.exited(entry.key)
                    : badgePresence.entered(entry.key),
                );
              }
            }}
            className="msr-badge"
            data-presence={entry.phase === "steady" ? undefined : entry.phase}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget || entry.phase === "steady") return;
              if (entry.phase === "exit") badgePresence.exited(entry.key);
              else badgePresence.entered(entry.key);
            }}
            aria-hidden
          >
            <MatterLiveText text={entry.item} hold={entry.phase === "exit"} />
          </span>
        ))}
      </RailItem>
      <span className="msr-sep" aria-hidden />
      {quiet ? (
        <RailItem
          label={gt`Add project`}
          onClick={() => openCommandPalette({ open: "add-project" })}
        >
          <FolderPlusGlyph data-matter-morph-id="add-project" />
        </RailItem>
      ) : (
        <RailItem
          label={gt`Tasks`}
          current={pathname === "/tasks"}
          onClick={() => void navigate({ to: "/tasks" })}
        >
          <ChecklistGlyph data-matter-morph-id="tasks" />
        </RailItem>
      )}
      {designEnabled ? (
        <RailItem
          label={gt({ context: "sidebar link to Matter Design, the design canvas" })`Design`}
          current={isMatterDesignPage(pathname)}
          onClick={() => void navigate({ to: MATTER_DESIGN_PATH })}
        >
          <DesignGlyph data-matter-morph-id="design" />
        </RailItem>
      ) : null}
      {issuesShown ? (
        <RailItem
          label={gt({ context: "sidebar link to the list of issues" })`Issues`}
          current={pathname === "/issues"}
          onClick={() => void navigate({ to: "/issues", search: readIssueListPreferences() })}
        >
          <BoardGlyph data-matter-morph-id="issues" />
        </RailItem>
      ) : null}
      {pullRequestsShown ? (
        <RailItem
          label={gt`Pull requests`}
          current={pathname === "/pull-requests"}
          onClick={() =>
            void navigate({ to: "/pull-requests", search: readPullRequestListPreferences() })
          }
        >
          <PullRequestOpenGlyph data-matter-morph-id="pull-requests" />
        </RailItem>
      ) : null}
      {quiet ? null : (
        <RailItem
          label={gt`Automations`}
          current={onAutomations}
          onClick={() => void navigate({ to: "/settings/scheduled-tasks" })}
        >
          <ClockGlyph data-matter-morph-id="automations" />
        </RailItem>
      )}
      <CrewRailFaces
        rows={crew.rows}
        loaded={crew.loaded}
        writable={crew.native.writable}
        setPinned={crew.setPinned}
        onMore={() => setOpen(true)}
      />
      <MatterRailPins
        room={room}
        pageCount={
          (quiet ? 1 : 2) + Number(designEnabled) + Number(issuesShown) + Number(pullRequestsShown)
        }
        crewCount={crew.rows.length}
        onMore={() => setOpen(true)}
      />
      <RailItem
        label={gt`Settings`}
        current={onSettings}
        className="msr-set"
        onClick={() => (onSettings ? void navigateToMainApp() : void navigate({ to: "/settings" }))}
      >
        <GearGlyph data-matter-morph-id="settings" />
      </RailItem>
    </nav>
  );
}
