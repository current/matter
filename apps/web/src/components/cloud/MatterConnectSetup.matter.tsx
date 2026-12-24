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
  type RelayClientInstallProgressStage,
} from "@t3tools/contracts";
import { isRelayUrlMismatch } from "@t3tools/shared/relayUrl";
import { CheckIcon } from "lucide-react";
import { msg, T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useId, useState, useSyncExternalStore } from "react";

import {
  CONNECT_ONBOARDING_OPT_OUT_STORAGE_KEY,
  ConnectOnboardingOptOutSchema,
  EMPTY_CONNECT_ONBOARDING_OPT_OUT_STATE,
} from "~/cloud/connectOnboarding";
import { useConnectSignInEnded } from "~/cloud/connectSignIn.matter";
import { hasCloudPublicConfig, resolveCloudPublicConfig } from "~/cloud/publicConfig";
import {
  readRelayClientInstallDialogState,
  subscribeRelayClientInstallDialog,
  withRelayClientInstallApproved,
} from "~/cloud/relayClientInstallDialog";
import { useCloudLinkController } from "~/cloud/useCloudLinkController";
import { isShareSignInWaiting } from "~/cloud/useShareSignIn.matter";
import { isElectron } from "~/env";
import { isHostedStaticApp } from "~/hostedPairing";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useUpdatePrimarySettings } from "~/hooks/useSettings";
import { isMacPlatform } from "~/lib/utils";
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
    toastManager.add({
      type: "warning",
      title: gt`You’re signed out of Matter Connect`,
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
    if (!alreadyOn && !optOut.optOutAccounts.includes(account)) setOpen(true);
  }

  return (
    <DialogWindow open={open} onWindowClosed={() => setOpen(false)}>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-lg" data-matter-connect-setup="">
          <SetupSteps controller={controller} onClose={() => setOpen(false)} />
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}

function SetupSteps({
  controller,
  onClose,
}: {
  readonly controller: ReturnType<typeof useCloudLinkController>;
  readonly onClose: () => void;
}) {
  const [step, setStep] = useState<"offer" | "on">("offer");
  return step === "offer" ? (
    <OfferStep controller={controller} onClose={onClose} onTurnedOn={() => setStep("on")} />
  ) : (
    <OnStep controller={controller} onClose={onClose} />
  );
}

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
  onClose,
  onTurnedOn,
}: {
  readonly controller: ReturnType<typeof useCloudLinkController>;
  readonly onClose: () => void;
  readonly onTurnedOn: () => void;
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
  const [reach, setReach] = useState(true);
  const [activity, setActivity] = useState(controller.publishAgentActivity);
  const [approval, setApproval] = useState(approvalAlreadyOn);
  const [working, setWorking] = useState(false);
  const install = useSyncExternalStore(
    subscribeRelayClientInstallDialog,
    readRelayClientInstallDialogState,
  );

  const turnOn = async () => {
    setWorking(true);
    // Saved first, so the computer is never reachable without the approval that was asked for.
    const approvalSaved =
      !approval ||
      approvalAlreadyOn ||
      (await new Promise<boolean>((resolve) =>
        updateSettings(
          { requireConnectDeviceApproval: true },
          { onSaved: () => resolve(true), onFailed: () => resolve(false) },
        ),
      ));
    const linked =
      approvalSaved &&
      (await withRelayClientInstallApproved(() =>
        controller.reconcileCloudState({ managedTunnel: reach, publish: activity }),
      ));
    setWorking(false);
    if (!linked) return;
    if (reach) onTurnedOn();
    else onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {isElectron && isMacPlatform(navigator.platform)
            ? gt`Reach this Mac from your other devices`
            : gt`Reach this computer from your other devices`}
        </DialogTitle>
        <DialogDescription>
          <T>Use your chats from a phone or another computer, wherever you are.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="space-y-4">
          <div className="divide-y rounded-xl border">
            <SetupSwitch
              title={gt`Matter Connect`}
              description={gt`Gives this computer its own web address. Only devices you sign in or pair can open it.`}
              checked={reach}
              disabled={working}
              onChange={setReach}
            />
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
                  description={gt`A device that signs in to your account waits until you approve it.`}
                  checked={approval}
                  disabled={working || approvalAlreadyOn}
                  onChange={setApproval}
                />
              ) : null}
            </div>
          </section>
          {controller.tunnelLimit !== null ? (
            <MatterComputerLimit limit={controller.tunnelLimit} />
          ) : controller.operationError ? (
            <p role="alert" className="text-sm text-destructive">
              {controller.operationError}
            </p>
          ) : working ? (
            <p aria-live="polite" className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-3.5" />
              {install.status === "installing" ? m(INSTALL_STEPS[install.stage]) : gt`Turning on…`}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>
                The first time, Matter also downloads cloudflared, Cloudflare’s connection tool.
              </T>
            </p>
          )}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          <T>Not now</T>
        </Button>
        <DialogAction
          disabled={working || (!reach && !activity) || controller.linkState.data === null}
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
          {reachable ? gt`Your other devices can reach this computer` : gt`Matter Connect is on`}
        </DialogTitle>
        <DialogDescription>
          {reachable ? (
            <span className="flex items-center gap-1.5">
              <CheckIcon aria-hidden className="size-3.5 text-success" />
              <T>Checked just now.</T>
            </span>
          ) : reachability?.status === "unreachable" ? (
            [reachability.reason, reachability.hint].filter(Boolean).join(" ")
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
      </DialogPanel>
      <DialogFooter>
        <DialogAction onClick={onClose}>
          <T>Done</T>
        </DialogAction>
      </DialogFooter>
    </>
  );
}
