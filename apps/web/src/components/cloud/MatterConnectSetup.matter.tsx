import { useAuth, useClerk } from "@clerk/react";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import {
  endDeadConnectSession,
  signInEndedText,
} from "@t3tools/client-runtime/matter/connect-session";
import {
  AuthAccessWriteScope,
  AuthRelayReadScope,
  AuthRelayWriteScope,
} from "@t3tools/contracts/auth";
import type { RelayClientInstallProgressStage } from "@t3tools/contracts/relayClient";
import { isRelayUrlMismatch } from "@t3tools/shared/relayUrl";
import { CheckIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";

import {
  CONNECT_ONBOARDING_OPT_OUT_STORAGE_KEY,
  ConnectOnboardingOptOutSchema,
  EMPTY_CONNECT_ONBOARDING_OPT_OUT_STATE,
} from "~/cloud/connectOnboarding";
import { isConnectAccountSectionShown, useConnectSignInEnded } from "~/cloud/connectSignIn.matter";
import { hasCloudPublicConfig, resolveCloudPublicConfig } from "~/cloud/publicConfig";
import {
  readRelayClientInstallDialogState,
  subscribeRelayClientInstallDialog,
  withRelayClientInstallApproved,
} from "~/cloud/relayClientInstallDialog";
import { useCloudLinkController } from "~/cloud/useCloudLinkController";
import { withinConnectStep } from "@t3tools/client-runtime/matter/connect-deadline";
import { connectUnreachableText } from "~/cloud/connectReachabilityText.matter";
import { isShareSignInWaiting } from "~/cloud/shareSignInWait.matter";
import { isHostedStaticApp } from "~/hostedPairing";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useUpdatePrimarySettings } from "~/hooks/useSettings";
import { usePrimaryEnvironment, usePrimaryEnvironmentId } from "~/state/environments";
import { usePrimaryManagedPolicy } from "~/state/managedPolicy";
import { useEnvironmentCanConfigureRelay, useEnvironmentScope } from "~/state/session";
import { useT3ConnectAuthPrompt } from "../clerk/useT3ConnectAuthPrompt";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import { MatterComputerLimit } from "./MatterComputerLimit.matter";
import { MatterConnectAddress } from "./MatterConnectAddress.matter";

const SESSION_CHECK_MS = 5 * 60_000;
const REACHABILITY_POLL_MS = 2_500;

/** Follows the Matter account at the root: setting this computer up after a sign-in, and its end. */
export function MatterConnectSetup() {
  if (!hasCloudPublicConfig() || isHostedStaticApp()) return null;
  return (
    <>
      <ConnectSignInWatch />
      <ConnectSetupDialog />
    </>
  );
}

/** Notices an account that was deleted or signed out elsewhere, and says so once. */
function ConnectSignInWatch() {
  const gt = useGT();
  const m = useMessages();
  const clerk = useClerk();
  const { openAuthPrompt } = useT3ConnectAuthPrompt();
  const ended = useConnectSignInEnded();
  const [seen, setSeen] = useState(ended);

  const announce = useEffectEvent(() => {
    if (isConnectAccountSectionShown()) return;
    toastManager.add({
      type: "warning",
      title: gt`You’re signed out of your Matter account`,
      description: signInEndedText(m),
      actionProps: { children: gt`Sign in`, onClick: openAuthPrompt },
    });
  });
  if (ended !== seen) {
    setSeen(ended);
    if (ended) queueMicrotask(announce);
  }

  const check = useEffectEvent(() => {
    if (clerk.session) void endDeadConnectSession(clerk);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks Clerk whether the sign-in still stands when the person comes back to Matter
  useEffect(() => {
    let checkedAt = 0;
    const onFocus = () => {
      if (Date.now() - checkedAt < SESSION_CHECK_MS) return;
      checkedAt = Date.now();
      check();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  return null;
}

function ConnectSetupDialog() {
  const gt = useGT();
  // A pending session must not look signed out, or finishing it would look like a new sign-in.
  const { isLoaded, isSignedIn, userId } = useAuth({ treatPendingAsSignedOut: false });
  const environmentId = usePrimaryEnvironmentId();
  const canReadRelay = useEnvironmentScope(environmentId, AuthRelayReadScope);
  const canWriteRelay = useEnvironmentScope(environmentId, AuthRelayWriteScope);
  const canConfigureRelay = useEnvironmentCanConfigureRelay(environmentId);
  const connectDenial = managedCapabilityDenial(usePrimaryManagedPolicy(), "connect");
  const canManageRelay =
    canReadRelay && canWriteRelay && canConfigureRelay && connectDenial === undefined;
  const controller = useCloudLinkController(environmentId);
  const [optOut] = useLocalStorage(
    CONNECT_ONBOARDING_OPT_OUT_STORAGE_KEY,
    EMPTY_CONNECT_ONBOARDING_OPT_OUT_STATE,
    ConnectOnboardingOptOutSchema,
  );
  // Undefined until Clerk answers, so an account that was already signed in is not a new sign-in.
  const [account, setAccount] = useState<string | null | undefined>(undefined);
  const [requested, setRequested] = useState(false);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"offer" | "on">("offer");
  const [working, setWorking] = useState(false);
  const windowClosed = useRef(false);

  if (isLoaded && !(isSignedIn && !userId)) {
    const next = isSignedIn && userId ? userId : null;
    if (next !== account) {
      setAccount(next);
      setOpen(false);
      setRequested(account !== undefined && next !== null && !isShareSignInWaiting());
    }
  }
  const link = controller.linkState.data;
  if (requested && account && canManageRelay && link !== null) {
    setRequested(false);
    const alreadyOn =
      controller.managedTunnelActive &&
      link.cloudUserId === account &&
      !isRelayUrlMismatch(link.relayUrl, resolveCloudPublicConfig().relayUrl);
    if (!alreadyOn && !optOut.optOutAccounts.includes(account)) {
      setStep("offer");
      setOpen(true);
    }
  }

  const start = () => {
    windowClosed.current = false;
    setWorking(true);
  };
  const finish = (result: TurnOnResult) => {
    setWorking(false);
    if (!windowClosed.current) {
      if (result === "on") setStep("on");
      return;
    }
    if (result === "on") {
      toastManager.add({
        type: "success",
        title: gt`Matter Connect is on`,
        description: gt`See this machine’s address in Settings → Machines → Sharing & access.`,
      });
    } else if (result !== "failed") {
      toastManager.add({
        type: "warning",
        title: gt`Matter Connect isn’t on`,
        description: gt`This account already has ${{ maxTunnels: result.limit }} machines on T3 Connect, the most it can have. Turn it off on one of them to add another.`,
      });
    }
  };
  const close = () => setOpen(false);

  return (
    <DialogWindow
      open={open}
      onWindowClosed={() => {
        windowClosed.current = true;
        close();
      }}
    >
      <Dialog open={open} onOpenChange={(next) => (next || !working) && setOpen(next)}>
        <DialogPopup className="max-w-lg" data-matter-connect-setup="" showCloseButton={!working}>
          {step === "offer" ? (
            <OfferStep
              controller={controller}
              working={working}
              onStart={start}
              onFinish={finish}
              onClose={close}
            />
          ) : (
            <OnStep controller={controller} onClose={close} />
          )}
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}

/** A plain failure has said why already; a full account is only told apart by its limit. */
type TurnOnResult = "on" | "failed" | { readonly limit: number };

const INSTALL_STEPS: Record<RelayClientInstallProgressStage, string> = {
  checking: msg("Getting ready…"),
  waiting_for_lock: msg("Getting ready…"),
  downloading: msg("Downloading cloudflared…"),
  verifying: msg("Checking the download…"),
  installing: msg("Installing cloudflared…"),
  validating: msg("Installing cloudflared…"),
  activating: msg("Installing cloudflared…"),
};

function OfferStep({
  controller,
  working,
  onStart,
  onFinish,
  onClose,
}: {
  readonly controller: ReturnType<typeof useCloudLinkController>;
  readonly working: boolean;
  readonly onStart: () => void;
  readonly onFinish: (result: TurnOnResult) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const primary = usePrimaryEnvironment();
  const canRequireApproval = useEnvironmentScope(
    primary?.environmentId ?? null,
    AuthAccessWriteScope,
  );
  const approvalAlreadyOn = primary?.serverConfig?.settings.requireConnectDeviceApproval === true;
  const updateSettings = useUpdatePrimarySettings();
  const [activity, setActivity] = useState(controller.publishAgentActivity);
  const [approval, setApproval] = useState(approvalAlreadyOn);
  const install = useSyncExternalStore(
    subscribeRelayClientInstallDialog,
    readRelayClientInstallDialogState,
  );

  const turnOn = async () => {
    onStart();
    // Saved first, so the computer is never reachable without the approval that was asked for.
    const approvalSaved =
      !approval ||
      approvalAlreadyOn ||
      (await withinConnectStep(
        new Promise<boolean>((resolve) =>
          updateSettings(
            { requireConnectDeviceApproval: true },
            { onSaved: () => resolve(true), onFailed: () => resolve(false) },
          ),
        ),
        () => {
          toastManager.add({
            type: "error",
            title: gt`Matter Connect isn’t on`,
            description: gt`This machine took too long to answer. Try again.`,
          });
          return false;
        },
      ));
    let result: TurnOnResult = "failed";
    const linked =
      approvalSaved &&
      (await withRelayClientInstallApproved(() =>
        controller.reconcileCloudState(
          { managedTunnel: true, publish: activity },
          false,
          (limit) => {
            result = { limit };
          },
        ),
      ));
    onFinish(linked ? "on" : result);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Reach this machine from your other devices</T>
        </DialogTitle>
        <DialogDescription>
          <T>Use Matter on this machine from your phone or another device.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4">
          <div className="rounded-xl border px-3.5 py-2.5">
            <p className="text-sm font-medium">
              <T>Matter Connect</T>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              <T>
                Gives this machine its own web address. Only devices you sign in or pair get in.
                They can read your chats, run agents and commands, and change files here.
              </T>
            </p>
          </div>
          <section className="space-y-1.5">
            <h3 className="px-3.5 text-xs text-muted-foreground">
              <T>Optional</T>
            </h3>
            <div className="divide-y rounded-xl border">
              <SetupSwitch
                title={gt`Phone notifications`}
                description={gt`Tells your phone when a chat needs you or finishes. Chat titles and status go through Matter’s servers.`}
                checked={activity}
                disabled={working}
                onChange={setActivity}
              />
              {canRequireApproval ? (
                <SetupSwitch
                  title={gt`Approve new devices`}
                  description={gt`A device that signs in to your account waits until you approve it here or on a device that’s already connected.`}
                  checked={approval}
                  disabled={working || approvalAlreadyOn}
                  onChange={setApproval}
                />
              ) : null}
            </div>
          </section>
          {working ? (
            <p aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-3.5" />
              {install.status === "installing" ? m(INSTALL_STEPS[install.stage]) : gt`Turning on…`}
            </p>
          ) : controller.tunnelLimit !== null ? (
            <MatterComputerLimit limit={controller.tunnelLimit} />
          ) : controller.operationError ? (
            <p role="alert" className="text-sm text-destructive">
              {controller.operationError}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {controller.otherAccount ? (
                <T>
                  Matter Connect is on here for another account. Turning it on moves this machine to
                  yours.
                </T>
              ) : (
                <T>
                  The first time, Matter also downloads cloudflared, Cloudflare’s connection tool.
                </T>
              )}
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" disabled={working} onClick={onClose}>
          <T>Not now</T>
        </Button>
        <DialogAction
          disabled={working || controller.linkState.data === null}
          onClick={() => void turnOn()}
        >
          <T>Turn on</T>
        </DialogAction>
      </DialogFooter>
    </>
  );
}

function SetupSwitch({
  title,
  description,
  checked,
  disabled,
  onChange,
}: {
  readonly title: string;
  readonly description: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
      <div className="min-w-0">
        <p id={id} className="text-sm font-medium">
          {title}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </div>
      <Switch
        aria-labelledby={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  );
}

function OnStep({
  controller,
  onClose,
}: {
  readonly controller: ReturnType<typeof useCloudLinkController>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const link = controller.linkState.data;
  const reachability = link?.reachability;
  const reachable = reachability?.status === "reachable";
  const refresh = useEffectEvent(() => {
    if (!controller.linkState.isPending) controller.linkState.refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the server finds out by itself when the address starts to answer
  useEffect(() => {
    if (reachable) return;
    const timer = window.setInterval(() => refresh(), REACHABILITY_POLL_MS);
    return () => window.clearInterval(timer);
  }, [reachable]);

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {reachable
            ? gt`Your other devices can reach this machine`
            : reachability?.status === "unreachable"
              ? gt`Your other devices can’t reach this machine yet`
              : gt`Matter Connect is on`}
        </DialogTitle>
        <DialogDescription>
          {reachable ? (
            <span className="flex items-center gap-1.5">
              <CheckIcon aria-hidden className="size-3.5 text-success" />
              <T>Checked just now.</T>
            </span>
          ) : reachability?.status === "unreachable" ? (
            connectUnreachableText(reachability, m)
          ) : (
            <span className="flex items-center gap-1.5">
              <Spinner className="size-3.5" />
              <T>Checking that other devices can reach it…</T>
            </span>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {reachable && link?.tunnelHostname && controller.linkState.target ? (
          <MatterConnectAddress
            environmentId={controller.linkState.target.environmentId}
            hostname={link.tunnelHostname}
          />
        ) : null}
        <p className="mt-3 text-xs text-muted-foreground">
          <T>Turn this off any time in Settings → Machines → Sharing & access.</T>
        </p>
      </DialogPanel>
      <DialogFooter>
        <DialogAction onClick={onClose}>
          <T>Done</T>
        </DialogAction>
      </DialogFooter>
    </>
  );
}
