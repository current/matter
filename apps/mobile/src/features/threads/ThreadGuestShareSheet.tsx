import { useAtomValue } from "@effect/atom-react";
import { useNavigation, usePreventRemove, type StaticScreenProps } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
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
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadErrorText } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  GUEST_SHARE_DEFAULT_DAYS,
  GuestShareCreateError,
  type GuestShareAccess,
  type GuestShareDays,
  type ThreadGuestShare,
} from "@t3tools/contracts/guestShare";
import { msg, T, useGT, useMessages } from "gt-react-native";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { type ComponentType, type ReactNode, useMemo, useState } from "react";
import { Platform, ScrollView, Share, View, type ColorValue } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useDeadlinePassed } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { serverEnvironment } from "../../state/server";
import { environmentThreadDetails } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadGuestShare } from "./ThreadGuestShareBar";

const TITLE = msg("Share with guest");
const COPY_FEEDBACK_DURATION_MS = 1200;
const PENDING_MESSAGES_NOTICE = msg(
  "Send or dismiss pending guest messages in the thread before creating a new link.",
);

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "creating" }
  | { readonly status: "created"; readonly url: string; readonly share: ThreadGuestShare }
  | { readonly status: "failed"; readonly message: string };

const isGuestShareCreateError = Schema.is(GuestShareCreateError);

type GuestShareTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };

export type ThreadGuestShareSheetProps = StaticScreenProps<GuestShareTarget>;

export interface GuestLinkLastsPickerProps {
  readonly title: string;
  readonly value: GuestShareDays | null;
  readonly onSelect: (days: GuestShareDays | null) => void;
}

export function ThreadGuestShareSheet({
  route,
  lead,
  ground,
  LastsPicker,
}: ThreadGuestShareSheetProps & {
  /**
   * Stands over the form for a new link, but not over a link just made. With a live link it says
   * that a new one ends it, so the form doesn't.
   */
  readonly lead?: ReactNode;
  readonly ground?: ColorValue;
  /**
   * Draws the choice of how long the link lasts. With it the button is pinned at the sheet's foot,
   * so it shows at every height, and nothing repeats over it what the form has said.
   */
  readonly LastsPicker?: ComponentType<GuestLinkLastsPickerProps>;
}) {
  const pinned = LastsPicker !== undefined;
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { environmentId, threadId } = route.params;
  const threadRef = useMemo(
    () => scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const guestShare = useThreadGuestShare(threadRef);
  const shareExpired = useDeadlinePassed(
    guestShare?.expiresAt ? Date.parse(guestShare.expiresAt) : null,
  );
  const activeShare = shareExpired ? null : guestShare;
  const hasPendingMessages =
    guestShare?.messages.some((message) => message.status === "pending") ?? false;
  // From the thread list the detail loads only now; until it does, an active link is unknown and a
  // new link would end it without the warning.
  const thread = useAtomValue(environmentThreadDetails.threadAtom(threadRef));
  const threadLoaded = thread !== null;
  const threadDeleted = useAtomValue(
    environmentThreadDetails.statusAtom(threadRef),
    (status) => status === "deleted",
  );
  const threadLoadError = useAtomValue(environmentThreadDetails.errorAtom(threadRef));
  // A full-access guest runs the agent, so the server also asks operate of whoever grants it.
  const canGrantFull = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(environmentId, { threadId, access: "full" }),
  );
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const [chosenAccess, setAccess] = useState<GuestShareAccess | null>(null);
  // Until one is picked it is the live link's own, which may load after the sheet has opened.
  const startAccess = activeShare?.access === "full" ? "full" : "view";
  const access: GuestShareAccess = canGrantFull ? (chosenAccess ?? startAccess) : "view";
  const [lasts, setLasts] = useState<GuestShareDays | null>(GUEST_SHARE_DEFAULT_DAYS);
  const [hideEarlier, setHideEarlier] = useState(false);
  const canCreate = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(environmentId, { threadId, access }),
  );
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const copyFeedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !copyFeedbackEnded;
  const creating = state.status === "creating";
  const close = () => navigation.goBack();
  // The link is shown only once, so any dismiss mid-request (swipe, header, Android back) would lose it.
  usePreventRemove(creating, () => {});

  const create = async () => {
    if (hasPendingMessages) {
      Dialog.alert(gt`Guest messages are waiting`, m(PENDING_MESSAGES_NOTICE));
      return;
    }
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId,
      input: { threadId, access, expiresInDays: lasts, ...(hideEarlier ? { hideEarlier } : {}) },
    });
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
      message:
        isGuestShareCreateError(error) && error.reason === "disabled"
          ? // The switch is in the machine's own Settings. This app has none.
            gt`Guest links are off. Turn them on in Settings → Advanced → Labs on the machine that runs this thread.`
          : (errorDisplayMessage(error, m) ?? gt`Could not create a guest link.`),
    });
  };

  const copy = async (url: string) => {
    if (!(await tryCopyTextWithHaptic(url, { target: "guest link" }))) {
      Dialog.alert(gt`Could not copy`, gt`Try again.`);
      return;
    }
    setCopiedAtMs(Date.now());
  };

  const share = (url: string) => {
    // Android ignores `url`; iOS turns a `message` URL into plain text instead of a link preview.
    Share.share(Platform.OS === "ios" ? { url } : { message: url }).catch((cause: unknown) => {
      console.error("Failed to share guest link.", cause);
      Dialog.alert(gt`Could not share the link`, gt`Copy it instead.`);
    });
  };

  const lastsTitle = gt({
    context: "how long a guest link works, before a choice like 7 days",
  })`Link lasts`;
  const createdShareExpired = useDeadlinePassed(
    state.status === "created" && state.share.expiresAt !== null
      ? Date.parse(state.share.expiresAt)
      : null,
  );
  const createdLink =
    state.status === "created" &&
    !createdShareExpired &&
    !threadDeleted &&
    (thread === null ||
      DateTime.toEpochMillis(thread.projection.thread.updatedAt) <
        Date.parse(state.share.createdAt) ||
      activeShare?.id === state.share.id)
      ? state
      : null;

  // Over the button only while there is something to say, so a pinned foot is the button alone.
  const hasStatus = !threadLoaded || hasPendingMessages || state.status === "failed";
  const createForm = (
    <>
      <View className={pinned && !hasStatus ? "hidden" : "gap-1.5"}>
        {!threadLoaded ? (
          <Text className="text-sm text-foreground-muted">
            {threadDeleted
              ? gt`This thread was deleted.`
              : threadLoadError !== null
                ? threadErrorText(threadLoadError, m)
                : gt`Checking for an active link…`}
          </Text>
        ) : activeShare !== null && lead === undefined ? (
          <Text className="text-sm text-foreground">
            <T>A shared link is active. A new link ends the current one.</T>
          </Text>
        ) : pinned ? null : (
          <Text className="text-sm text-foreground">
            {guestLinkNote(m, access === "full", lasts !== null)}
          </Text>
        )}
        {hasPendingMessages ? (
          <Text className="text-sm text-foreground-muted">{m(PENDING_MESSAGES_NOTICE)}</Text>
        ) : null}
        {state.status === "failed" ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {state.message}
          </Text>
        ) : null}
      </View>
      <Button
        label={
          creating
            ? gt`Creating link…`
            : state.status === "failed"
              ? gt`Try again`
              : activeShare !== null
                ? gt`Create new link`
                : gt`Create link`
        }
        tone="primary"
        fullWidth
        loading={creating}
        disabled={!canCreate || !threadLoaded || hasPendingMessages}
        onPress={() => void create()}
      />
    </>
  );

  const footer = pinned && createdLink === null;
  const footRoom = Math.max(insets.bottom, 16) + 8;
  const content = (
    <ScrollView
      nestedScrollEnabled
      className="flex-1"
      contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
      contentContainerClassName="gap-5 px-5 pt-4"
      contentContainerStyle={{ paddingBottom: footer ? 20 : footRoom }}
    >
      {createdLink !== null ? (
        <>
          <View className="gap-2">
            <View className="rounded-2xl border border-input-border bg-input px-3.5 py-3">
              <Text selectable numberOfLines={3} className="text-sm text-foreground">
                {createdLink.url}
              </Text>
            </View>
            <Text className="px-1 text-xs text-foreground-muted">
              {guestLinkNote(
                m,
                createdLink.share.access === "full",
                createdLink.share.expiresAt !== null,
              )}
              {createdLink.share.expiresAt === null
                ? null
                : ` ${guestLinkEndsText(createdLink.share.expiresAt, m, { locale, withTime: true })}`}
              {createdLink.share.hidesBefore === undefined
                ? null
                : ` · ${guestLinkKindText(createdLink.share, m)}`}
            </Text>
            {createdLink.share.access === undefined ? (
              <Text className="px-1 text-xs text-foreground-muted">
                <T>
                  This machine runs an older Matter, so each message the guest sends waits for your
                  approval.
                </T>
              </Text>
            ) : null}
          </View>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Button
                label={copied ? gt`Copied` : gt`Copy`}
                icon={copied ? "checkmark" : "doc.on.doc"}
                fullWidth
                onPress={() => void copy(createdLink.url)}
              />
            </View>
            <View className="flex-1">
              <Button
                label={gt`Share`}
                icon="square.and.arrow.up"
                tone="primary"
                fullWidth
                onPress={() => share(createdLink.url)}
              />
            </View>
          </View>
        </>
      ) : (
        <>
          {lead}
          <View className="flex-row gap-3">
            <View className="size-10 items-center justify-center rounded-full border border-border bg-card">
              <SymbolView
                name="person.badge.plus"
                size={18}
                tintColorClassName="accent-foreground"
              />
            </View>
            <Text className="min-w-0 flex-1 text-sm leading-normal text-foreground-secondary">
              {hideEarlier ? (
                guestLinkHideEarlierAbout(m)
              ) : (
                <T>
                  Anyone with the link sees the thread as you do, including command output and
                  reasoning. Stop sharing anytime.
                </T>
              )}
            </Text>
          </View>
          <View className="gap-2">
            <SegmentedControl
              options={[
                {
                  value: "view" as const,
                  label: gt({ context: "guest link access level" })`Can view`,
                },
                ...(canGrantFull
                  ? [
                      {
                        value: "full" as const,
                        label: gt({ context: "guest link access level" })`Full access`,
                      },
                    ]
                  : []),
              ]}
              selected={access}
              onSelect={(value) => {
                if (!creating) setAccess(value);
              }}
            />
            <Text className="px-1 text-xs text-foreground-muted">
              {access === "full"
                ? gt`Sends messages to the agent, stops turns, and answers questions and approvals.`
                : gt`Watches the thread live without signing in. Cannot send messages.`}
            </Text>
          </View>
          <View className="gap-2">
            <View className="flex-row items-center gap-3 px-1">
              <Text className="min-w-0 flex-1 text-sm text-foreground">
                {guestLinkHideEarlierLabel(m)}
              </Text>
              <ThemedSwitch
                accessibilityLabel={guestLinkHideEarlierLabel(m)}
                accessibilityHint={guestLinkHideEarlierNote(m)}
                disabled={creating}
                value={hideEarlier}
                onValueChange={setHideEarlier}
              />
            </View>
            <Text className="px-1 text-xs text-foreground-muted">
              {guestLinkHideEarlierNote(m)}
            </Text>
          </View>
          <View className="flex-row items-center gap-3 px-1">
            <Text className="min-w-0 flex-1 text-sm text-foreground">{lastsTitle}</Text>
            {LastsPicker ? (
              <LastsPicker
                title={lastsTitle}
                value={lasts}
                onSelect={(days) => {
                  if (!creating) setLasts(days);
                }}
              />
            ) : (
              <Button
                label={guestLinkLastsLabel(lasts, m)}
                tone="secondary"
                disabled={creating}
                accessibilityLabel={`${lastsTitle}, ${guestLinkLastsLabel(lasts, m)}`}
                onPress={() =>
                  void Dialog.choose(
                    lastsTitle,
                    GUEST_LINK_LASTS.map((days) => ({
                      text: guestLinkLastsLabel(days, m),
                      onPress: () => setLasts(days),
                    })),
                  )
                }
              />
            )}
          </View>
          {pinned ? null : createForm}
        </>
      )}
    </ScrollView>
  );

  if (Platform.OS === "ios") {
    return (
      <View
        collapsable={false}
        className="flex-1 bg-sheet"
        style={ground === undefined ? undefined : { backgroundColor: ground }}
      >
        <SheetHeader
          presentation="native"
          title={m(TITLE)}
          onClose={close}
          dismissDisabled={creating}
        />
        {content}
        {footer ? (
          <View
            className="gap-2 border-t border-border px-5 pt-3"
            style={{ paddingBottom: footRoom }}
          >
            {createForm}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={m(TITLE)} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
