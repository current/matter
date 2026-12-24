import { useAuth, useClerk, useReverification, useUser } from "@clerk/react";
import { isReverificationCancelledError } from "@clerk/react/errors";
import {
  deleteAccountLines,
  signInEndedText,
} from "@t3tools/client-runtime/matter/connect-session";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { useCloudLinkState, usePrimaryCloudLinkState } from "../../cloud/cloudLinkState";
import {
  expectConnectSignOut,
  noteConnectAccountGone,
  noteConnectSignedIn,
  showConnectAccountSection,
  useConnectSignInEnded,
} from "../../cloud/connectSignIn.matter";
import { unlinkEnvironment } from "../../cloud/linkEnvironmentAtoms";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { requestConfirmDialog } from "../../confirmDialog";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { clerkModalWindow } from "../clerk/clerkModalWindow.matter";
import { useT3ConnectAccountPage } from "../clerk/T3ConnectAccountPages";
import { useT3ConnectAuthPrompt } from "../clerk/useT3ConnectAuthPrompt";
import { MatterConnectAddress } from "../cloud/MatterConnectAddress.matter";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogAction,
  DialogClose,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Who is signed in to Matter Connect, or that the sign-in ended by itself. */
export function MatterConnectAccountSection() {
  if (!hasCloudPublicConfig()) return null;
  return <AccountSection />;
}

function AccountSection() {
  const { isSignedIn } = useAuth();
  const ended = useConnectSignInEnded();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- while this section shows, the root leaves out its own notice that a sign-in ended
  useEffect(showConnectAccountSection, []);
  if (isSignedIn) return <SignedInAccount />;
  return ended && isSignedIn === false ? <EndedAccount /> : null;
}

function EndedAccount() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const signedOut = gt`You’re signed out`;
  return (
    <SettingsSection title={setting("matter-account").title} id="matter-account">
      <SettingsRow
        title={signedOut}
        description={signInEndedText(useMessages())}
        control={
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={noteConnectAccountGone}>
              <T>Dismiss</T>
            </Button>
            <Button size="sm" variant="outline" onClick={openAuthPrompt}>
              <T>Sign in</T>
            </Button>
          </div>
        }
      />
    </SettingsSection>
  );
}

function SignedInAccount() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const clerk = useClerk();
  const { user } = useUser();
  const accountPage = useT3ConnectAccountPage();
  const link = usePrimaryCloudLinkState();
  const tunnelOn = link.data?.managedTunnelActive === true;
  const unlink = useAtomCommand(unlinkEnvironment, { reportFailure: false });
  const [deleting, setDeleting] = useState(false);
  const deleteAccount = useReverification(() => user?.delete() ?? Promise.resolve(), {
    onNeedsReverification: ({ complete, cancel, level }) =>
      clerk.__internal_openReverification({
        ...(level ? { level } : {}),
        ...clerkModalWindow(() => {
          clerk.__internal_closeReverification();
          cancel();
        }),
        afterVerification: complete,
        afterVerificationCancelled: cancel,
      }),
  });
  if (!user) return null;
  const email = user.primaryEmailAddress?.emailAddress ?? null;
  const name = user.fullName ?? email ?? gt`Matter account`;

  const signOut = async () => {
    const confirmed = await requestConfirmDialog(
      tunnelOn
        ? gt`Sign out of your Matter account?\nDevices you already paired can still reach this computer until you turn Matter Connect off. Your chats stay here.`
        : gt`Sign out of your Matter account?\nYour chats stay on this computer.`,
      { confirmLabel: gt`Sign out` },
    );
    if (!confirmed) return;
    expectConnectSignOut();
    // The callback keeps Clerk from navigating, which would reload Matter and close Settings.
    const result = await settlePromise(() => clerk.signOut(() => undefined));
    if (result._tag === "Success") return;
    noteConnectSignedIn();
    console.error("[connect] Could not sign out", squashAtomCommandFailure(result));
    toastManager.add({
      type: "error",
      title: gt`You’re still signed in`,
      description: gt`Matter couldn’t sign you out. Check your connection and try again.`,
    });
  };

  const confirmDelete = async () => {
    const confirmed = await requestConfirmDialog(
      `${gt`Delete your Matter account?`}
${deleteAccountLines(m).join("\n\n")}`,
      { variant: "destructive", confirmLabel: gt`Delete account` },
    );
    if (!confirmed) return;
    setDeleting(true);
    // Clerk ends the session with the account, before the deletion resolves.
    expectConnectSignOut();
    const result = await settlePromise(() => deleteAccount());
    setDeleting(false);
    if (result._tag === "Success") {
      // The relay drops the link with the account, so this computer lets go of its dead address.
      let left = link.data === null;
      if (link.target !== null && link.data?.cloudUserId === user.id) {
        const unlinked = await unlink({ target: link.target, clerkToken: null });
        left = unlinked._tag === "Failure";
        link.refresh();
      }
      noteConnectAccountGone();
      // Clerk already ended this session with the account, so a refusal here changes nothing.
      await settlePromise(() => clerk.signOut(() => undefined));
      toastManager.add({
        type: "success",
        title: gt`Your account is deleted`,
        description: gt`We’ll email you when everything is off our servers.`,
      });
      if (left) {
        toastManager.add({
          type: "warning",
          title: gt`Matter Connect may still be on here`,
          description: gt`Matter couldn’t turn it off with the account. Press Turn off in Settings → Machines → Sharing & access.`,
        });
      }
      return;
    }
    noteConnectSignedIn();
    const error = squashAtomCommandFailure(result);
    if (isReverificationCancelledError(error)) return;
    console.error("[connect] Could not delete the account", error);
    toastManager.add({
      type: "error",
      title: gt`Your account wasn’t deleted`,
      description: gt`Check your connection and try again, or write to support@matter.pm.`,
    });
  };

  return (
    <SettingsSection title={setting("matter-account").title} id="matter-account">
      <SettingsRow
        title={<span data-broadcast-private>{name}</span>}
        description={
          email !== null && email !== name ? <span data-broadcast-private>{email}</span> : undefined
        }
        control={
          <div className="flex items-center gap-2">
            {accountPage.open ? (
              <Button size="sm" variant="outline" onClick={() => accountPage.open?.()}>
                <T>Manage account…</T>
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => void signOut()}>
              <T>Sign out</T>
            </Button>
          </div>
        }
      />
      <SettingsRow
        {...setting("delete-account")}
        description={gt`Removes your account and what our servers keep for it. Your chats stay on your computers.`}
        control={
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={deleting}
            onClick={() => void confirmDelete()}
          >
            {deleting ? gt`Deleting…` : gt`Delete…`}
          </Button>
        }
      />
      {accountPage.portals}
    </SettingsSection>
  );
}

/** The address of this computer while its tunnel answers, under the Matter Connect switch. */
export function MatterConnectAddressRow() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const environmentId = usePrimaryEnvironmentId();
  const link = useCloudLinkState(environmentId).data;
  if (
    environmentId === null ||
    link?.managedTunnelActive !== true ||
    link.linkRevoked === true ||
    !link.tunnelHostname
  ) {
    return null;
  }
  return (
    <SettingsRow
      {...setting("open-on-another-device")}
      description={<span data-broadcast-private>{link.tunnelHostname}</span>}
      control={
        <Dialog>
          <DialogTrigger render={<Button size="sm" variant="outline" />}>
            <T>Show code…</T>
          </DialogTrigger>
          <DialogPopup className="max-w-lg">
            <DialogHeader>
              <DialogTitle>{gt`Open on another device`}</DialogTitle>
              <DialogDescription>
                <T>The other device only needs a browser.</T>
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <MatterConnectAddress environmentId={environmentId} hostname={link.tunnelHostname} />
            </DialogPanel>
            <DialogFooter>
              <DialogClose render={<DialogAction />}>
                <T>Done</T>
              </DialogClose>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      }
    />
  );
}
