import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  guestLinkEndsText,
  guestLinkKindText,
} from "@t3tools/client-runtime/matter/guest-link-end";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { GuestShareId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  guestShareParticipants,
  type ThreadGuestMessage,
  type ThreadGuestShare,
} from "@t3tools/contracts/guestShare";
import * as Atom from "effect/reactivity/Atom";
import { type M, useMessages, msg, useGT } from "gt-react-native";
import { type ReactNode, useMemo, useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import * as Dialog from "../../components/ui/Dialog";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useDeadlinePassed } from "../../lib/clock";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { GUEST_PENDING_BUBBLE_CLASS_NAME, GuestMessageName } from "./guestMessageStyle";

const NO_GUEST_SHARE_ATOM = Atom.make<ThreadGuestShare | null>(null);

function guestShareAtom(ref: ScopedThreadRef) {
  let previous: ThreadGuestShare | null = null;
  return Atom.make((get) => {
    const next =
      get(environmentThreadDetails.quietThreadAtom(ref))?.projection.thread.guestShare ?? null;
    // The thread record is replaced on unrelated updates; only share changes matter here.
    if (JSON.stringify(next) !== JSON.stringify(previous)) previous = next;
    return previous;
  });
}

export function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  const shareAtom = useMemo(
    () => (threadRef === null ? NO_GUEST_SHARE_ATOM : guestShareAtom(threadRef)),
    [threadRef],
  );
  return useAtomValue(shareAtom);
}

function alertOnFailure(failureTitle: string, result: AtomCommandResult<unknown, unknown>, m: M) {
  if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
    const error = squashAtomCommandFailure(result);
    Dialog.alert(failureTitle, errorDisplayMessage(error, m) ?? m(msg("Try again.")));
  }
}

<<<<<<< refs/up/ours
export interface GuestShareSummary {
  readonly participants: ReadonlyArray<string>;
  /** What its guests may do, whether earlier messages are hidden, and when it ends. */
  readonly detail: string;
  readonly expired: boolean;
}

/** The thread's guest link in words for its owner; null without one. */
export function useGuestShareSummary(threadRef: ScopedThreadRef | null): GuestShareSummary | null {
  const m = useMessages();
||||||| refs/up/base
/**
 * Owner controls for a guest link, above the composer: who the link is for and a way to stop
 * sharing. Links are created from the thread's menu, see `ThreadGuestShareSheet`. Waiting
 * messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const m = useMessages();
  const { threadRef } = props;
=======
/** Asks, then ends the thread's guest link. */
export function useStopGuestSharing(onStopped?: (threadRef: ScopedThreadRef) => void) {
  const gt = useGT();
  const m = useMessages();
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  const stopSharing = ({ environmentId, threadId }: ScopedThreadRef, shareId: GuestShareId) =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`The guest loses access and the link stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (busy) return;
        setBusy(true);
        void closeGuestShare({ environmentId, input: { threadId, shareId } }).then((result) => {
          setBusy(false);
          if (result._tag === "Success") onStopped?.({ environmentId, threadId });
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });
  return { stopSharing, busy };
}

/**
 * Owner controls for a guest link, above the composer: who the link is for and a way to stop
 * sharing. Links are created from the thread's menu, see `ThreadGuestShareSheet`. Waiting
 * messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const { threadRef } = props;
>>>>>>> refs/up/theirs
  const gt = useGT();
  const locale = useFormattingLocale();
  const share = useThreadGuestShare(threadRef);
<<<<<<< refs/up/ours
||||||| refs/up/base
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
=======
  const { stopSharing, busy } = useStopGuestSharing();
>>>>>>> refs/up/theirs
  // The server keeps an expired link so waiting messages stay resolvable; the label flips when
  // it expires.
  const expired = useDeadlinePassed(share?.expiresAt ? Date.parse(share.expiresAt) : null);
  if (share === null) return null;
  const detail = [
    share.access === "full"
      ? gt({ context: "guest link access level" })`Full access`
      : share.access === "view"
        ? gt({ context: "guest link access level" })`Can view`
        : null,
    expired ? null : guestLinkKindText(share, m),
    share.expiresAt === null || expired ? null : guestLinkEndsText(share.expiresAt, m, { locale }),
  ];
  return {
    participants: guestShareParticipants(share),
    detail: detail.filter((part) => part !== null).join(" · "),
    expired,
  };
}

<<<<<<< refs/up/ours
/** One or two guests by name, more as the first and a count; empty before anyone joined. */
export function guestNamesText(names: ReadonlyArray<string>): string {
  return names.length > 2 ? `${names[0]} + ${names.length - 1}` : names.join(", ");
}

/** Asks, then ends the thread's guest link. */
export function useStopGuestShare(threadRef: ScopedThreadRef | null, canOperateThread: boolean) {
  const m = useMessages();
  const gt = useGT();
  const closeGuestShare = useAtomCommand(threadEnvironment.closeGuestShare, "stop guest sharing");
  const [busy, setBusy] = useState(false);
  const disabled = busy || !canOperateThread || threadRef === null;
  const stop = () =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`Guests lose access and the link stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (disabled) return;
        setBusy(true);
        void closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }).then((result) => {
          setBusy(false);
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });
  return { disabled, stop };
}

/**
 * Owner controls for a guest link, above the composer: who the link is for and a way to stop
 * sharing. Links are created from the thread's menu, see `ThreadGuestShareSheet`. Waiting
 * messages show in the feed, see `ThreadGuestPendingMessage`.
 */
export function ThreadGuestShareBar(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly canOperateThread: boolean;
}) {
  const gt = useGT();
  const share = useGuestShareSummary(props.threadRef);
  const { disabled, stop } = useStopGuestShare(props.threadRef, props.canOperateThread);
  if (!share) return null;

  const who =
    guestNamesText(share.participants) ||
    gt({ context: "thread share indicator in header" })`Shared`;
||||||| refs/up/base
  const disabled = busy || !props.canOperateThread;
  const stopSharing = () =>
    Dialog.confirm({
      title: gt`Stop sharing?`,
      message: gt`The guest loses access and the link stops working.`,
      confirmText: gt`Stop sharing`,
      destructive: true,
      onConfirm: () => {
        if (disabled) return;
        setBusy(true);
        void closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        }).then((result) => {
          setBusy(false);
          alertOnFailure(gt`Could not stop sharing`, result, m);
        });
      },
    });

=======
>>>>>>> refs/up/theirs
  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <SymbolView name="person.2" size={12} tintColorClassName="accent-foreground-muted" />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
        {[share.expired ? gt`Guest link expired` : who, share.detail].filter(Boolean).join(" · ")}
      </Text>
<<<<<<< refs/up/ours
      <Button label={gt`Stop sharing`} tone="text" disabled={disabled} onPress={stop} />
||||||| refs/up/base
      <Button label={gt`Stop sharing`} tone="text" disabled={disabled} onPress={stopSharing} />
=======
      <Button
        label={gt`Stop sharing`}
        tone="text"
        disabled={busy || !props.canOperateThread}
        onPress={() => stopSharing(threadRef, share.id)}
      />
>>>>>>> refs/up/theirs
    </View>
  );
}

/**
 * One guest message waiting at the end of the feed until the owner sends or dismisses it. Sent
 * ones then show in the feed as user messages with the guest's name.
 */
export function ThreadGuestPendingMessage(props: {
  readonly threadRef: ScopedThreadRef;
  readonly guestName: string;
  readonly message: ThreadGuestMessage;
  readonly bubbleMaxWidth: number | `${number}%`;
  /** The feed's own attachment rendering, so the owner sees the files before Send. */
  readonly renderAttachments: (attachments: ReadonlyArray<ChatAttachment>) => ReactNode;
}) {
  const m = useMessages();
  const { threadRef, guestName, message } = props;
  const senderName = message.guestName ?? guestName;
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useAtomCommand(
    threadEnvironment.resolveGuestMessage,
    "resolve guest message",
  );
  // One request at a time: a second tap while the first is in flight would double-send.
  const [busy, setBusy] = useState(false);

  const resolve = async (decision: "send" | "dismiss") => {
    if (busy) return;
    setBusy(true);
    const result = await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        guestMessageId: message.id,
        decision,
        creationSource: "mobile",
      },
    });
    setBusy(false);
    alertOnFailure(
      decision === "send" ? gt`Could not send guest message` : gt`Could not dismiss guest message`,
      result,
      m,
    );
  };

  return (
    <View className="items-end pb-5">
      <GuestMessageName name={senderName} />
      <View className={GUEST_PENDING_BUBBLE_CLASS_NAME} style={{ maxWidth: props.bubbleMaxWidth }}>
        {message.text ? (
          <Text selectable className="text-base text-foreground">
            {message.text}
          </Text>
        ) : null}
        {props.renderAttachments(message.attachments ?? [])}
      </View>
      {canOperate ? (
        <View className="mt-1.5 flex-row gap-2">
          <Button
            label={gt`Dismiss`}
            tone="secondary"
            accessibilityLabel={gt`Dismiss message from ${{ guestName: senderName }}`}
            disabled={busy}
            onPress={() => void resolve("dismiss")}
          />
          <Button
            label={gt({ context: "verb, button" })`Send`}
            tone="primary"
            accessibilityLabel={gt`Send message from ${{ guestName: senderName }}`}
            disabled={busy}
            onPress={() => void resolve("send")}
          />
        </View>
      ) : null}
    </View>
  );
}
