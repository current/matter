import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useRef, useState } from "react";

import {
  attachPresenceMotion,
  endWithoutAnimation,
  type MatterPresencePhase,
  useMatterPresence,
} from "../../lib/matterPresence";
import { MatterSmoothHeight } from "../chat/MatterSmoothHeight.matter";
import { WhisperRowTimer } from "../chat/MatterWhisperPill.matter";
import {
  foldMatterWhisperOnEscape,
  MatterWhisperScroller,
  toggleMatterWhisper,
} from "../chat/MatterWhisperScroller.matter";
import { ClaudeAI } from "../Icons";
import { MatterLiveText } from "../matter/MatterLiveText";
import type { CloudTranscriptRow } from "./claudeCloudTranscript.logic";

const MAX_AVATARS = 3;

interface CloudSubagentLine {
  readonly id: string;
  readonly title: string;
  readonly startedAtMs: number | null;
}

interface CloudWhisperSnapshot {
  readonly fingerprint: string;
  readonly expanded: boolean;
  readonly agents: ReadonlyArray<CloudSubagentLine>;
  readonly lead: CloudSubagentLine;
  readonly oldest: number | null;
  readonly label: string;
}

/** The session's subagents still at work (Task calls, background ones included), oldest first. */
function runningCloudSubagents(
  rows: ReadonlyArray<CloudTranscriptRow>,
  untitled: string,
): ReadonlyArray<CloudSubagentLine> {
  const lines: Array<CloudSubagentLine> = [];
  for (const { item } of rows) {
    if (item.type !== "subagent") continue;
    if (item.status !== "running" && item.status !== "pending" && item.status !== "waiting") {
      continue;
    }
    lines.push({
      id: item.id,
      title: item.title ?? untitled,
      startedAtMs: item.startedAt ? DateTime.toEpochMillis(item.startedAt) : null,
    });
  }
  return lines;
}

function CloudOpenLines({
  agents,
  ghost,
}: {
  readonly agents: ReadonlyArray<CloudSubagentLine>;
  readonly ghost: boolean;
}) {
  const gt = useGT();
  const presence = useMatterPresence(agents, (agent) => agent.id);
  return (
    <ul data-matter-live-lines aria-label={gt`Running agents`}>
      {presence.entries.map((entry) => {
        const leaving = entry.phase === "exit";
        const isGhost = ghost || leaving;
        const phase: MatterPresencePhase = entry.phase;
        return (
          <li
            key={entry.key}
            ref={(element) =>
              attachPresenceMotion(
                element,
                phase === "enter" ? "open" : leaving ? "close" : null,
                phase === "enter" ? "mlr-line-open" : "mlr-line-close",
                phase === "enter" || leaving
                  ? () => (leaving ? presence.exited(entry.key) : presence.entered(entry.key))
                  : undefined,
                phase === "enter" ? { activeSpan: 2 / 3 } : undefined,
              )
            }
            data-matter-live-item=""
            data-matter-live-line={isGhost ? undefined : ""}
            data-kind="subagent"
            data-presence={phase === "steady" ? undefined : phase}
            data-matter-height-self={phase === "steady" ? undefined : ""}
            inert={leaving || undefined}
            aria-hidden={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget || phase === "steady") return;
              if (phase === "exit") presence.exited(entry.key);
              else presence.entered(entry.key);
            }}
          >
            <div data-matter-live-clip="">
              <div data-matter-live-line-main>
                <span data-matter-live-line-open>
                  <ClaudeAI aria-hidden data-matter-live-glyph />
                  <span data-matter-live-line-title>{entry.item.title}</span>
                  <MatterLiveText
                    data-matter-live-line-step=""
                    text={gt`Running`}
                    live={!isGhost}
                    hold={isGhost}
                  />
                  <span data-matter-live-line-time>
                    <WhisperRowTimer startedAtMs={entry.item.startedAtMs} />
                  </span>
                </span>
                <span aria-hidden data-matter-live-line-stop-slot />
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A cloud chat's Whisper Pill: the live row on the composer shelf while the session's subagents
 * run, as a thread's lists its children. Claude's sessions API stops a session, not one
 * subagent, so the only Stop is Stop all, which interrupts the session.
 */
export function CloudWhisperPill({
  rows,
  canStop,
  stopping,
  onStop,
}: {
  rows: ReadonlyArray<CloudTranscriptRow>;
  canStop: boolean;
  stopping: boolean;
  onStop: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const scrollPosition = useRef(0);
  const untitled = gt`Subagent`;
  const agents = runningCloudSubagents(rows, untitled);
  const active = agents.length > 0;
  let activeSnapshot: CloudWhisperSnapshot | null = null;
  if (active) {
    const lead = agents.at(-1)!;
    const oldest = agents.reduce<number | null>(
      (min, agent) =>
        agent.startedAtMs !== null && (min === null || agent.startedAtMs < min)
          ? agent.startedAtMs
          : min,
      null,
    );
    const label = gt`${{ count: agents.length }} running`;
    activeSnapshot = {
      fingerprint: [
        expanded ? "1" : "0",
        label,
        agents.map((agent) => `${agent.id}:${agent.title}`).join("|"),
      ].join("\0"),
      expanded,
      agents,
      lead,
      oldest,
      label,
    };
  }
  const [saved, setSaved] = useState<CloudWhisperSnapshot | null>(activeSnapshot);
  const [crossfade, setCrossfade] = useState<{
    readonly seq: number;
    readonly leaving: CloudWhisperSnapshot;
  } | null>(null);
  if (activeSnapshot !== null) {
    if (saved !== null && saved.expanded !== activeSnapshot.expanded) {
      setCrossfade({ seq: (crossfade?.seq ?? 0) + 1, leaving: saved });
      setSaved(activeSnapshot);
    } else if (saved?.fingerprint !== activeSnapshot.fingerprint) {
      setSaved(activeSnapshot);
    }
  } else if (crossfade !== null) {
    setCrossfade(null);
  }
  const pillPresence = useMatterPresence(
    activeSnapshot !== null ? [activeSnapshot] : [],
    () => "cloud-pill",
  );
  const entry = pillPresence.entries[0];
  if (entry === undefined) return null;
  const phase = entry.phase;
  const leaving = phase === "exit";
  const shown = leaving ? (saved ?? entry.item) : entry.item;

  const renderTimer = (oldest: number | null) =>
    oldest !== null ? (
      <span data-matter-live-timer>
        <WhisperRowTimer startedAtMs={oldest} />
      </span>
    ) : null;

  const renderFolded = (data: CloudWhisperSnapshot, ghost: boolean) => {
    const content = (
      <>
        <span data-matter-whisper-avatars aria-hidden>
          {data.agents.slice(0, MAX_AVATARS).map((agent, index) => (
            <span key={agent.id} data-matter-whisper-avatar style={{ zIndex: MAX_AVATARS - index }}>
              <ClaudeAI />
            </span>
          ))}
        </span>
        <span data-matter-live-lead aria-hidden>
          <MatterLiveText data-matter-live-line-title="" text={data.lead.title} hold={ghost} />
          <MatterLiveText
            data-matter-live-line-step=""
            text={gt`Running`}
            live={!ghost}
            hold={ghost}
          />
        </span>
        {data.agents.length > 1 ? (
          <MatterLiveText data-matter-live-count="" aria-hidden text={data.label} hold={ghost} />
        ) : null}
        {renderTimer(data.oldest)}
        <ChevronUpIcon aria-hidden data-matter-live-chevron />
      </>
    );
    if (ghost) return <div data-matter-live-toggle>{content}</div>;
    return (
      <button
        type="button"
        data-matter-live-toggle
        aria-expanded={false}
        aria-label={gt`Lineage: ${{ label: data.label }}`}
        onClick={(event) => toggleMatterWhisper(event.currentTarget, () => setExpanded(true))}
      >
        {content}
      </button>
    );
  };

  const renderOpen = (data: CloudWhisperSnapshot, ghost: boolean) => {
    const headInner = (
      <>
        <MatterLiveText data-matter-live-count="" text={data.label} hold={ghost} />
        {renderTimer(data.oldest)}
        <ChevronDownIcon aria-hidden data-matter-live-chevron />
      </>
    );
    return (
      <>
        {ghost ? (
          <div data-matter-live-toggle data-matter-live-head>
            {headInner}
          </div>
        ) : (
          <button
            type="button"
            data-matter-live-toggle
            data-matter-live-head
            aria-expanded
            aria-label={gt`Lineage: ${{ label: data.label }}`}
            onClick={(event) => toggleMatterWhisper(event.currentTarget, () => setExpanded(false))}
          >
            {headInner}
          </button>
        )}
        <MatterWhisperScroller ghost={ghost} positionRef={scrollPosition}>
          <CloudOpenLines agents={data.agents} ghost={ghost} />
        </MatterWhisperScroller>
        <div data-matter-live-footer>
          <button
            type="button"
            data-matter-live-stop-all
            disabled={!canStop || stopping}
            onClick={onStop}
          >
            <span aria-hidden data-matter-stop-glyph />
            {stopping ? (
              <T>Stopping...</T>
            ) : (
              <T context="verb, stops every running agent">Stop all</T>
            )}
          </button>
        </div>
      </>
    );
  };

  return (
    <MatterSmoothHeight>
      <div
        ref={(element) =>
          attachPresenceMotion(
            element,
            phase === "enter" ? "open" : leaving ? "close" : null,
            phase === "enter" ? "mlr-pill-open" : "mlr-pill-close",
            phase === "enter" || leaving
              ? () => (leaving ? pillPresence.exited(entry.key) : pillPresence.entered(entry.key))
              : undefined,
            phase === "enter" ? { activeSpan: 2 / 3 } : undefined,
          )
        }
        data-matter-whisper-wrap=""
        data-presence={phase === "steady" ? undefined : phase}
        data-matter-height-self={phase === "steady" ? undefined : ""}
        inert={leaving || undefined}
        aria-hidden={leaving || undefined}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget || phase === "steady") return;
          if (phase === "exit") pillPresence.exited(entry.key);
          else pillPresence.entered(entry.key);
        }}
      >
        <div
          data-matter-whisper-row=""
          data-matter-whisper-pill={leaving ? undefined : ""}
          data-matter-cloud-whisper={leaving ? undefined : ""}
          data-expanded={shown.expanded ? "true" : "false"}
          onKeyDown={
            expanded
              ? (event) => foldMatterWhisperOnEscape(event, () => setExpanded(false))
              : undefined
          }
        >
          <div
            data-matter-live-active=""
            data-matter-live-enter={
              crossfade !== null ? (shown.expanded ? "open" : "folded") : undefined
            }
          >
            {shown.expanded ? renderOpen(shown, leaving) : renderFolded(shown, leaving)}
          </div>
          {crossfade !== null ? (
            <div
              key={`leave:${crossfade.seq}`}
              ref={(element) =>
                endWithoutAnimation(element, "mlr-crossfade-out", () => setCrossfade(null))
              }
              data-matter-live-leave={crossfade.leaving.expanded ? "open" : "folded"}
              inert
              aria-hidden="true"
              onAnimationEnd={(event) => {
                if (event.target === event.currentTarget) setCrossfade(null);
              }}
            >
              {crossfade.leaving.expanded
                ? renderOpen(crossfade.leaving, true)
                : renderFolded(crossfade.leaving, true)}
            </div>
          ) : null}
        </div>
      </div>
    </MatterSmoothHeight>
  );
}
