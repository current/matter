import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  GUEST_LINK_LASTS,
  guestLinkEndsText,
  guestLinkHideEarlierAbout,
  guestLinkHideEarlierLabel,
  guestLinkHideEarlierNote,
  guestLinkHideEarlierRefusal,
  guestLinkKindText,
  guestLinkLastsLabel,
  guestLinkNote,
} from "@t3tools/client-runtime/matter/guest-link-end";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/shell";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentId,
  GuestMessageId,
  ProjectId,
  ThreadId,
  GuestShareId,
} from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  GUEST_SHARE_DEFAULT_DAYS,
  guestShareAccess,
  guestShareParticipants,
  type GuestShareAccess,
  type GuestShareDays,
  type ThreadGuestShare,
} from "@t3tools/contracts/guestShare";
import { isRelayUrlMismatch, relayUrlHost } from "@t3tools/shared/relayUrl";
import { msg, T, useGT, useMessages, plural, part, Var } from "gt-react";
import { CheckIcon, CopyIcon, UserIcon } from "lucide-react";
import { useState } from "react";
import * as Atom from "effect/reactivity/Atom";

import { useCloudLinkState } from "~/cloud/cloudLinkState";
import { readLinkState } from "~/cloud/linkEnvironmentAtoms";
import { resolveCloudPublicConfig } from "~/cloud/publicConfig";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { canMoveThreadsAtom, threadHandoffEnvironment } from "~/state/threadHandoff";
import { environmentThreadDetails, threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Switch } from "../ui/switch";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useAssetUrls } from "~/assets/assetUrls";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { type ChatFileAttachment, isImageAttachment } from "../../types";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";
import { GuestMessageAttachments } from "./GuestMessageAttachments";
import { GuestMessageName, guestBubbleClassName } from "./guestMessageStyle";
import {
  canHideEarlierAtom,
  canIssueGuestLink,
  guestLinkDestinations,
} from "./guestShareAvailability";
import { guestShareDialog } from "./guestShareDialogState";
import { useHandoffProject } from "./useHandoffProject";

const NO_THREAD = Atom.make(null);
const selectGuestShare = (thread: EnvironmentThreadStructure | null) =>
  thread?.projection.thread.guestShare ?? null;

function useThreadGuestShare(threadRef: ScopedThreadRef | null): ThreadGuestShare | null {
  return useAtomValue(
    threadRef === null ? NO_THREAD : environmentThreadDetails.quietThreadAtom(threadRef),
    selectGuestShare,
  );
}

export function GuestShareDialogHost() {
  const request = useAtomValue(guestShareDialog.atom);
  if (request === null) return null;
  const close = () => guestShareDialog.close(request);
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <GuestShareDialog
        threadRef={request.threadRef}
        onClose={close}
        onMovePending={(pending) => guestShareDialog.hold(request, pending)}
        onMoved={(destination) => guestShareDialog.retain(request, destination)}
      />
    </DialogWindow>
  );
}

type CreateState =
  | { readonly status: "idle" }
  | { readonly status: "moving"; readonly machine: string }
  | { readonly status: "creating" }
  | {
      readonly status: "created";
      readonly url: string;
      readonly expiresAt: string | null;
      /** A server older than access levels made a link whose messages wait for the owner. */
      readonly olderServer: boolean;
      readonly kind: string | null;
    }
  | { readonly status: "failed"; readonly message: string };

/** The machine picker's value for the machine the thread is on now. */
const HERE = "here";

function GuestShareDialog({
  threadRef,
  onClose,
  onMovePending,
  onMoved,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onClose: () => void;
  readonly onMovePending?: (pending: boolean) => void;
  readonly onMoved?: (destination: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const navigate = useNavigate();
  const activeShare = useThreadGuestShare(threadRef);
  const canCreateHere = useAtomValue(
    serverEnvironment.createGuestShare.permissionAtom(threadRef.environmentId),
  );
  const canMove = useAtomValue(canMoveThreadsAtom(threadRef.environmentId));
  // The server asks this of a full-access link too: its guest runs the thread's agent.
  const canGrantFullHere = useEnvironmentScope(
    threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const createGuestShare = useAtomCommand(serverEnvironment.createGuestShare, {
    reportFailure: false,
  });
  const readDestination = useAtomCommand(readLinkState, { reportFailure: false });
  const startHandoff = useAtomCommand(threadHandoffEnvironment.start, { reportFailure: false });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "guest link",
      unavailableMessage: msg("Clipboard API is unavailable while copying guest link."),
      failureMessage: msg("Failed to copy guest link to the clipboard."),
    },
  });
  const [state, setState] = useState<CreateState>({ status: "idle" });
  const [access, setAccess] = useState<GuestShareAccess>("view");
  const [lasts, setLasts] = useState<GuestShareDays | null>(GUEST_SHARE_DEFAULT_DAYS);
  const [hideEarlier, setHideEarlier] = useState(false);
  const [machine, setMachine] = useState<string>(HERE);
  // Where the thread went once a move succeeded, so trying again only makes the link there.
  const [moved, setMoved] = useState<{
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly label: string;
  } | null>(null);
  const movedTo = moved?.environmentId ?? threadRef.environmentId;
  const canIssueMoved = useAtomValue(canIssueGuestLink(movedTo, access));
  const canGrantFullMoved = useAtomValue(canIssueGuestLink(movedTo, "full"));
  const canCreate = moved === null ? canCreateHere : canIssueMoved;
  const canGrantFull = moved === null ? canGrantFullHere : canGrantFullMoved;
  // Asked only when this client can move the thread; each read asks every linked machine.
  const targets = useEnvironmentQuery(
    canMove
      ? threadHandoffEnvironment.options({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId },
        })
      : null,
  );
  const movable = (targets.data?.options ?? []).filter(
    (option) => option.reason === null || option.projectSelectionRequired === true,
  );
  const destinations = useAtomValue(
    guestLinkDestinations(
      movable.map((option) => option.environmentId),
      access,
    ),
  );
  const machines = movable.filter((option) => destinations.has(option.environmentId));
  const target =
    machine === HERE ? undefined : machines.find((option) => option.environmentId === machine);
  // Still named when it stops qualifying (a dropped connection, or Full access it cannot grant).
  const picked =
    target ??
    (machine === HERE ? undefined : movable.find((option) => option.environmentId === machine));
  const needsProject = moved === null && target?.projectSelectionRequired === true;
  const busy = state.status === "moving" || state.status === "creating";
  const activeEnvironmentId =
    moved?.environmentId ??
    (machine === HERE
      ? threadRef.environmentId
      : (target?.environmentId ?? threadRef.environmentId));
  const configuredRelayUrl = resolveCloudPublicConfig().relayUrl;
  const activeLinkData = useCloudLinkState(activeEnvironmentId).data;
  const relayMismatch =
    activeLinkData !== null &&
    activeLinkData.linked &&
    activeLinkData.linkRevoked !== true &&
    isRelayUrlMismatch(activeLinkData.relayUrl, configuredRelayUrl);
  const oldRelayHost = relayMismatch ? relayUrlHost(activeLinkData.relayUrl) : null;
  const newRelayHost = relayMismatch ? relayUrlHost(configuredRelayUrl) : null;
  const project = useHandoffProject(
    threadRef,
    target?.environmentId,
    needsProject,
    busy,
    target?.projectChoices,
  );

  /** What a failed command reports, or null when it was interrupted and nothing is shown. */
  const failureText = (result: AtomCommandResult<unknown, unknown>, fallback: string) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
    const error = squashAtomCommandFailure(result);
    return errorDisplayMessage(error, m) ?? fallback;
  };
  const showFailure = (message: string | null) =>
    setState(message === null ? { status: "idle" } : { status: "failed", message });

  const issueLink = async (environmentId: EnvironmentId, threadId: ThreadId) => {
    setState({ status: "creating" });
    const result = await createGuestShare({
      environmentId,
      input: { threadId, access, expiresInDays: lasts, ...(hideEarlier ? { hideEarlier } : {}) },
    });
    if (result._tag !== "Success") return result;
    setState({
      status: "created",
      url: result.value.url,
      expiresAt: result.value.share.expiresAt,
      olderServer: result.value.share.access === undefined,
      kind: guestLinkKindText(result.value.share, m),
    });
    return null;
  };

  const issueMovedLink = async (destination: NonNullable<typeof moved>) => {
    const failure = await issueLink(destination.environmentId, destination.threadId);
    if (failure === null) return;
    const reason = failureText(failure, gt`Could not create a guest link.`);
    showFailure(
      reason === null
        ? null
        : gt`The thread moved to ${{ machine: destination.label }}, but no link was made there: ${{ reason }}`,
    );
  };

  // A link is made only where the thread ends up: after a move that succeeded, on that machine.
  // A move that fails or is still under way makes no link, here or there.
  const create = async (projectId?: ProjectId) => {
    const couldNotCreate = gt`Could not create a guest link.`;
    if (moved !== null) {
      if (!appAtomRegistry.get(canIssueGuestLink(moved.environmentId, access))) {
        showFailure(couldNotCreate);
        return;
      }
      await issueMovedLink(moved);
      return;
    }
    if (machine === HERE) {
      const failure = await issueLink(threadRef.environmentId, threadRef.threadId);
      if (failure !== null) showFailure(failureText(failure, couldNotCreate));
      return;
    }
    // Checked again now: the move comes first, so a machine that would refuse the link must not
    // get the thread.
    if (
      target === undefined ||
      !appAtomRegistry.get(canIssueGuestLink(target.environmentId, access))
    ) {
      showFailure(couldNotCreate);
      return;
    }
    const machineLabel = target.label;
    if (hideEarlier && !appAtomRegistry.get(canHideEarlierAtom(target.environmentId))) {
      showFailure(m(guestLinkHideEarlierRefusal(machineLabel)));
      return;
    }
    setState({ status: "moving", machine: machineLabel });
    const link = await readDestination({ target: { environmentId: target.environmentId } });
    if (link._tag !== "Success") {
      showFailure(failureText(link, couldNotCreate));
      return;
    }
    if (
      !link.value?.tunnelHostname ||
      link.value.linkRevoked ||
      link.value.reachability?.status === "unreachable"
    ) {
      showFailure(gt`${{ environment: machineLabel }}'s Matter Connect is offline`);
      return;
    }
    // Moving the thread triggers a route navigation to the destination; hold the dialog open
    // across the handoff so the owner still sees the one-time link created there.
    onMovePending?.(true);
    const handoff = await startHandoff({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        environmentId: target.environmentId,
        ...(projectId === undefined ? {} : { projectId }),
      },
    });
    if (handoff._tag !== "Success") {
      onMovePending?.(false);
      showFailure(
        failureText(handoff, gt`Could not move the thread to ${{ machine: machineLabel }}.`),
      );
      return;
    }
    if (handoff.value.state !== "departed") {
      onMovePending?.(false);
      showFailure(
        gt`The thread has not finished moving to ${{ machine: machineLabel }}, so no link was made. Share it from there once it arrives.`,
      );
      return;
    }
    const destination = {
      environmentId: handoff.value.environmentId,
      threadId: handoff.value.threadId,
      label: machineLabel,
    };
    onMoved?.(scopeThreadRef(destination.environmentId, destination.threadId));
    onMovePending?.(false);
    setMoved(destination);
    await issueMovedLink(destination);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Share with guest</T>
          </DialogTitle>
          <DialogDescription>
            {hideEarlier ? (
              guestLinkHideEarlierAbout(m)
            ) : (
              <T>
                Anyone with the link sees the thread as you do, including command output and
                reasoning. Stop sharing anytime.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {state.status === "created" ? (
              <>
                <div className="flex items-center gap-2" data-matter-guest-link="">
                  <Input
                    data-broadcast-field
                    readOnly
                    aria-label={gt`Guest link`}
                    value={state.url}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <Button size="xs" variant="outline" onClick={() => copyToClipboard(state.url)}>
                    {isCopied ? <CheckIcon /> : <CopyIcon />}
                    {isCopied ? gt`Copied` : gt({ context: "verb, copy the link" })`Copy`}
                  </Button>
                </div>
                <p className="text-muted-foreground text-xs">
                  {guestLinkNote(m, access === "full", state.expiresAt !== null)}
                  {state.expiresAt === null ? null : (
                    <> {guestLinkEndsText(state.expiresAt, m, { locale, withTime: true })}</>
                  )}
                  {state.kind === null ? null : ` · ${state.kind}`}
                </p>
                {state.olderServer ? (
                  <p className="text-muted-foreground text-xs">
                    <T>
                      This machine runs an older Matter, so each message the guest sends waits for
                      your approval.
                    </T>
                  </p>
                ) : null}
              </>
            ) : (
              <>
                <RadioGroup
                  data-matter-guest-access=""
                  aria-label={gt`What the guest can do`}
                  value={access}
                  onValueChange={(value) => setAccess(value as GuestShareAccess)}
                >
                  <label
                    className="flex items-start gap-2.5 text-sm"
                    data-matter-guest-access-option=""
                  >
                    <Radio className="mt-0.5" value="view" disabled={busy} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">
                        <T context="guest link access level">Can view</T>
                      </span>
                      <span className="text-muted-foreground text-xs">
                        <T>Watches the thread live without signing in. Cannot send messages.</T>
                      </span>
                    </span>
                    <CheckIcon aria-hidden className="hidden" data-matter-guest-access-check="" />
                  </label>
                  <label
                    className="flex items-start gap-2.5 text-sm"
                    data-matter-guest-access-option=""
                  >
                    <Radio className="mt-0.5" value="full" disabled={busy || !canGrantFull} />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium">
                        <T context="guest link access level">Full access</T>
                      </span>
                      <span className="text-muted-foreground text-xs">
                        <T>
                          Sends messages to the agent, stops turns, and answers questions and
                          approvals.
                        </T>
                      </span>
                    </span>
                    <CheckIcon aria-hidden className="hidden" data-matter-guest-access-check="" />
                  </label>
                </RadioGroup>
                <label
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5"
                  data-matter-guest-machine=""
                >
                  <span className="text-sm font-medium">{guestLinkHideEarlierLabel(m)}</span>
                  <Switch
                    aria-label={guestLinkHideEarlierLabel(m)}
                    aria-describedby="matter-guest-hide-earlier"
                    checked={hideEarlier}
                    disabled={busy}
                    onCheckedChange={setHideEarlier}
                  />
                  <p
                    className="col-span-full text-muted-foreground text-xs"
                    id="matter-guest-hide-earlier"
                  >
                    {guestLinkHideEarlierNote(m)}
                  </p>
                </label>
                <div className="flex flex-col gap-1.5" data-matter-guest-machine="">
                  <span className="text-sm font-medium">
                    <T context="how long a guest link works, before a choice like 7 days">
                      Link lasts
                    </T>
                  </span>
                  <Select
                    value={String(lasts)}
                    disabled={busy}
                    onValueChange={(value) => {
                      const picked = GUEST_LINK_LASTS.find((days) => String(days) === value);
                      if (picked !== undefined) setLasts(picked);
                    }}
                  >
                    <SelectTrigger size="sm" aria-label={gt`How long the link lasts`}>
                      <SelectValue>{guestLinkLastsLabel(lasts, m)}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup alignItemWithTrigger={false}>
                      {GUEST_LINK_LASTS.map((days) => (
                        <SelectItem key={String(days)} value={String(days)}>
                          {guestLinkLastsLabel(days, m)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
                {machines.length > 0 || machine !== HERE ? (
                  <div className="flex flex-col gap-1.5" data-matter-guest-machine="">
                    <span className="text-sm font-medium">
                      <T context="machine the shared thread runs on">Run on</T>
                    </span>
                    <Select
                      value={machine}
                      disabled={busy || moved !== null}
                      onValueChange={(value) => {
                        if (value) setMachine(value);
                      }}
                    >
                      <SelectTrigger size="sm" aria-label={gt`Machine the thread runs on`}>
                        <SelectValue>
                          {machine === HERE ? (
                            gt`This machine`
                          ) : (
                            <Var>{moved?.label ?? picked?.label ?? machine}</Var>
                          )}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectPopup alignItemWithTrigger={false}>
                        <SelectItem value={HERE}>{gt`This machine`}</SelectItem>
                        {machines.map((option) => (
                          <SelectItem key={option.environmentId} value={option.environmentId}>
                            <Var>{option.label}</Var>
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                    {target !== undefined && moved === null ? (
                      <p className="text-muted-foreground text-xs">
                        <T>
                          The thread moves there first, with its code, and this copy becomes
                          read-only. The link is made there only once the move succeeds.
                        </T>
                      </p>
                    ) : null}
                    {moved === null ? project.picker : null}
                  </div>
                ) : null}
                <p
                  className="text-muted-foreground text-sm"
                  data-matter-guest-note={activeShare !== null ? "replace" : "new"}
                >
                  {activeShare !== null
                    ? gt`A new link ends the current one.`
                    : guestLinkNote(m, access === "full", lasts !== null)}
                </p>
              </>
            )}
            {relayMismatch && oldRelayHost && newRelayHost ? (
              <p
                role="status"
                className="text-xs text-warning-foreground"
                data-matter-guest-relay-mismatch=""
              >
                {gt`This machine is connected to an older relay (${{ oldHost: oldRelayHost }}), so guest links will use that host instead of ${{ newHost: newRelayHost }}.`}{" "}
                <button
                  type="button"
                  className="underline underline-offset-2 hover:text-foreground"
                  onClick={() => {
                    onClose();
                    void navigate({
                      to: "/settings/access",
                      search: { machine: activeEnvironmentId },
                    });
                  }}
                >
                  <T>Switch in Sharing &amp; access</T>
                </button>
              </p>
            ) : null}
            {state.status === "failed" ? (
              <p role="alert" className="text-destructive text-xs" data-matter-guest-error="">
                {state.message}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {state.status === "created" ? (
            <Button size="sm" onClick={onClose}>
              <T context="button that closes the dialog">Done</T>
            </Button>
          ) : (
            <>
              <Button variant="outline" size="sm" onClick={onClose} disabled={busy}>
                <T>Cancel</T>
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  if (target !== undefined && moved === null && project.clone) {
                    project.clone((projectId) => void create(projectId));
                  } else void create(project.projectId);
                }}
                disabled={
                  !canCreate ||
                  busy ||
                  (machine !== HERE && moved === null && !target) ||
                  (needsProject && !project.projectId && !project.clone)
                }
              >
                {state.status === "moving"
                  ? gt`Moving to ${{ machine: state.machine }}...`
                  : state.status === "creating"
                    ? gt`Creating...`
                    : machine === HERE || moved !== null
                      ? gt`Create link`
                      : gt`Move and create link`}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Header status for a shared thread, with the way to end the share. */
export function GuestShareIndicator({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const share = useThreadGuestShare(threadRef);
  if (share === null) return null;
  const participants = guestShareParticipants(share);
  return (
    <div
      className="flex shrink-0 items-center gap-1 text-muted-foreground text-xs"
      data-matter-guest-share=""
    >
      <UserIcon aria-hidden className="size-3.5" data-matter-guest-glyph="" />
      <GuestShareStatus share={share} />
<<<<<<< refs/up/ours
      {participants.length > 0 ? (
        // Where the row is too narrow for the names, which the status still says to a screen reader.
        <span aria-hidden className="hidden" data-matter-guest-count="">
          <UserIcon className="size-3.5" />
          {participants.length}
        </span>
      ) : null}
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={closing}
        onClick={async () => {
          setClosing(true);
          await closeGuestShare({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          });
          setClosing(false);
        }}
      >
        <T>Stop sharing</T>
      </Button>
||||||| refs/up/base
      <Button
        size="xs"
        variant="ghost-muted"
        disabled={closing}
        onClick={async () => {
          setClosing(true);
          await closeGuestShare({
            environmentId: threadRef.environmentId,
            input: { threadId: threadRef.threadId },
          });
          setClosing(false);
        }}
      >
        <T>Stop sharing</T>
      </Button>
=======
      <StopSharingButton threadRef={threadRef} shareId={share.id} />
>>>>>>> refs/up/theirs
    </div>
  );
}

export function StopSharingButton({
  threadRef,
  shareId,
  onStopped,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly shareId: GuestShareId;
  readonly onStopped?: () => void;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const closeGuestShare = useOrchestrationCommand(threadEnvironment.closeGuestShare, {
    label: "stop guest share",
  });
  const [closing, setClosing] = useState(false);
  return (
    <Button
      size="xs"
      variant="ghost-muted"
      disabled={closing || !canOperate}
      onClick={async () => {
        setClosing(true);
        const result = await closeGuestShare({
          environmentId: threadRef.environmentId,
          input: { threadId: threadRef.threadId, shareId },
        });
        setClosing(false);
        if (result._tag === "Success") onStopped?.();
        else if (!isAtomCommandInterrupted(result)) {
          toastManager.add(
            stackedThreadToast({ type: "error", title: gt`Could not stop sharing` }),
          );
        }
      }}
    >
      <T>Stop sharing</T>
    </Button>
  );
}

function GuestShareStatus({ share }: { readonly share: ThreadGuestShare }) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const expired = useDeadlinePassed(share.expiresAt === null ? null : Date.parse(share.expiresAt));
  // The share stays on the thread after it expires, until the owner clears it.
  if (expired) {
    return (
      <span data-matter-status="expired">
        <T>Guest link expired</T>
      </span>
    );
  }
  const access = guestShareAccess(share);
  const accessLabel =
    access === "propose"
      ? null
      : access === "full"
        ? gt({ context: "guest link access level" })`Full access`
        : gt({ context: "guest link access level" })`Can view`;
  const participants = guestShareParticipants(share);
  const summary =
    participants.length === 0
      ? gt({ context: "thread share indicator in header" })`Shared`
      : participants.length <= 2
        ? participants.join(", ")
        : `${participants[0]} + ${participants.length - 1}`;
  // The longer line gets a wider pill (matter/native-sharing.css).
  const hidesEarlier =
    share.hidesBefore === undefined ? {} : { "data-matter-guest-hides-earlier": "" };
  const line = (who: string, withTime: boolean) =>
    [
      who,
      accessLabel,
      guestLinkKindText(share, m),
      share.expiresAt === null ? null : guestLinkEndsText(share.expiresAt, m, { locale, withTime }),
    ]
      .filter((part) => part !== null)
      .join(" · ");
  if (participants.length === 0 && share.expiresAt === null) {
    return (
      <span data-matter-status="active" {...hidesEarlier}>
        {line(summary, false)}
      </span>
    );
  }
  return (
    <SharedTooltipTrigger
      render={
        <span
          data-matter-status="active"
          {...hidesEarlier}
          tabIndex={0}
          className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        />
      }
      label={line(participants.length === 0 ? summary : participants.join(", "), true)}
    >
      {line(summary, false)}
    </SharedTooltipTrigger>
  );
}

/**
 * A guest's messages wait at the end of the timeline until the owner sends or dismisses each one.
 * Sent ones then show in the timeline as normal user messages with the guest's name.
 */
export function GuestPendingMessages({
  threadRef,
  onImageExpand,
  onFileOpen,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly onImageExpand: (preview: ExpandedImagePreview) => void;
  readonly onFileOpen: (attachment: ChatFileAttachment) => void;
}) {
  const gt = useGT();
  const share = useThreadGuestShare(threadRef);
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  const resolveGuestMessage = useOrchestrationCommand(threadEnvironment.resolveGuestMessage, {
    label: "resolve guest message",
  });
  const [busyIds, setBusyIds] = useState<ReadonlySet<GuestMessageId>>(new Set());
  const pending = share?.messages.filter((message) => message.status === "pending") ?? [];
  // The files are the thread's attachments, which the owner's environment serves like any other.
  const images = pending.flatMap((message) => message.attachments ?? []).filter(isImageAttachment);
  const imageUrls = useAssetUrls(
    threadRef.environmentId,
    images.map((image) => ({ _tag: "attachment" as const, attachmentId: image.id })),
  );
  const imageUrlById = new Map(
    images.flatMap((image, index) => {
      const url = imageUrls[index];
      return url ? [[image.id, url] as const] : [];
    }),
  );
  if (share === null || pending.length === 0) return null;
  const guestName = share.guestName ?? gt`Guest`;
  const openImage = (attachment: ChatAttachment) => {
    const preview = buildExpandedImagePreview(
      images.map((image) => ({ ...image, previewUrl: imageUrlById.get(image.id) ?? "" })),
      attachment.id,
    );
    if (preview) onImageExpand(preview);
  };

  const resolve = async (guestMessageId: GuestMessageId, decision: "send" | "dismiss") => {
    setBusyIds((ids) => new Set(ids).add(guestMessageId));
    await resolveGuestMessage({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, guestMessageId, decision },
    });
    setBusyIds((ids) => {
      const next = new Set(ids);
      next.delete(guestMessageId);
      return next;
    });
  };

  return (
    <ol
      className="chat-content-lane flex flex-col gap-4 pb-4"
      aria-label={gt`${plural(
        { count: pending.length },
        {
          one: part`${{ count: pending.length }} guest message waiting`,
          other: part`${{ count: pending.length }} guest messages waiting`,
        },
      )}`}
      aria-live="polite"
    >
      {pending.map((message) => {
        const busy = busyIds.has(message.id);
        const senderName = message.guestName ?? guestName;
        return (
          <li key={message.id} className="flex flex-col items-end gap-1">
            <GuestMessageName name={senderName} />
            <div
              className={cn(
                "flex min-w-0 max-w-[80%] flex-col gap-2 rounded-2xl p-3 text-foreground",
                guestBubbleClassName(true),
              )}
            >
              <GuestMessageAttachments
                attachments={message.attachments ?? []}
                imageUrl={(attachment) => imageUrlById.get(attachment.id)}
                onOpenImage={openImage}
                onOpenFile={onFileOpen}
              />
              {message.text ? (
                <p className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {message.text}
                </p>
              ) : null}
            </div>
            {canOperate ? (
              <div className="flex items-center gap-1 pe-1">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  disabled={busy}
                  aria-label={gt`Dismiss message from ${{ guestName: senderName }}`}
                  onClick={() => void resolve(message.id, "dismiss")}
                >
                  <T>Dismiss</T>
                </Button>
                <Button
                  size="xs"
                  disabled={busy}
                  aria-label={gt`Send message from ${{ guestName: senderName }}`}
                  onClick={() => void resolve(message.id, "send")}
                >
                  <T>Send</T>
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
