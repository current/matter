import { ThreadId, type EnvironmentId, type MatterBotInboxReply } from "@t3tools/contracts";
import { useRouter, type AnyRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleCheckIcon, ShieldQuestionIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useMatterApiConfig } from "../../../../addons/matterApi";
import { useNowMinute } from "../../../../hooks/useNowMinute";
import { getClientSettings } from "../../../../hooks/useSettings";
import { islandHandlesThreadBanners } from "../../../../island/islandNotifications";
import { onDemand, useOnceWanted } from "../../../../lib/matterOnDemand";
import { usePrimaryEnvironmentId } from "../../../../state/environments";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
  setNotificationBadge,
} from "../../../../threadNotifications";
import { toastManager } from "../../../ui/toast";
import { useMatterBotHostIds, type NativeCrewBot } from "../matterBotHosts";
import { botNotifyLevel, type BotInboxItem, useBotInbox } from "./botInbox";
import { retainBotInbox } from "./botInboxStore";
import { botInboxChatLink, botInboxItemTitle } from "./botInboxMeta";
import { matterBotBadgeBase, setMatterBotBadge } from "./matterBotBadge";
import { isMatterBotQuickChatOpen, useMatterBotQuickChatKey } from "./matterBotQuickChatStore";

const QuickChat = onDemand(() =>
  import("./MatterBotQuickChat").then((module) => module.MatterBotQuickChat),
);

/** Holds each bot computer's inbox live, notifies by each bot's setting, and hosts quick chat. */
export function MatterBotInboxHost() {
  const ids = useMatterBotHostIds();
  const quickChat = useOnceWanted(useMatterBotQuickChatKey() !== null);
  return (
    <>
      {ids.map((environmentId) => (
        <RetainInbox key={environmentId} environmentId={environmentId} />
      ))}
      {ids.length > 0 ? <BotNotifier /> : null}
      {quickChat ? <QuickChat /> : null}
    </>
  );
}

function RetainInbox({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const config = useMatterApiConfig(environmentId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the computer's inbox stream open while the app shows
  useEffect(
    () => (config ? retainBotInbox(environmentId, config) : undefined),
    [environmentId, config],
  );
  return null;
}

// A request older than this when the app opened is old news, not a notification.
const FRESH_MS = 30_000;

const replyKey = (environmentId: EnvironmentId, reply: MatterBotInboxReply) =>
  `${environmentId}:${reply.runId}`;

/** The item's chat (the bot's page, its quick chat, or the chat that asks) is in front. */
function watching(
  router: AnyRouter,
  primaryId: EnvironmentId | null,
  chat: { readonly bot: NativeCrewBot; readonly botId: string; readonly threadId: ThreadId },
) {
  if (document.visibilityState !== "visible" || !document.hasFocus()) return false;
  const { bot } = chat;
  if (isMatterBotQuickChatOpen(bot)) return true;
  const { pathname, search } = router.state.location;
  const shown = (search as { environmentId?: string }).environmentId ?? primaryId;
  if (pathname === `/bots/matter/${bot.remoteBotId}` && shown === bot.environmentId) return true;
  // A room delivery, subagent or other chat under the bot, open on its own route.
  const link = botInboxChatLink(chat);
  return (
    link.to === "/$environmentId/$threadId" && router.buildLocation(link).pathname === pathname
  );
}

function BotNotifier() {
  const gt = useGT();
  const router = useRouter();
  const primaryId = usePrimaryEnvironmentId();
  const nowMs = Date.parse(`${useNowMinute()}:00Z`);
  const inbox = useBotInbox(nowMs);
  const [openedAt] = useState(() => Date.now());
  const seen = useRef(new Set<string>());
  const primed = useRef(new Set<EnvironmentId>());
  const shown = useRef(new Map<string, Notification>());

  const awake = inbox.items.filter(
    (item) =>
      item.snoozedUntil === null &&
      botNotifyLevel(inbox.hosts, item.environmentId, item.botId) !== "off",
  );
  const badge = new Set(awake.map((item) => `${item.environmentId}\u0000${item.botId}`)).size;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the dock badge lives in the desktop shell
  useEffect(() => {
    if (setMatterBotBadge(badge)) setNotificationBadge(matterBotBadgeBase());
  }, [badge]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bots' badge shows only while the window is in the background
  useEffect(() => {
    const apply = () => setNotificationBadge(matterBotBadgeBase());
    // Desktop notification modes clear the badge on focus already (ThreadNotificationCoordinator).
    const clear = () => {
      if (!hasDesktopNotifications(getClientSettings().notificationMode)) apply();
    };
    window.addEventListener("blur", apply);
    window.addEventListener("focus", clear);
    return () => {
      window.removeEventListener("blur", apply);
      window.removeEventListener("focus", clear);
    };
  }, []);

  const present = (input: {
    readonly key: string;
    readonly kind: "input" | "completion";
    /** Matter Island announces it too: it shows a chat's requests and replies, never a bot's card. */
    readonly onIsland: boolean;
    readonly title: string;
    readonly body: string;
    readonly open: () => void;
  }) => {
    const { notificationMode: mode, inAppNotificationsEnabled } = getClientSettings();
    if (hasNotificationSound(mode))
      void playNotificationSound(input.kind, () =>
        hasNotificationSound(getClientSettings().notificationMode),
      );
    if (document.visibilityState === "visible" && document.hasFocus()) {
      if (!inAppNotificationsEnabled) return;
      const id = toastManager.add({
        type: input.kind === "completion" ? "success" : "warning",
        title: input.title,
        description: input.body,
        data: {
          hideCopyButton: true,
          leadingIcon:
            input.kind === "completion" ? (
              <CircleCheckIcon aria-hidden className="size-4 text-success-foreground" />
            ) : (
              <ShieldQuestionIcon aria-hidden className="size-4 text-warning-foreground" />
            ),
        },
        actionProps: {
          children: input.kind === "completion" ? gt`Open chat` : gt`Open`,
          onClick: () => {
            toastManager.close(id);
            input.open();
          },
        },
      });
      return;
    }
    if (
      !hasDesktopNotifications(mode) ||
      (input.onIsland && islandHandlesThreadBanners()) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notification = new Notification(input.title, {
        body: input.body,
        tag: `matter-bot:${input.key}`,
        silent: true,
      });
      shown.current.get(input.key)?.close();
      shown.current.set(input.key, notification);
      notification.addEventListener("click", () => {
        notification.close();
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        input.open();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns new inbox items and replies into OS notifications, sounds and toasts
  useEffect(() => {
    const keys = new Set(inbox.items.map((item) => item.id));
    for (const [key, notification] of shown.current) {
      if (key.startsWith("reply:") || keys.has(key)) continue;
      notification.close();
      shown.current.delete(key);
    }
    const onInbox = router.state.location.pathname === "/bots/inbox";
    const fresh = (item: BotInboxItem) =>
      item.kind === "card" || item.kind === "signin"
        ? primed.current.has(item.environmentId)
        : Date.parse(item.createdAt) >= openedAt - FRESH_MS;
    for (const item of awake) {
      if (seen.current.has(item.id)) continue;
      if (inbox.hosts.get(item.environmentId)?.status !== "ready") continue;
      seen.current.add(item.id);
      if (!fresh(item) || watching(router, primaryId, item)) continue;
      if (onInbox && document.hasFocus()) continue;
      present({
        key: item.id,
        kind: "input",
        onIsland: item.kind === "approval" || item.kind === "question",
        title: gt`${{ name: item.bot.name }} needs you`,
        body: botInboxItemTitle(item, gt),
        open: () => void router.navigate({ to: "/bots/inbox", search: { item: item.id } }),
      });
    }
    for (const [environmentId, host] of inbox.hosts) {
      if (host.status !== "ready" || !host.inbox) continue;
      const first = !primed.current.has(environmentId);
      primed.current.add(environmentId);
      for (const reply of host.inbox.replies) {
        const key = replyKey(environmentId, reply);
        if (seen.current.has(key)) continue;
        seen.current.add(key);
        if (first || Date.parse(reply.completedAt) < openedAt - FRESH_MS) continue;
        if (botNotifyLevel(inbox.hosts, environmentId, reply.botId) !== "all") continue;
        const bot = inbox.bots.find(
          (entry) =>
            entry.environmentId === environmentId &&
            entry.remoteBotId === reply.botId &&
            !entry.disconnected,
        );
        if (!bot) continue;
        const chat = { bot, botId: reply.botId, threadId: ThreadId.make(reply.threadId) };
        if (watching(router, primaryId, chat)) continue;
        present({
          key: `reply:${key}`,
          kind: "completion",
          onIsland: true,
          title: bot.name,
          body: reply.excerpt ?? gt`Replied`,
          open: () => void router.navigate(botInboxChatLink(chat)),
        });
      }
    }
  });
  return null;
}
