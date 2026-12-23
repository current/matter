/* oxlint-disable shadcn/no-unknown-classes -- the `mcb-*`, `msr-*` and `mts-*` classes come from the fork stylesheets matterCrewSidebar.css, matter/sidebar-rail.css and matter/timeline-sidebar.css, which load outside Tailwind. */
import { useAtomValue } from "@effect/atom-react";
import {
  MATTER_BOT_AVATAR_VIEWBOX,
  MATTER_BOT_AVATAR_VIEWBOX_SIZE,
  matterBotAvatarShapePath,
} from "@t3tools/client-runtime/matter/bot-avatar";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import {
  MATTER_ROOM_THREAD_PREFIX,
  matterBotFamilyBotId,
  matterBotMainThreadId,
  type BotIdentity,
  type ContextMenuItem,
} from "@t3tools/contracts";
import { Link, linkOptions, useLocation, useNavigate } from "@tanstack/react-router";
import { botRestingLine } from "@t3tools/client-runtime/matter/bot-resting-line";
import { part, plural, useGT, useMessages } from "gt-react";
import { useId, useState, type CSSProperties, type MouseEvent } from "react";

import { matterApiConfigFor } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../../contextMenuSource";
import { useMediaQuery } from "../../../hooks/useMediaQuery";
import { useStableCallback } from "../../../hooks/useStableCallback";
import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../../lib/matterPresence";
import { readLocalApi } from "../../../localApi";
import { useQuietThreadShells } from "../../../state/entities";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { environmentSummaries } from "../../../state/presentation";
import { readPreparedConnection } from "../../../state/session";
import { BotAvatar } from "../../bots/BotAvatarRenderer";
import { BOT_ACTIVITY_LABELS } from "../../bots/botActivity";
import { refreshBotsSnapshot } from "../../bots/botsStore";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
} from "../../bots/matter/matterBotsApi";
import { matterBotLink, type NativeCrewBot } from "../../bots/matter/matterBotHosts";
import { MatterLiveText } from "../../matter/MatterLiveText";
import { toastManager } from "../../ui/toast";
import { crewRows } from "./matterBots.logic";
import { compactAge } from "./matterFinalSidebar.logic";
import {
  attachSidebarRowMotion,
  endWithoutPresenceTransition,
  onPresenceTransitionEnd,
} from "./matterSidebarMotion";
import { MatterTip } from "./MatterSidebarParts";
import { BotInboxGlyph, PinGlyph, SpinnerGlyph, StarGlyph } from "./MatterTimelineIcons";

import "./matterCrewSidebar.css";

export type CrewRow = ReturnType<typeof crewRows<BotIdentity | NativeCrewBot>>["rows"][number];

function botActivityAt(bot: BotIdentity): string | null {
  const value = bot.metadata["lastActivityAt"];
  return typeof value === "string" ? value : null;
}

type CrewBotAction =
  | "pin"
  | "unpin"
  | "primary"
  | "unprimary"
  | "chat"
  | NonNullable<Parameters<typeof matterBotLink>[1]>;

/** A Crew bot's link, whether its page is open, and its context menu. */
function useCrewBotNav(
  row: CrewRow,
  writable: ReadonlySet<string>,
  setPinned: (key: string, pinned: boolean) => void,
) {
  const { bot, needsYou, pinned, key, primary } = row;
  const navigate = useNavigate();
  const gt = useGT();
  const primaryId = usePrimaryEnvironmentId();
  const primaryEmailOn = useIsAddonEnabled("matter-email");
  const primaryPhoneOn = useIsAddonEnabled("matter-phone");
  const native = bot.providerId === "matter" && "environmentId" in bot ? bot : null;
  const href = `/bots/${encodeURIComponent(bot.providerId)}/${encodeURIComponent(bot.remoteBotId)}`;
  const active = useLocation({
    select: ({ pathname, search }) =>
      pathname === href &&
      (!native ||
        (search.environmentId === undefined ? primaryId : search.environmentId) ===
          native.environmentId),
  });
  const site = typeof bot.metadata["signInSite"] === "string" ? bot.metadata["signInSite"] : null;
  const canEdit = native !== null && !native.disconnected && writable.has(native.environmentId);
  // The public roster only confirms browser access when a sign-in is pending.
  const computer = canEdit && bot.status !== "offline" && !!site;
  // A snoozed sign-in quiets the row like any snoozed inbox item; the menu still offers the computer.
  const shownSite = needsYou ? site : null;
  const select = useStableCallback((action: CrewBotAction) => {
    if (action === "pin" || action === "unpin") return setPinned(key, action === "pin");
    if (!native || native.disconnected) return;
    if (action === "primary" || action === "unprimary") {
      const prepared = readPreparedConnection(native.environmentId);
      if (!prepared || !canEdit) return;
      const config = matterApiConfigFor(prepared);
      return void matterBotsApi
        .setPrimary(config, action === "primary" ? native.remoteBotId : null)
        .then(() => {
          bumpMatterBots();
          if (native.environmentId === primaryId) refreshBotsSnapshot(config);
        })
        .catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: gt`Could not save ${{ name: bot.name }}`,
            description: matterBotErrorMessage(error),
          }),
        );
    }
    if (action !== "overview" && action !== "chat" && !canEdit) return;
    if (action === "computer" && !computer) return;
    void navigate(matterBotLink(native, action === "chat" ? undefined : action));
  });
  const showMenu = async (event: MouseEvent) => {
    const api = readLocalApi();
    if (!api) return;
    event.preventDefault();
    event.stopPropagation();
    const target = event.currentTarget;
    const items: ContextMenuItem<CrewBotAction>[] = [
      pinned
        ? { id: "unpin", label: gt`Unpin bot`, icon: "pin-off" }
        : { id: "pin", label: gt`Pin bot`, icon: "pin" },
    ];
    if (native && !native.disconnected) {
      items.push(
        { id: "chat", label: gt`Open chat`, icon: "message-square", separatorBefore: true },
        { id: "overview", label: gt`Overview`, icon: "list-tree" },
      );
      if (canEdit)
        items.push(
          primary
            ? { id: "unprimary", label: gt`Remove as primary bot`, icon: "star-off" }
            : { id: "primary", label: gt`Make primary bot`, icon: "star" },
        );
      if (canEdit) {
        if (computer) items.push({ id: "computer", label: gt`Computer`, icon: "monitor-up" });
        items.push(
          { id: "memory", label: gt`Memory`, icon: "folder" },
          { id: "routines", label: gt`Routines`, icon: "clock" },
        );
        if (native.environmentId === primaryId && primaryEmailOn) {
          items.push({
            id: "email",
            label: gt({ context: "bot page section" })`Email`,
            icon: "mail-open",
          });
        }
        if (native.environmentId === primaryId && primaryPhoneOn) {
          items.push({
            id: "calls",
            label: gt({ context: "bot page section" })`Calls`,
          });
        }
        items.push({
          id: "settings",
          label: gt`Bot settings`,
          icon: "settings",
          separatorBefore: true,
        });
      }
    }
    const action = await api.contextMenu.show(
      items,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
    if (action && target.isConnected) select(action);
  };
  const link = native
    ? matterBotLink(native, computer ? "computer" : undefined)
    : linkOptions({
        to: "/bots/$providerId/$botId",
        params: { providerId: bot.providerId, botId: bot.remoteBotId },
      });
  return { native, active, link, showMenu, shownSite };
}

export interface BotDigest {
  /** The newest topic's title, when a topic (not Main) was the last chat it talked in. */
  readonly topic: string | null;
  readonly at: string | null;
  readonly unread: boolean;
}

const NO_DIGEST: BotDigest = { topic: null, at: null, unread: false };

/** Each bot's Main and topics: which it talked in last, and whether a reply waits unread. */
export function useBotDigests(): (row: CrewRow) => BotDigest {
  const shells = useQuietThreadShells();
  const digests = new Map<string, { topic: string | null; at: string; unread: boolean }>();
  for (const shell of shells) {
    const botId = matterBotFamilyBotId(shell);
    if (botId === null) continue;
    const main = matterBotMainThreadId(botId);
    // Main and its topics: top-level and rooted at Main, never room deliveries or side work.
    const { lineage } = shell;
    if (shell.id !== main && (lineage.rootThreadId !== main || lineage.parentThreadId !== null))
      continue;
    if (shell.id.startsWith(MATTER_ROOM_THREAD_PREFIX) || shell.archivedAt || shell.deletedAt)
      continue;
    const key = `${shell.environmentId}:${botId}`;
    const previous = digests.get(key);
    const unread = (previous?.unread ?? false) || hasUnseenCompletion(shell);
    if (previous && previous.at >= shell.updatedAt) {
      digests.set(key, { ...previous, unread });
      continue;
    }
    digests.set(key, {
      topic: shell.id === main ? null : shell.title,
      at: shell.updatedAt,
      unread,
    });
  }
  return (row) =>
    "environmentId" in row.bot
      ? (digests.get(`${String(row.bot.environmentId)}:${row.bot.remoteBotId}`) ?? NO_DIGEST)
      : NO_DIGEST;
}

type FaceRing = "needs" | "working" | "error";

function faceState(row: CrewRow, digest: BotDigest) {
  const offline = "disconnected" in row.bot && row.bot.disconnected === true;
  // A paused bot can still wait on you (line two says so); otherwise it does nothing to ring.
  const ring: FaceRing | null = offline
    ? null
    : row.needsYou
      ? "needs"
      : row.paused
        ? null
        : row.bot.status === "working"
          ? "working"
          : row.bot.status === "error"
            ? "error"
            : null;
  const unread = !row.needsYou && (digest.unread || row.bot.unreadCount > 0);
  return { offline, ring, unread, muted: offline || row.paused };
}

/** A Matter mascot's outline, so the rail's ring follows the face rather than its box. */
function faceShapePath(bot: BotIdentity): string | null {
  const avatar = bot.metadata["avatar"];
  if (typeof avatar !== "object" || avatar === null || !("kind" in avatar)) return null;
  if (avatar.kind !== "mascot" || !("shape" in avatar) || typeof avatar.shape !== "number")
    return null;
  return matterBotAvatarShapePath(avatar.shape);
}

/** Box-filling avatars (images, initials, Grok's character) are discs in the mascots' view box. */
const DISC_PATH = (() => {
  const half = MATTER_BOT_AVATAR_VIEWBOX_SIZE / 2;
  const centre = half - 15;
  return `M${centre - half} ${centre}a${half} ${half} 0 1 0 ${half * 2} 0a${half} ${half} 0 1 0 ${-half * 2} 0Z`;
})();

/**
 * The rail's state ring: the face's own outline, grown by a 1.5px gap and drawn 2px wide. The
 * stroke straddles the outline, so the mask takes back the face and the gap.
 */
function FaceRing({ bot, size }: { bot: BotIdentity; size: number }) {
  const id = useId();
  const path = faceShapePath(bot) ?? DISC_PATH;
  const unit = MATTER_BOT_AVATAR_VIEWBOX_SIZE / size;
  return (
    <svg className="mcb-ring" viewBox={MATTER_BOT_AVATAR_VIEWBOX} aria-hidden>
      <mask id={id} maskUnits="userSpaceOnUse" x="-80" y="-80" width="420" height="420">
        <rect className="mcb-ring-keep" x="-80" y="-80" width="420" height="420" />
        <path className="mcb-ring-drop" d={path} strokeWidth={3 * unit} />
      </mask>
      <path
        d={path}
        fill="none"
        stroke="currentColor"
        strokeWidth={7 * unit}
        strokeLinejoin="round"
        mask={`url(#${CSS.escape(id)})`}
      />
    </svg>
  );
}

/**
 * The bot's face, drawn bare; a paused or disconnected bot's goes grey. In a row the primary bot
 * wears a star on its lower corner. The rail has no second line or status column, so there the
 * face is ringed by its state and a corner dot carries news. A star or dot is cut from the face by
 * a mask, never painted over it in the sidebar's colour, so the shell's material shows through.
 */
function CrewFace({
  row,
  digest,
  size,
  rail = false,
  hold = false,
  morphId,
}: {
  row: CrewRow;
  digest: BotDigest;
  size: number;
  rail?: boolean;
  hold?: boolean;
  morphId?: string | undefined;
}) {
  const { ring, unread, muted } = faceState(row, digest);
  const mark = !rail
    ? row.primary
      ? "star"
      : null
    : ring === "needs"
      ? "needs"
      : unread
        ? "unread"
        : null;
  const [keptMark, setKeptMark] = useState(mark);
  if (!hold && keptMark !== mark) setKeptMark(mark);
  const shownMark = hold ? keptMark : mark;
  const markPresence = useMatterPresence(shownMark === null ? [] : [shownMark], (tone) =>
    tone === "star" ? "star" : "dot",
  );
  const activeCut = markPresence.entries[0]?.key as "star" | "dot" | undefined;
  return (
    <span
      className="mcb-face"
      data-matter-morph-id={morphId}
      data-ring={rail ? (ring ?? undefined) : undefined}
      data-cut={activeCut}
      data-muted={muted ? "" : undefined}
      style={{ "--mcb-size": `${size}px` } as CSSProperties}
    >
      <span className="mcb-art">
        <BotAvatar bot={row.bot} size={size} activity={row.bot.status} />
        {rail ? <FaceRing bot={row.bot} size={size} /> : null}
      </span>
      {markPresence.entries.map((entry) => {
        const { key, item, phase } = entry;
        const done = () =>
          phase === "exit" ? markPresence.exited(key) : markPresence.entered(key);
        const attach = (element: HTMLElement | null) =>
          endWithoutPresenceTransition(element, phase, done);
        return item === "star" ? (
          <span
            key={key}
            ref={attach}
            className="mcb-star mcb-pop"
            data-presence={phase === "steady" ? undefined : phase}
            onTransitionEnd={(event) => onPresenceTransitionEnd(event, phase, done)}
            onTransitionCancel={(event) => onPresenceTransitionEnd(event, phase, done)}
            aria-hidden
          >
            <StarGlyph />
          </span>
        ) : (
          <span
            key={key}
            ref={attach}
            className="mcb-badge mcb-pop"
            data-tone={item}
            data-presence={phase === "steady" ? undefined : phase}
            onTransitionEnd={(event) => onPresenceTransitionEnd(event, phase, done)}
            onTransitionCancel={(event) => onPresenceTransitionEnd(event, phase, done)}
            aria-hidden
          />
        );
      })}
    </span>
  );
}

type StateTone = "needs" | "running" | "failed" | "quiet";

interface CrewLine {
  /** What it talked about, does or is for; muted when it is only the preset or a placeholder. */
  readonly text: string;
  readonly muted: boolean;
  /** The thread rows' state word at line two's trailing edge; none at rest. */
  readonly state: string | null;
  readonly tone: StateTone | undefined;
}

function metadataText(bot: BotIdentity, key: string): string | null {
  const value = bot.metadata[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/**
 * Line two: latest line, else unedited preset, else "No messages yet", never the instructions. A
 * host without `roleKey` can't say there are none: its last topic, else its computer when Crew
 * spans several and line one doesn't name it, else Main. The state word trails, none at rest.
 */
function useCrewLine(multiHost: boolean) {
  const gt = useGT();
  const m = useMessages();
  const hosts = useAtomValue(environmentSummaries.environmentsAtom);
  const computerOf = (bot: BotIdentity) => {
    if (!("environmentId" in bot)) return null;
    const native = bot as NativeCrewBot;
    return (
      native.hostLabel ??
      hosts.find((host) => host.environmentId === native.environmentId)?.environmentLabel ??
      null
    );
  };
  const restingOf = (row: CrewRow, digest: BotDigest): [string, boolean] => {
    const resting = botRestingLine(
      metadataText(row.bot, "lastMessagePreview"),
      metadataText(row.bot, "roleKey"),
    );
    if (resting?.kind === "line") return [resting.text, false];
    if (resting) return [resting.kind === "preset" ? m(resting.label) : gt`No messages yet`, true];
    if (digest.topic) return [digest.topic, false];
    const computer = multiHost && !row.sharesName ? computerOf(row.bot) : null;
    return [computer ?? gt`Main`, true];
  };
  return (row: CrewRow, digest: BotDigest, site: string | null): CrewLine => {
    const { offline } = faceState(row, digest);
    const [resting, restingMuted] = restingOf(row, digest);
    const line = (
      state: string | null,
      tone: StateTone | undefined,
      lead: string | null = null,
    ): CrewLine =>
      lead
        ? { text: lead, muted: false, state, tone }
        : { text: resting, muted: restingMuted, state, tone };
    if (offline) return line(gt`Disconnected`, "quiet");
    if (row.needsYou)
      return line(gt`Needs you`, "needs", site ? gt`Sign in needed on ${{ site }}` : null);
    if (row.paused) return line(gt({ context: "bot state" })`Paused`, "quiet");
    const detail = metadataText(row.bot, "activityDetail");
    if (row.bot.status === "working")
      return line(m(BOT_ACTIVITY_LABELS.working), "running", digest.topic ?? detail);
    if (row.bot.status === "error") return line(m(BOT_ACTIVITY_LABELS.error), "failed", detail);
    return line(null, undefined);
  };
}

/** Whether Crew lists native bots from more than one computer. */
export function crewSpansComputers(rows: readonly CrewRow[]): boolean {
  const computers = new Set<string>();
  for (const { bot } of rows) if ("environmentId" in bot) computers.add(String(bot.environmentId));
  return computers.size > 1;
}

/** Line two's words for a label or tooltip: what it says, then its state. */
function crewLineWords(line: CrewLine): string[] {
  return [line.text, line.state].filter((part): part is string => !!part);
}

type CrewStatusItem =
  | { readonly kind: "working" }
  | { readonly kind: "needs" }
  | { readonly kind: "failed" }
  | { readonly kind: "idle"; readonly age: string | null; readonly unread: boolean };

function CrewIdleStatus({ age, unread }: { age: string | null; unread: boolean }) {
  const unreadPresence = useMatterPresence(unread ? ["unread"] : [], (key) => key);
  return (
    <>
      {age ? <span className="mts-age">{age}</span> : null}
      {unreadPresence.entries.map((entry) => {
        const done = () =>
          entry.phase === "exit"
            ? unreadPresence.exited(entry.key)
            : unreadPresence.entered(entry.key);
        return (
          <span
            key={entry.key}
            ref={(element) => endWithoutPresenceTransition(element, entry.phase, done)}
            className="mts-unread mcb-pop"
            data-presence={entry.phase === "steady" ? undefined : entry.phase}
            onTransitionEnd={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
            onTransitionCancel={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
          />
        );
      })}
    </>
  );
}

/**
 * The thread rows' status column: pin, then a spinner while it works, the amber light while it
 * waits on you, the red light once it failed, else its age and the blue unread light.
 */
export function CrewStatus({
  pinned = false,
  working,
  needsYou,
  failed = false,
  unread,
  age,
  hold = false,
}: {
  pinned?: boolean;
  working: boolean;
  needsYou: boolean;
  failed?: boolean;
  unread: boolean;
  age?: string | null;
  hold?: boolean;
}) {
  const current: CrewStatusItem | null = working
    ? { kind: "working" }
    : needsYou
      ? { kind: "needs" }
      : failed
        ? { kind: "failed" }
        : age || unread
          ? { kind: "idle", age: age ?? null, unread }
          : null;
  const [kept, setKept] = useState<{
    readonly pinned: boolean;
    readonly current: CrewStatusItem | null;
  }>(() => ({ pinned, current }));
  if (
    !hold &&
    (kept.pinned !== pinned ||
      kept.current?.kind !== current?.kind ||
      (kept.current?.kind === "idle" &&
        current?.kind === "idle" &&
        (kept.current.age !== current.age || kept.current.unread !== current.unread)))
  ) {
    setKept({ pinned, current });
  }
  const shownPinned = hold ? kept.pinned : pinned;
  const shownCurrent = hold ? kept.current : current;
  const pinPresence = useMatterPresence(shownPinned ? ["pin"] : [], (key) => key);
  const statusPresence = useMatterPresence(shownCurrent ? [shownCurrent] : [], (item) => item.kind);
  return (
    <span className="mcb-st" aria-hidden>
      {pinPresence.entries.map((entry) => {
        const done = () =>
          entry.phase === "exit" ? pinPresence.exited(entry.key) : pinPresence.entered(entry.key);
        return (
          <span
            key={entry.key}
            ref={(element) => endWithoutPresenceTransition(element, entry.phase, done)}
            className="mcb-pop"
            data-presence={entry.phase === "steady" ? undefined : entry.phase}
            onTransitionEnd={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
            onTransitionCancel={(event) => onPresenceTransitionEnd(event, entry.phase, done)}
          >
            <PinGlyph className="mcb-pin" />
          </span>
        );
      })}
      {statusPresence.entries.length > 0 ? (
        <span className="mcb-st-slot">
          {/* Keep DOM order fixed across swaps so reversing A ↔ B never moves a node and restarts @starting-style. */}
          {statusPresence.entries
            .toSorted((a, b) => a.key.localeCompare(b.key))
            .map((entry) => {
              const { item, phase, key } = entry;
              const done = () =>
                phase === "exit" ? statusPresence.exited(key) : statusPresence.entered(key);
              return (
                <span
                  key={key}
                  ref={(element) => endWithoutPresenceTransition(element, phase, done)}
                  className="mcb-st-item"
                  data-presence={phase === "steady" ? undefined : phase}
                  onTransitionEnd={(event) => onPresenceTransitionEnd(event, phase, done)}
                  onTransitionCancel={(event) => onPresenceTransitionEnd(event, phase, done)}
                >
                  {item.kind === "working" ? (
                    <SpinnerGlyph className="mts-spin" />
                  ) : item.kind === "needs" ? (
                    <span className="mts-need" />
                  ) : item.kind === "failed" ? (
                    <span className="mts-fail" />
                  ) : (
                    <CrewIdleStatus age={item.age} unread={item.unread} />
                  )}
                </span>
              );
            })}
        </span>
      ) : null}
    </span>
  );
}

/** A bot in Crew: its face, name and status column, then what it waits on, does or is for. */
export function CrewBotRow({
  row,
  writable,
  setPinned,
  digest,
  nowMs,
  multiHost,
  presence,
  onPresenceEnd,
}: {
  row: CrewRow;
  writable: ReadonlySet<string>;
  setPinned: (key: string, pinned: boolean) => void;
  digest: BotDigest;
  nowMs: number;
  /** Whether Crew lists bots from more than one computer. */
  multiHost: boolean;
  presence?: MatterPresencePhase;
  onPresenceEnd?: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const lineOf = useCrewLine(multiHost);
  const { native, active, link, showMenu, shownSite } = useCrewBotNav(row, writable, setPinned);
  const line = lineOf(row, digest, shownSite);
  const { unread } = faceState(row, digest);
  const age = compactAge(digest.at ?? botActivityAt(row.bot), nowMs);
  // The computer is named only to tell this bot from a same-named one elsewhere.
  const host = row.sharesName ? native?.hostLabel : undefined;
  const leaving = presence === "exit";
  const running = line.tone === "running" && !leaving;
  return (
    <li
      ref={(element) =>
        attachSidebarRowMotion(element, presence, "mcb-row-open", "mcb-row-close", onPresenceEnd)
      }
      className="mcb-item"
      data-presence={presence && presence !== "steady" ? presence : undefined}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          (presence === "enter" || presence === "exit") &&
          event.animationName === (presence === "enter" ? "mcb-row-open" : "mcb-row-close")
        ) {
          onPresenceEnd?.(presence);
        }
      }}
    >
      <div className="mcb-clip">
        <Link
          {...link}
          className="mcb-row"
          aria-current={active ? "page" : undefined}
          aria-label={[
            row.displayName,
            host,
            ...crewLineWords(line),
            unread ? gt`Unread` : null,
            row.primary ? gt`Primary bot` : null,
            row.pinned ? gt`Pinned` : null,
          ]
            .filter(Boolean)
            .join(", ")}
          data-matter-bot-row=""
          data-unread={unread ? "" : undefined}
          onContextMenu={(event) => void showMenu(event)}
          onKeyDown={openContextMenuFromKeyboard}
        >
          <CrewFace
            row={row}
            digest={digest}
            size={26}
            hold={leaving}
            morphId={leaving ? undefined : `bot:${row.key}`}
          />
          <span className="mcb-txt">
            <span className="mcb-l1">
              <span className="mcb-n">{row.displayName}</span>
              {host ? <span className="mcb-host">{host}</span> : null}
              <CrewStatus
                pinned={row.pinned}
                working={line.tone === "running"}
                needsYou={line.tone === "needs"}
                failed={line.tone === "failed"}
                unread={unread}
                age={age}
                hold={leaving}
              />
            </span>
            <span className="mcb-l2" data-tone={line.muted ? "muted" : undefined}>
              <MatterLiveText text={line.text} live={running} hold={leaving} />
              <MatterLiveText
                className="mlf-st"
                data-tone={line.tone}
                data-empty={line.state === null ? "" : undefined}
                text={line.state ?? ""}
                live={running}
                hold={leaving}
              />
            </span>
          </span>
        </Link>
      </div>
    </li>
  );
}

type InboxKinds = Readonly<Record<"card" | "approval" | "question" | "signin", number>>;

/** What waits, by kind: "2 approvals · 1 sign-in". */
function useInboxSummary() {
  const gt = useGT();
  return (kinds: InboxKinds) =>
    [
      kinds.approval > 0
        ? gt`${plural(
            { count: kinds.approval },
            {
              one: part`${{ count: kinds.approval }} approval`,
              other: part`${{ count: kinds.approval }} approvals`,
            },
          )}`
        : null,
      kinds.question > 0
        ? gt`${plural(
            { count: kinds.question },
            {
              one: part`${{ count: kinds.question }} question`,
              other: part`${{ count: kinds.question }} questions`,
            },
          )}`
        : null,
      kinds.signin > 0
        ? gt`${plural(
            { count: kinds.signin },
            {
              one: part`${{ count: kinds.signin }} sign-in`,
              other: part`${{ count: kinds.signin }} sign-ins`,
            },
          )}`
        : null,
      kinds.card > 0
        ? gt`${plural(
            { count: kinds.card },
            {
              one: part`${{ count: kinds.card }} card`,
              other: part`${{ count: kinds.card }} cards`,
            },
          )}`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
}

/** The bot inbox's row: only while something waits on the user. */
export function CrewInboxRow({
  count,
  kinds,
  presence,
  onPresenceEnd,
}: {
  count: number;
  kinds: InboxKinds;
  presence?: MatterPresencePhase;
  onPresenceEnd?: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const summaryOf = useInboxSummary();
  const active = useLocation({ select: ({ pathname }) => pathname === "/bots/inbox" });
  const summary = summaryOf(kinds);
  const leaving = presence === "exit";
  return (
    <li
      ref={(element) =>
        attachSidebarRowMotion(element, presence, "mcb-row-open", "mcb-row-close", onPresenceEnd)
      }
      className="mcb-item"
      data-presence={presence && presence !== "steady" ? presence : undefined}
      inert={leaving || undefined}
      onAnimationEnd={(event) => {
        if (
          event.target === event.currentTarget &&
          (presence === "enter" || presence === "exit") &&
          event.animationName === (presence === "enter" ? "mcb-row-open" : "mcb-row-close")
        ) {
          onPresenceEnd?.(presence);
        }
      }}
    >
      <div className="mcb-clip">
        <Link
          to="/bots/inbox"
          className="mcb-row"
          aria-current={active ? "page" : undefined}
          aria-label={[gt`Needs you`, summary].filter(Boolean).join(", ")}
          data-matter-bot-inbox=""
        >
          <span className="mcb-tile" data-tone="needs" aria-hidden>
            <BotInboxGlyph />
          </span>
          <span className="mcb-txt">
            <span className="mcb-l1">
              <span className="mcb-n">{gt`Needs you`}</span>
              <span className="mcb-st" aria-hidden>
                <MatterLiveText
                  className="mcb-count"
                  text={count > 99 ? "99+" : String(count)}
                  hold={leaving}
                />
              </span>
            </span>
            <span className="mcb-l2">
              <MatterLiveText text={summary} hold={leaving} />
            </span>
          </span>
        </Link>
      </div>
    </li>
  );
}

const RAIL_FACES = 5;
/** On a short window the rail keeps three faces, so Settings never clips. */
const RAIL_FACES_SHORT = 3;

/** The slots Crew's faces take on the closed sidebar's rail, its "+N" included. */
export function crewRailSlots(rowCount: number, short: boolean): number {
  const cap = short ? RAIL_FACES_SHORT : RAIL_FACES;
  return rowCount > cap ? cap + 1 : rowCount;
}

function RailFace({
  row,
  writable,
  setPinned,
  digest,
  multiHost,
  presence,
  onPresenceEnd,
}: {
  row: CrewRow;
  writable: ReadonlySet<string>;
  setPinned: (key: string, pinned: boolean) => void;
  digest: BotDigest;
  multiHost: boolean;
  presence: MatterPresencePhase;
  onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const lineOf = useCrewLine(multiHost);
  const { active, link, showMenu, shownSite } = useCrewBotNav(row, writable, setPinned);
  const words = crewLineWords(lineOf(row, digest, shownSite));
  const leaving = presence === "exit";
  return (
    <MatterTip label={[row.displayName, ...words].join(" · ")} side="right">
      <Link
        {...link}
        ref={(element) =>
          attachPresenceMotion(
            element,
            presence === "enter" ? "open" : presence === "exit" ? "close" : null,
            presence === "enter" ? "mcb-rail-open" : "mcb-rail-close",
            presence === "enter" || presence === "exit" ? () => onPresenceEnd(presence) : undefined,
          )
        }
        className="msr-i mcb-rail-face"
        data-presence={presence === "steady" ? undefined : presence}
        inert={leaving || undefined}
        aria-current={active ? "page" : undefined}
        aria-label={[row.displayName, ...words].join(", ")}
        onAnimationEnd={(event) => {
          if (event.target !== event.currentTarget || presence === "steady") return;
          const expected = presence === "enter" ? "mcb-rail-open" : "mcb-rail-close";
          if (event.animationName === expected) onPresenceEnd(presence);
        }}
        onContextMenu={(event) => void showMenu(event)}
        onKeyDown={openContextMenuFromKeyboard}
      >
        <CrewFace
          row={row}
          digest={digest}
          size={22}
          rail
          hold={leaving}
          morphId={leaving ? undefined : `bot:${row.key}`}
        />
      </Link>
    </MatterTip>
  );
}

/** The closed sidebar's bots: the first few faces in Crew's order, then a count that opens it. */
export function CrewRailFaces({
  rows,
  loaded = true,
  writable,
  setPinned,
  onMore,
}: {
  rows: readonly CrewRow[];
  /** Wait for the first roster snapshot so initial faces settle without animating on load. */
  loaded?: boolean;
  writable: ReadonlySet<string>;
  setPinned: (key: string, pinned: boolean) => void;
  onMore: () => void;
}) {
  if (!loaded && rows.length === 0) return null;
  return (
    <CrewRailFacesList rows={rows} writable={writable} setPinned={setPinned} onMore={onMore} />
  );
}

function CrewRailFacesList({
  rows,
  writable,
  setPinned,
  onMore,
}: {
  rows: readonly CrewRow[];
  writable: ReadonlySet<string>;
  setPinned: (key: string, pinned: boolean) => void;
  onMore: () => void;
}) {
  const gt = useGT();
  const digestOf = useBotDigests();
  const short = useMediaQuery("(max-height: 640px)");
  const multiHost = crewSpansComputers(rows);
  const shown = rows.slice(0, short ? RAIL_FACES_SHORT : RAIL_FACES);
  const rest = rows.length - shown.length;
  const sepPresence = useMatterPresence(rows.length > 0 ? ["sep"] : [], (key) => key);
  const facePresence = useMatterPresence(shown, (row) => row.key);
  const morePresence = useMatterPresence(rest > 0 ? [rest] : [], () => "more");
  if (
    sepPresence.entries.length === 0 &&
    facePresence.entries.length === 0 &&
    morePresence.entries.length === 0
  ) {
    return null;
  }
  return (
    <>
      {sepPresence.entries.map((entry) => (
        <span
          key={entry.key}
          ref={(element) =>
            attachPresenceMotion(
              element,
              entry.phase === "enter" ? "open" : entry.phase === "exit" ? "close" : null,
              entry.phase === "enter" ? "mcb-rail-sep-in" : "mcb-rail-sep-out",
              entry.phase === "enter" || entry.phase === "exit"
                ? () =>
                    entry.phase === "exit"
                      ? sepPresence.exited(entry.key)
                      : sepPresence.entered(entry.key)
                : undefined,
            )
          }
          className="msr-sep mcb-rail-sep"
          data-presence={entry.phase === "steady" ? undefined : entry.phase}
          onAnimationEnd={(event) => {
            if (event.target !== event.currentTarget || entry.phase === "steady") return;
            const expected = entry.phase === "enter" ? "mcb-rail-sep-in" : "mcb-rail-sep-out";
            if (event.animationName !== expected) return;
            if (entry.phase === "exit") sepPresence.exited(entry.key);
            else sepPresence.entered(entry.key);
          }}
          aria-hidden
        />
      ))}
      {facePresence.entries.map((entry) => (
        <RailFace
          key={entry.key}
          row={entry.item}
          writable={writable}
          setPinned={setPinned}
          digest={digestOf(entry.item)}
          multiHost={multiHost}
          presence={entry.phase}
          onPresenceEnd={(phase) =>
            phase === "exit" ? facePresence.exited(entry.key) : facePresence.entered(entry.key)
          }
        />
      ))}
      {morePresence.entries.map((entry) => {
        const leaving = entry.phase === "exit";
        return (
          <MatterTip key={entry.key} label={gt`All bots`} side="right">
            <button
              type="button"
              ref={(element) =>
                attachPresenceMotion(
                  element,
                  entry.phase === "enter" ? "open" : entry.phase === "exit" ? "close" : null,
                  entry.phase === "enter" ? "mcb-rail-open" : "mcb-rail-close",
                  entry.phase === "enter" || entry.phase === "exit"
                    ? () =>
                        entry.phase === "exit"
                          ? morePresence.exited(entry.key)
                          : morePresence.entered(entry.key)
                    : undefined,
                )
              }
              className="msr-i mcb-rail-more"
              data-presence={entry.phase === "steady" ? undefined : entry.phase}
              inert={leaving || undefined}
              aria-label={gt`${{ count: entry.item }} more bots`}
              onAnimationEnd={(event) => {
                if (event.target !== event.currentTarget || entry.phase === "steady") return;
                const expected = entry.phase === "enter" ? "mcb-rail-open" : "mcb-rail-close";
                if (event.animationName !== expected) return;
                if (entry.phase === "exit") morePresence.exited(entry.key);
                else morePresence.entered(entry.key);
              }}
              onClick={onMore}
            >
              <MatterLiveText text={`+${entry.item}`} hold={entry.phase === "exit"} />
            </button>
          </MatterTip>
        );
      })}
    </>
  );
}
