import { useAtomValue } from "@effect/atom-react";
import {
  GUEST_LINK_LASTS,
  guestLinkEndsText,
  guestLinkHideEarlierAbout,
  guestLinkHideEarlierLabel,
  guestLinkHideEarlierNote,
  guestLinkKindText,
  guestLinkLastsLabel,
  guestLinkNote,
} from "@t3tools/client-runtime/matter/guest-link-end";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { canShareWithGuest } from "@t3tools/client-runtime/state/guest-share";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  GUEST_SHARE_DEFAULT_DAYS,
  type GuestShareAccess,
  type GuestShareDays,
  type ThreadGuestShare,
} from "@t3tools/contracts/guestShare";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-i18n";
import { useState } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, View } from "nitro-ui-renderer";

import { hasCloudPublicConfig } from "../../cloud/config.ts";
import { m as mNow, useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment } from "../../state/server.ts";
import { environmentServerConfigsAtom } from "../../state/threadList.ts";
import { environmentThreadDetails } from "../../state/threads.ts";
import { Switch } from "../settings/controls.tsx";
import { useDeadlinePassed } from "../../lib/useDeadlinePassed.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { SegmentedControl } from "../../ui/SegmentedControl.tsx";
import { useTheme } from "../../ui/theme.ts";
import { chooseOption, copyText, shareUrl, showAlert } from "../../ui/uikit.ts";

const PENDING_MESSAGES_NOTICE = msg(
  "Send or dismiss pending guest messages in the thread before creating a new link.",
);
const COPY_FEEDBACK_MS = 1200;

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "created"; readonly url: string; readonly share: ThreadGuestShare }
  | { readonly status: "failed"; readonly message: string };

/** apps/mobile's useCanShareWithGuest: may create links here, with the Guest links beta on. Guests arrive through Connect. */
export function useCanShareWithGuest(environmentId: EnvironmentId): boolean {
  const permitted = useAtomValue(serverEnvironment.createGuestShare.permissionAtom(environmentId));
  return useAtomValue(environmentServerConfigsAtom, (configs) =>
    canShareWithGuest(hasCloudPublicConfig && permitted, configs.get(environmentId)),
  );
}

/** apps/mobile's ThreadGuestShareSheet: a one-time guest link for the thread. */
export function ThreadGuestShareScreen() {
  const theme = useTheme();
  const m = useMessages();
  const params = useRoute().params as DetailRoutes["ThreadGuestShare"];
  const { environmentId, threadId } = params;
  const [threadRef] = useState<ScopedThreadRef>(() => ({ environmentId, threadId }));
  // Read the share as the detail has it; from the thread list the detail loads only now.
  // Only the share, not the whole thread: a running agent changes the thread many times a second.
  const guestShare = useAtomValue(
    environmentThreadDetails.threadAtom(threadRef),
    (thread) => thread?.projection.thread.guestShare ?? null,
  );
  const threadLoaded = useAtomValue(
    environmentThreadDetails.threadAtom(threadRef),
    (thread) => thread !== null,
  );
  const threadDeleted = useAtomValue(
    environmentThreadDetails.statusAtom(threadRef),
    (status) => status === "deleted",
  );
  const threadLoadError = useAtomValue(environmentThreadDetails.errorAtom(threadRef));
  const shareExpired = useDeadlinePassed(
    guestShare?.expiresAt ? Date.parse(guestShare.expiresAt) : null,
  );
  const activeShare = shareExpired ? null : guestShare;
  const hasPendingMessages =
    guestShare?.messages.some((message) => message.status === "pending") ?? false;
  // A full-access guest runs the agent, so the server also asks operate of whoever grants it.
  const canGrantFull = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(environmentId, { threadId, access: "full" }),
  );
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const [chosenAccess, setAccess] = useState<GuestShareAccess>("view");
  const access: GuestShareAccess = canGrantFull ? chosenAccess : "view";
  const [lasts, setLasts] = useState<GuestShareDays | null>(GUEST_SHARE_DEFAULT_DAYS);
  const [hideEarlier, setHideEarlier] = useState(false);
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(environmentId, { threadId, access }),
  );
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  const copyEnded = useDeadlinePassed(copiedAt === null ? null : copiedAt + COPY_FEEDBACK_MS);
  const copied = copiedAt !== null && !copyEnded;
  const creating = state.status === "creating";
  const createdAtMs = state.status === "created" ? Date.parse(state.share.createdAt) : null;
  const threadMovedOn = useAtomValue(
    environmentThreadDetails.threadAtom(threadRef),
    (thread) =>
      thread !== null &&
      createdAtMs !== null &&
      DateTime.toEpochMillis(thread.projection.thread.updatedAt) >= createdAtMs,
  );

  const create = async () => {
    if (hasPendingMessages) {
      void showAlert(m(msg("Guest messages are waiting")), m(PENDING_MESSAGES_NOTICE));
      return;
    }
    setState({ status: "creating" });
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.createGuestShare,
      {
        environmentId,
        input: { threadId, access, expiresInDays: lasts, ...(hideEarlier ? { hideEarlier } : {}) },
      },
      { reportFailure: false },
    );
    if (result._tag === "Success") {
      setState({ status: "created", url: result.value.url, share: result.value.share });
      return;
    }
    if (isAtomCommandInterrupted(result)) {
      setState({ status: "idle" });
      return;
    }
    const error = squashAtomCommandFailure(result);
    setState({
      status: "failed",
      message: errorDisplayMessage(error, mNow) ?? mNow(msg("Could not create a guest link.")),
    });
  };

  const lastsTitle = m(
    msg({ context: "how long a guest link works, before a choice like 7 days" })`Link lasts`,
  );
  const pickLasts = async () => {
    const index = await chooseOption(
      lastsTitle,
      GUEST_LINK_LASTS.map((days) => ({
        title: guestLinkLastsLabel(days, m),
        selected: days === lasts,
      })),
    );
    const picked = GUEST_LINK_LASTS[index];
    if (picked !== undefined) setLasts(picked);
  };

  const createdExpired = useDeadlinePassed(
    state.status === "created" && state.share.expiresAt !== null
      ? Date.parse(state.share.expiresAt)
      : null,
  );
  // A link stays shown until the thread moves on past it, stops sharing, or replaces it.
  const createdLink =
    state.status === "created" &&
    !createdExpired &&
    !threadDeleted &&
<<<<<<< refs/up/ours
    (thread === null ||
      DateTime.toEpochMillis(thread.projection.thread.updatedAt) <
        Date.parse(state.share.createdAt) ||
      activeShare?.id === state.share.id)
||||||| refs/up/base
    (thread === null ||
      DateTime.toEpochMillis(thread.projection.thread.updatedAt) <
        Date.parse(state.share.createdAt) ||
      (activeShare?.id === state.share.id && activeShare.guestName === null))
=======
    (!threadMovedOn || (activeShare?.id === state.share.id && activeShare.guestName === null))
>>>>>>> refs/up/theirs
      ? state
      : null;

  return (
    <View layout={{ flex: 1 }} style={{ background: theme.screen }}>
      <ScrollPage gap={20} paddingTop={16} paddingBottom={24} paddingHorizontal={20}>
        {createdLink !== null ? (
          <>
            <View key="link" layout={{ gap: 8 }}>
              <View
                layout={{ padding: 14, borderWidth: 1 }}
                style={{
                  background: theme.inputBackground,
                  borderColor: theme.inputBorder,
                  cornerRadius: 16,
                }}
              >
                <Text fontSize={14} color={theme.foreground} numberOfLines={3}>
                  {createdLink.url}
                </Text>
              </View>
              <Text fontSize={12} color={theme.muted} layout={{ paddingLeft: 4 }}>
                {guestLinkNote(
                  m,
                  createdLink.share.access === "full",
                  createdLink.share.expiresAt !== null,
                )}
                {createdLink.share.expiresAt === null
                  ? ""
                  : ` ${guestLinkEndsText(createdLink.share.expiresAt, m, { withTime: true })}`}
                {createdLink.share.hidesBefore === undefined
                  ? ""
                  : ` · ${guestLinkKindText(createdLink.share, m)}`}
              </Text>
              {createdLink.share.access === undefined ? (
                <Text
                  fontSize={12}
                  color={theme.muted}
                  numberOfLines={0}
                  layout={{ paddingLeft: 4 }}
                >
                  {m(
                    msg(
                      "This machine runs an older Matter, so each message the guest sends waits for your approval.",
                    ),
                  )}
                </Text>
              ) : null}
            </View>
            <View key="actions" layout={{ flexDirection: "row", gap: 12 }}>
              <View layout={{ flex: 1 }}>
                <Button
                  label={copied ? m(msg("Copied")) : m(msg("Copy"))}
                  icon={copied ? "checkmark" : "doc.on.doc"}
                  fullWidth
                  onPress={() => {
                    copyText(createdLink.url);
                    setCopiedAt(Date.now());
                  }}
                />
              </View>
              <View layout={{ flex: 1 }}>
                <Button
                  label={m(msg("Share"))}
                  icon="square.and.arrow.up"
                  tone="primary"
                  fullWidth
                  onPress={() => shareUrl(createdLink.url)}
                />
              </View>
            </View>
          </>
        ) : (
          <>
            <View key="about" layout={{ flexDirection: "row", gap: 12 }}>
              <View
                layout={{
                  width: 40,
                  height: 40,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 1,
                }}
                style={{ background: theme.card, borderColor: theme.border, cornerRadius: 20 }}
              >
                <Icon name="person.badge.plus" size={18} color={theme.foreground} />
              </View>
              <Text fontSize={14} color={theme.secondary} numberOfLines={0} layout={{ flex: 1 }}>
                {hideEarlier
                  ? guestLinkHideEarlierAbout(m)
                  : m(
                      msg(
                        "Anyone with the link sees the thread as you do, including command output and reasoning. Stop sharing anytime.",
                      ),
                    )}
              </Text>
            </View>
            <View key="access" layout={{ gap: 8 }}>
              <SegmentedControl
                options={[
                  {
                    value: "view" as const,
                    label: m(msg({ context: "guest link access level" })`Can view`),
                  },
                  ...(canGrantFull
                    ? [
                        {
                          value: "full" as const,
                          label: m(msg({ context: "guest link access level" })`Full access`),
                        },
                      ]
                    : []),
                ]}
                selected={access}
                onSelect={(value) => {
                  if (!creating) setAccess(value);
                }}
              />
              <Text fontSize={12} color={theme.muted} numberOfLines={0} layout={{ paddingLeft: 4 }}>
                {access === "full"
                  ? m(
                      msg(
                        "Sends messages to the agent, stops turns, and answers questions and approvals.",
                      ),
                    )
                  : m(msg("Watches the thread live without signing in. Cannot send messages."))}
              </Text>
            </View>
            <View key="earlier" layout={{ gap: 8 }}>
              <View
                layout={{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 4 }}
              >
                <Text fontSize={14} color={theme.foreground} layout={{ flex: 1 }}>
                  {guestLinkHideEarlierLabel(m)}
                </Text>
                <Switch value={hideEarlier} disabled={creating} onChange={setHideEarlier} />
              </View>
              <Text fontSize={12} color={theme.muted} numberOfLines={0} layout={{ paddingLeft: 4 }}>
                {guestLinkHideEarlierNote(m)}
              </Text>
            </View>
            <View
              key="lasts"
              layout={{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 4 }}
            >
              <Text fontSize={14} color={theme.foreground} layout={{ flex: 1 }}>
                {lastsTitle}
              </Text>
              <Button
                label={guestLinkLastsLabel(lasts, m)}
                tone="secondary"
                compact
                disabled={creating}
                onPress={() => void pickLasts()}
              />
            </View>
            <View key="status" layout={{ gap: 6 }}>
              <Text
                fontSize={14}
                color={threadLoaded ? theme.foreground : theme.muted}
                numberOfLines={0}
              >
                {!threadLoaded
                  ? threadDeleted
                    ? m(msg("This thread was deleted."))
                    : threadLoadError !== null
                      ? threadErrorText(threadLoadError, m)
                      : m(msg("Checking for an active link…"))
                  : activeShare !== null
                    ? m(msg("A shared link is active. A new link ends the current one."))
                    : guestLinkNote(m, access === "full", lasts !== null)}
              </Text>
              {hasPendingMessages ? (
                <Text fontSize={14} color={theme.muted} numberOfLines={0}>
                  {m(PENDING_MESSAGES_NOTICE)}
                </Text>
              ) : null}
              {state.status === "failed" ? (
                <Text fontSize={14} color={theme.danger} numberOfLines={0}>
                  {state.message}
                </Text>
              ) : null}
            </View>
            <Button
              key="create"
              label={
                creating
                  ? m(msg("Creating link…"))
                  : state.status === "failed"
                    ? m(msg("Try again"))
                    : activeShare !== null
                      ? m(msg("Create new link"))
                      : m(msg("Create link"))
              }
              tone="primary"
              fullWidth
              disabled={creating || !canCreate || !threadLoaded || hasPendingMessages}
              onPress={() => void create()}
            />
          </>
        )}
      </ScrollPage>
    </View>
  );
}
