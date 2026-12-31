import { primaryUsageMeterWindows } from "@t3tools/client-runtime/matter/limit-band";
import {
  buildTimelineSections,
  type MatterThreadItem,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { defaultInstanceIdForDriver } from "@t3tools/contracts/providerInstance";
import type { ServerProviderUsageWindow } from "@t3tools/contracts/providerUsageLimits";
import {
  collectLimitAccounts,
  remainingPercent,
  type LimitAccount,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import { msg, part, plural } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import { type MessageResolver } from "../../../../i18n/messages";
import { chatEntries } from "../chats/chatsTimeline";
import type { ChatPreviewShell, LatestReply } from "../drawer/chatPreview";
import { chatPreviewText } from "../drawer/chatPreviewText";
import { projectTile, type TileProject } from "../drawer/projectTile";

/** Bumped only when the native side must read a new shape. */
export const WIDGET_SNAPSHOT_VERSION = 1;
const ACTIVITY_ROWS = 6;

export type WidgetChatState =
  | "needs"
  | "failed"
  | "running"
  | "quiet"
  | "waiting"
  | "unread"
  | "idle";

export interface WidgetChatRow {
  readonly id: string;
  readonly title: string;
  readonly provider: string;
  readonly project: string | null;
  readonly tile: { readonly symbol: string; readonly tint: string };
  readonly state: WidgetChatState;
  readonly line: string | null;
  readonly at: number;
  readonly url: string;
  /** An Orchestrate chat, marked after its title. */
  readonly orchestrator?: boolean;
}

export interface WidgetUsageAccount {
  readonly id: string;
  readonly name: string;
  readonly driver: string;
  readonly left: number;
  readonly window: string;
  readonly resetsAt: number | null;
}

export interface WidgetSnapshot {
  readonly v: typeof WIDGET_SNAPSHOT_VERSION;
  readonly updatedAt: number;
  readonly text: {
    readonly needsYou: string;
    readonly working: string;
    readonly done: string;
    readonly noChats: string;
    readonly allClear: string;
    readonly usageLeft: string;
    readonly noUsage: string;
    readonly openMatter: string;
    readonly left: string;
  };
  readonly activity: {
    readonly needsYouCount: number;
    readonly workingCount: number;
    readonly rows: ReadonlyArray<WidgetChatRow>;
  };
  readonly usage: {
    readonly machine: string | null;
    readonly url: string;
    readonly accounts: ReadonlyArray<WidgetUsageAccount>;
  };
}

/** What a project tile needs, by scoped project key. */
export type WidgetProjects = ReadonlyMap<string, TileProject>;

/** The in-app path that opens a chat, as notifications and the linking config spell it. */
export function chatLinkPath(ref: ScopedThreadRef): string {
  return `threads/${ref.environmentId}/${ref.threadId}`;
}

/** The in-app path of the Usage page, which the classic interface also opens. */
export const USAGE_LINK_PATH = "settings/usage";

function widgetText(resolve: MessageResolver): WidgetSnapshot["text"] {
  return {
    needsYou: resolve(msg({ context: "chat state" })`Needs you`),
    working: resolve(msg({ context: "agent work status" })`Working`),
    done: resolve(msg({ context: "agent work status" })`Done`),
    noChats: resolve(msg`No chats yet`),
    allClear: resolve(msg`Nothing needs you`),
    usageLeft: resolve(msg`Usage left`),
    noUsage: resolve(msg`No usage limits`),
    openMatter: resolve(msg`Open ${{ app: "Matter" }}`),
    left: resolve(msg({ context: "follows a bold percentage, as in 40% left" })`left`),
  };
}

const runStart = (item: MatterThreadItem) => {
  const at = Date.parse(item.runningSince ?? item.activityAt);
  return Number.isFinite(at) ? at : 0;
};
const activityMs = (item: MatterThreadItem) => {
  const at = Date.parse(item.activityAt);
  return Number.isFinite(at) ? at : 0;
};

/**
 * The Timeline sidebar's rows shrunk to a widget: everything waiting on you in the Needs you
 * order, then what runs (latest start first), then the newest of the rest. Subagents stay under
 * their chat, and snoozed and archived chats stay out, as in the sidebar.
 */
export function buildWidgetActivity(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly shells?: ReadonlyMap<string, ChatPreviewShell>;
  readonly replies?: ReadonlyMap<string, LatestReply>;
  /** Since when a running chat has sent nothing, once that is long enough to say so. */
  readonly quietSince?: ReadonlyMap<string, string>;
  readonly projects?: WidgetProjects;
  readonly chatUrl: (ref: ScopedThreadRef) => string;
  readonly resolve?: MessageResolver;
}): WidgetSnapshot["activity"] {
  const resolve = input.resolve ?? m;
  const { waitingParents, entryFor } = chatEntries(input.items, input.nowMs, {
    shells: input.shells,
    replies: input.replies,
    quietSince: input.quietSince,
  });
  const sections = buildTimelineSections(
    input.items.filter((item) => item.parentKey === null),
    {
      nowMs: input.nowMs,
      sort: "updated",
      projectFilter: null,
      filter: "all",
      needsChildParents: waitingParents,
    },
  );
  const needs = sections.find((section) => section.kind === "needs")?.items ?? [];
  const rest = sections
    .filter(
      (section) =>
        section.kind !== "needs" && section.kind !== "snoozed" && section.kind !== "settled",
    )
    .flatMap((section) => section.items);
  const running = rest
    .filter((item) => item.attention === "running")
    .sort((left, right) => runStart(right) - runStart(left));
  const others = rest
    .filter((item) => item.attention !== "running")
    .sort((left, right) => activityMs(right) - activityMs(left));
  const rows = [...needs, ...running, ...others].slice(0, ACTIVITY_ROWS).map((item) => {
    const entry = entryFor(item, true);
    const quietSince = entry.preview.kind === "quiet" ? input.quietSince?.get(item.key) : undefined;
    const state: WidgetChatState =
      quietSince !== undefined
        ? "quiet"
        : entry.state.tone === "background"
          ? "waiting"
          : entry.state.tone === "idle"
            ? item.unread
              ? "unread"
              : "idle"
            : entry.state.tone;
    const live = state === "running" || state === "waiting";
    return {
      id: item.key,
      title: item.title,
      provider: item.providerName ?? "",
      project: item.projectName,
      tile: projectTile(
        item.projectKey === null ? undefined : input.projects?.get(item.projectKey),
      ),
      state,
      line: chatPreviewText(entry.preview, resolve),
      at:
        quietSince !== undefined
          ? Date.parse(quietSince)
          : live
            ? runStart(item)
            : activityMs(item),
      url: input.chatUrl(item.ref),
      ...(item.orchestrator === true ? { orchestrator: true } : {}),
    } satisfies WidgetChatRow;
  });
  return { needsYouCount: needs.length, workingCount: running.length, rows };
}

/** "5 hours", "Week", "Month", else the provider's own name for the window. */
export function usageWindowName(
  window: ServerProviderUsageWindow,
  resolve: MessageResolver = m,
): string {
  switch (window.kind) {
    case "session": {
      const minutes = window.windowDurationMins;
      if (minutes === undefined || minutes <= 0 || minutes % 60 !== 0) return window.label;
      const count = minutes / 60;
      return resolve(
        msg({ context: "a usage limit's window" })`${plural(
          { count },
          { one: part`${{ count }} hour`, other: part`${{ count }} hours` },
        )}`,
      );
    }
    case "weekly":
      return resolve(msg({ context: "a usage limit's window" })`Week`);
    case "monthly":
      return resolve(msg({ context: "a usage limit's window" })`Month`);
    case "other":
      return window.label;
  }
}

// Widget snapshots must not persist account emails: initials stand in for one.
function accountName(account: LimitAccount): string {
  if (account.displayName && !account.displayName.includes("@")) return account.displayName;
  const email = account.email ?? account.displayName;
  if (!email?.includes("@"))
    return resolveProviderInstanceDisplayName({
      driver: account.driver,
      instanceId: defaultInstanceIdForDriver(account.driver),
    });
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

/**
 * Each account's tightest limit, as the Mac's status bar meters show it: the account-wide window
 * with the least left (a model-only one when it has no other), accounts with the least left first.
 */
export function buildWidgetUsageAccounts(
  presentations: LimitPresentations,
  nowMs: number,
  resolve: MessageResolver = m,
): ReadonlyArray<WidgetUsageAccount> {
  return collectLimitAccounts(presentations)
    .flatMap((account): WidgetUsageAccount[] => {
      const pool = primaryUsageMeterWindows(account.driver, account.limits.windows);
      let tightest: ServerProviderUsageWindow | null = null;
      for (const window of pool) {
        if (tightest === null || remainingPercent(window) < remainingPercent(tightest)) {
          tightest = window;
        }
      }
      if (tightest === null) return [];
      const resetsAt = tightest.resetsAt === undefined ? NaN : Date.parse(tightest.resetsAt);
      return [
        {
          id: account.key,
          name: accountName(account),
          driver: account.driver,
          left: remainingPercent(tightest),
          window: usageWindowName(tightest, resolve),
          resetsAt: Number.isFinite(resetsAt) && resetsAt > nowMs ? resetsAt : null,
        },
      ];
    })
    .sort((left, right) => left.left - right.left || left.name.localeCompare(right.name));
}

/** The one connected machine's name; null with none or several, where one name would mislead. */
export function connectedMachineName(
  presentations: Iterable<{
    readonly connection: { readonly phase: string };
    readonly entry: { readonly target: { readonly label: string } };
  }>,
): string | null {
  const connected = [...presentations].filter(
    (presentation) => presentation.connection.phase === "connected",
  );
  return connected.length === 1 ? connected[0]!.entry.target.label : null;
}

export function buildWidgetSnapshot(input: {
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly nowMs: number;
  readonly shells?: ReadonlyMap<string, ChatPreviewShell>;
  readonly replies?: ReadonlyMap<string, LatestReply>;
  readonly quietSince?: ReadonlyMap<string, string>;
  readonly projects?: WidgetProjects;
  readonly presentations: LimitPresentations;
  readonly machine: string | null;
  readonly chatUrl: (ref: ScopedThreadRef) => string;
  readonly usageUrl: string;
  readonly resolve?: MessageResolver;
}): WidgetSnapshot {
  const resolve = input.resolve ?? m;
  return {
    v: WIDGET_SNAPSHOT_VERSION,
    updatedAt: input.nowMs,
    text: widgetText(resolve),
    activity: buildWidgetActivity(input),
    usage: {
      machine: input.machine,
      url: input.usageUrl,
      accounts: buildWidgetUsageAccounts(input.presentations, input.nowMs, resolve),
    },
  };
}
