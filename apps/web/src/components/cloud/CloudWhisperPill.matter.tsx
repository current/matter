import * as DateTime from "effect/DateTime";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useState } from "react";

import { WhisperRowTimer } from "../chat/MatterWhisperPill.matter";
import { ClaudeAI } from "../Icons";
import type { CloudTranscriptRow } from "./claudeCloudTranscript.logic";

const MAX_AVATARS = 3;

interface CloudSubagentLine {
  readonly id: string;
  readonly title: string | null;
  readonly startedAtMs: number | null;
}

/** The session's subagents still at work (Task calls, background ones included), oldest first. */
function runningCloudSubagents(
  rows: ReadonlyArray<CloudTranscriptRow>,
): ReadonlyArray<CloudSubagentLine> {
  const lines: Array<CloudSubagentLine> = [];
  for (const { item } of rows) {
    if (item.type !== "subagent") continue;
    if (item.status !== "running" && item.status !== "pending" && item.status !== "waiting") {
      continue;
    }
    lines.push({
      id: item.id,
      title: item.title,
      startedAtMs: item.startedAt ? DateTime.toEpochMillis(item.startedAt) : null,
    });
  }
  return lines;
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
  const untitled = gt`Subagent`;
  const agents = runningCloudSubagents(rows).map((agent) => ({
    ...agent,
    title: agent.title ?? untitled,
  }));
  if (agents.length === 0) return null;

  const lead = agents.at(-1)!;
  const oldest = agents.reduce<number | null>(
    (min, agent) =>
      agent.startedAtMs !== null && (min === null || agent.startedAtMs < min)
        ? agent.startedAtMs
        : min,
    null,
  );
  const label = gt`${{ count: agents.length }} running`;
  const timer =
    oldest !== null ? (
      <span data-matter-live-timer>
        <WhisperRowTimer startedAtMs={oldest} />
      </span>
    ) : null;

  if (!expanded) {
    return (
      <div data-matter-whisper-pill data-expanded="false" data-matter-cloud-whisper="">
        <button
          type="button"
          data-matter-live-toggle
          aria-expanded={false}
          aria-label={gt`Lineage: ${{ label }}`}
          onClick={() => setExpanded(true)}
        >
          <span data-matter-whisper-avatars aria-hidden>
            {agents.slice(0, MAX_AVATARS).map((agent, index) => (
              <span
                key={agent.id}
                data-matter-whisper-avatar
                style={{ zIndex: MAX_AVATARS - index }}
              >
                <ClaudeAI />
              </span>
            ))}
          </span>
          <span data-matter-live-lead aria-hidden>
            <span data-matter-live-line-title>{lead.title}</span>
          </span>
          {agents.length > 1 ? (
            <span data-matter-live-count aria-hidden>
              {label}
            </span>
          ) : null}
          {timer}
          <ChevronUpIcon aria-hidden data-matter-live-chevron />
        </button>
      </div>
    );
  }

  return (
    <div data-matter-whisper-pill data-expanded="true" data-matter-cloud-whisper="">
      <button
        type="button"
        data-matter-live-toggle
        data-matter-live-head
        aria-expanded
        aria-label={gt`Lineage: ${{ label }}`}
        onClick={() => setExpanded(false)}
      >
        <span data-matter-live-count>{label}</span>
        {timer}
        <ChevronDownIcon aria-hidden data-matter-live-chevron />
      </button>
      <ul data-matter-live-lines aria-label={gt`Running agents`}>
        {agents.map((agent) => (
          <li key={agent.id} data-matter-live-line data-kind="subagent">
            <div data-matter-live-line-main>
              <span data-matter-live-line-open>
                <ClaudeAI aria-hidden data-matter-live-glyph />
                <span data-matter-live-line-title>{agent.title}</span>
                <span data-matter-live-line-time>
                  <WhisperRowTimer startedAtMs={agent.startedAtMs} />
                </span>
              </span>
              <span aria-hidden data-matter-live-line-stop-slot />
            </div>
          </li>
        ))}
      </ul>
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
    </div>
  );
}
