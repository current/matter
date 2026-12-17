import {
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
  type ClaudeCloudRemoteSession,
  type EnvironmentId,
  ProviderDriverKind,
  ThreadId,
} from "@t3tools/contracts";

import { scopedThreadKey, scopeThreadRef } from "../environment/index.ts";
import {
  cloudRunOwnerChat,
  matterCloudRunWaitsOn,
  type MatterCloudRunChatLookup,
} from "./cloudRuns.ts";
import type { MatterProjectRef, MatterThreadItem } from "./timelineFeed.ts";

/**
 * Claude Cloud sessions as Timeline chat rows. A run a listed chat launched nests under that chat
 * instead, and one brought back is its local thread now. Claude's API has no pins or read marks
 * Matter can write, so each device keeps its own (`MatterCloudChatMarks`).
 */

export type MatterCloudChatSession = Pick<
  ClaudeCloudRemoteSession,
  | "id"
  | "url"
  | "title"
  | "instanceId"
  | "state"
  | "unread"
  | "repository"
  | "branch"
  | "createdAt"
  | "updatedAt"
> & {
  readonly tracked: Pick<
    NonNullable<ClaudeCloudRemoteSession["tracked"]>,
    "sourceThreadId" | "teleportedThreadId" | "lastMessageAt" | "projectId"
  > | null;
};

const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

/** The synthetic thread id a cloud chat's row and route key carry. */
export function cloudChatThreadId(sessionId: string): ThreadId {
  return ThreadId.make(`${CLAUDE_CLOUD_THREAD_ID_PREFIX}${sessionId}`);
}

/** The session behind a cloud chat's thread id, or null for an ordinary thread. */
export function cloudChatSessionId(threadId: string): string | null {
  return threadId.startsWith(CLAUDE_CLOUD_THREAD_ID_PREFIX)
    ? threadId.slice(CLAUDE_CLOUD_THREAD_ID_PREFIX.length) || null
    : null;
}

// ── Per-device marks ───────────────────────────────────────────────────────────────────────

/** Each value is when the mark was made, or for `seen` the newest update this device showed. */
export interface MatterCloudChatMarks {
  readonly seen: Readonly<Record<string, string>>;
  readonly unread: Readonly<Record<string, string>>;
  readonly pinned: Readonly<Record<string, string>>;
}

export const MATTER_CLOUD_CHAT_MARKS_STORAGE_KEY = "mattr:cloud-chats:v1";
export const EMPTY_MATTER_CLOUD_CHAT_MARKS: MatterCloudChatMarks = {
  seen: {},
  unread: {},
  pinned: {},
};
const MARKS_KEPT = 500;

function parseRecord(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null) return {};
  const record: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") record[key] = entry;
  }
  return record;
}

export function parseMatterCloudChatMarks(value: unknown): MatterCloudChatMarks {
  if (typeof value !== "object" || value === null) return EMPTY_MATTER_CLOUD_CHAT_MARKS;
  const raw = value as Record<string, unknown>;
  return {
    seen: parseRecord(raw.seen),
    unread: parseRecord(raw.unread),
    pinned: parseRecord(raw.pinned),
  };
}

/** Keeps the newest marks, so a long-lived device doesn't grow the record forever. */
function capped(record: Record<string, string>): Record<string, string> {
  const entries = Object.entries(record);
  if (entries.length <= MARKS_KEPT) return record;
  return Object.fromEntries(
    entries.sort((left, right) => right[1].localeCompare(left[1])).slice(0, MARKS_KEPT),
  );
}

function without(record: Readonly<Record<string, string>>, key: string) {
  if (!(key in record)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest;
}

/** Shown on this device up to `updatedAt`, which also clears a Mark as unread. */
export function withCloudChatSeen(
  marks: MatterCloudChatMarks,
  sessionId: string,
  updatedAt: string,
): MatterCloudChatMarks {
  const known = marks.seen[sessionId];
  if (known !== undefined && known >= updatedAt && !(sessionId in marks.unread)) return marks;
  return {
    ...marks,
    seen: capped({ ...marks.seen, [sessionId]: known && known > updatedAt ? known : updatedAt }),
    unread: without(marks.unread, sessionId),
  };
}

export function withCloudChatUnread(
  marks: MatterCloudChatMarks,
  sessionId: string,
  at: string,
): MatterCloudChatMarks {
  return { ...marks, unread: capped({ ...marks.unread, [sessionId]: at }) };
}

export function withCloudChatPinned(
  marks: MatterCloudChatMarks,
  sessionId: string,
  pinnedAt: string | null,
): MatterCloudChatMarks {
  return {
    ...marks,
    pinned:
      pinnedAt === null
        ? without(marks.pinned, sessionId)
        : capped({ ...marks.pinned, [sessionId]: pinnedAt }),
  };
}

/**
 * Bold until shown: claude.ai's own unread flag, unless this device has shown that update since;
 * or Mark as unread on this device.
 */
export function isCloudChatUnread(
  session: Pick<MatterCloudChatSession, "id" | "unread" | "updatedAt" | "state">,
  marks: MatterCloudChatMarks,
): boolean {
  if (session.id in marks.unread) return true;
  if (!session.unread || session.state === "archived") return false;
  const seen = marks.seen[session.id];
  return seen === undefined || seen < session.updatedAt;
}

// ── Projects ───────────────────────────────────────────────────────────────────────────────

/** A sidebar project with what a cloud session can be matched by. */
export interface MatterCloudChatProject extends MatterProjectRef {
  readonly projectIds: ReadonlyArray<string>;
  /** `owner/repo` of its GitHub remotes, any case. */
  readonly repositories: ReadonlyArray<string>;
}

/** The session's project: the one Matter launched it from, else the one on its repository. */
export function cloudChatProject<P extends MatterCloudChatProject>(
  session: Pick<MatterCloudChatSession, "repository" | "tracked">,
  projects: ReadonlyArray<P>,
): P | null {
  const projectId = session.tracked?.projectId ?? null;
  if (projectId !== null) {
    const launched = projects.find((project) => project.projectIds.includes(projectId));
    if (launched !== undefined) return launched;
  }
  const repository = session.repository?.toLowerCase() ?? null;
  if (repository === null) return null;
  return (
    projects.find((project) =>
      project.repositories.some((candidate) => candidate.toLowerCase() === repository),
    ) ?? null
  );
}

/** `owner/repo` from a GitHub remote URL or a repository identity's canonical key. */
export function githubRepositoryOf(value: string | null | undefined): string | null {
  if (!value) return null;
  return (
    /github\.com[/:]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(value.trim())?.[1] ??
    null
  );
}

// ── Rows ───────────────────────────────────────────────────────────────────────────────────

/**
 * The sessions that are chats of their own: not brought back into a local thread, and not a run
 * a listed chat launched, which nests under that chat as its subagent.
 */
function isTopLevelCloudChat(
  session: Pick<MatterCloudChatSession, "state" | "updatedAt" | "tracked">,
  chatFor: MatterCloudRunChatLookup,
): boolean {
  if (session.tracked?.teleportedThreadId != null) return false;
  return cloudRunOwnerChat(session, chatFor) === null;
}

/** One cloud session as a Timeline item, read the way a thread's row reads. */
function buildMatterCloudChatItem(
  session: MatterCloudChatSession,
  options: {
    readonly environmentId: EnvironmentId;
    readonly project: MatterProjectRef | null;
    /** The local project a Bring it back lands in; the launch's own project first. */
    readonly projectId?: string | null;
    readonly marks: MatterCloudChatMarks;
    readonly chatFor: MatterCloudRunChatLookup;
  },
): MatterThreadItem {
  const ref = scopeThreadRef(options.environmentId, cloudChatThreadId(session.id));
  const unread = isCloudChatUnread(session, options.marks);
  const waitsOn = matterCloudRunWaitsOn(session, options.chatFor);
  const attention: MatterThreadItem["attention"] =
    waitsOn === "user"
      ? "needs"
      : session.state === "running" || waitsOn === "agent"
        ? "running"
        : session.state === "failed" || unread
          ? "review"
          : "idle";
  const pinnedAt = options.marks.pinned[session.id] ?? null;
  return {
    key: scopedThreadKey(ref),
    ref,
    title: session.title,
    projectKey: options.project?.key ?? null,
    // A repository with no local project still names the chat's place, as its under-tray does.
    projectName: options.project?.name ?? session.repository?.split("/").pop() ?? null,
    attention,
    needsKind: attention === "needs" ? "input" : null,
    failed: session.state === "failed",
    unread,
    pinned: pinnedAt !== null && session.state !== "archived",
    pinOrderKey: null,
    settled: session.state === "archived",
    settledAt: session.state === "archived" ? session.updatedAt : null,
    snoozed: false,
    activityAt: session.updatedAt,
    // The list carries no turn start: Matter's last message to it, else the session's start.
    runningSince:
      attention === "running" ? (session.tracked?.lastMessageAt ?? session.createdAt) : null,
    waitsOnBackground: false,
    providerName: null,
    driver: CLAUDE_DRIVER,
    pullRequest: null,
    parentKey: null,
    createdAt: session.createdAt,
    branch: session.branch,
    worktreePath: null,
    botId: null,
    cloud: {
      sessionId: session.id,
      instanceId: session.instanceId,
      url: session.url,
      state: session.state,
      projectId: session.tracked?.projectId ?? options.projectId ?? null,
    },
  };
}

/** Every cloud session that is a chat of its own, as Timeline items. */
export function buildMatterCloudChatItems<P extends MatterCloudChatProject>(
  sessions: ReadonlyArray<MatterCloudChatSession> | null,
  options: {
    readonly environmentId: EnvironmentId | null;
    readonly projects: ReadonlyArray<P>;
    readonly marks: MatterCloudChatMarks;
    readonly chatFor: MatterCloudRunChatLookup;
  },
): ReadonlyArray<MatterThreadItem> {
  const environmentId = options.environmentId;
  if (sessions === null || environmentId === null) return [];
  return sessions
    .filter((session) => isTopLevelCloudChat(session, options.chatFor))
    .map((session) => {
      const project = cloudChatProject(session, options.projects);
      return buildMatterCloudChatItem(session, {
        environmentId,
        project,
        projectId: project?.projectIds[0] ?? null,
        marks: options.marks,
        chatFor: options.chatFor,
      });
    });
}

/** What a cloud chat's row menu offers, by the session's state. Absent, never disabled. */
export interface MatterCloudChatActions {
  readonly stop: boolean;
  readonly bringBack: boolean;
  readonly archive: boolean;
  readonly unarchive: boolean;
}

export function matterCloudChatActions(
  state: MatterCloudChatSession["state"],
): MatterCloudChatActions {
  return {
    stop: state === "running" || state === "needs_input",
    bringBack: state !== "archived",
    archive: state !== "archived",
    unarchive: state === "archived",
  };
}
