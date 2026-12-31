import { msg, T, useGT, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";
import type { RelayClientInstallProgressStage } from "@t3tools/contracts/relayClient";

import {
  completeRelayClientInstallDialogClose,
  readRelayClientInstallDialogState,
  respondToRelayClientInstallConfirmation,
  subscribeRelayClientInstallDialog,
} from "../../cloud/relayClientInstallDialog";
import { DialogWindow } from "../DialogWindow";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogAction,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
const installSteps: ReadonlyArray<{
  readonly stage: RelayClientInstallProgressStage;
  readonly label: string;
}> = [
  { stage: "checking", label: msg("Checking current installation") },
  { stage: "waiting_for_lock", label: msg("Waiting for installer") },
  { stage: "downloading", label: msg("Downloading cloudflared") },
  { stage: "verifying", label: msg("Verifying download") },
  { stage: "installing", label: msg("Installing cloudflared") },
  { stage: "validating", label: msg("Validating executable") },
  { stage: "activating", label: msg("Activating installation") },
];

export function RelayClientInstallDialog() {
  const state = useSyncExternalStore(
    subscribeRelayClientInstallDialog,
    readRelayClientInstallDialogState,
    readRelayClientInstallDialogState,
  );
  const gt = useGT();
  const m = useMessages();
  const view = state.status === "closing" ? state.view : state;
  const isConfirming = view.status === "confirming";
  const isInstalling = view.status === "installing";
  const activeStepIndex = isInstalling
    ? installSteps.findIndex(({ stage }) => stage === view.stage)
    : -1;
  const activeStep = installSteps[activeStepIndex];

  const open =
    state.status === "confirming" || (state.status === "installing" && state.inline !== true);
  return (
    <DialogWindow
      open={open}
      onWindowClosed={() => {
        respondToRelayClientInstallConfirmation(false);
        completeRelayClientInstallDialogClose();
      }}
    >
      <Dialog
        open={open}
        onOpenChange={(open) => {
          if (!open && isConfirming) {
            respondToRelayClientInstallConfirmation(false);
          }
        }}
        onOpenChangeComplete={(open) => {
          if (!open) {
            completeRelayClientInstallDialogClose();
          }
        }}
      >
        <DialogPopup className="max-w-md" showCloseButton={isConfirming}>
          <DialogHeader>
            <DialogTitle>
              {isInstalling
                ? gt`Downloading Cloudflare’s connection tool`
                : gt`Download Cloudflare’s connection tool?`}
            </DialogTitle>
            <DialogDescription>
              {gt`Matter Connect uses cloudflared to give this machine its web address. Version ${{ version: view.status === "idle" ? "" : view.version }}.`}
            </DialogDescription>
          </DialogHeader>
          {isInstalling ? (
            <DialogPanel scrollFade={false}>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <p aria-live="polite" className="font-medium text-foreground">
                    {activeStep ? m(activeStep.label) : null}
                  </p>
                  <p className="shrink-0 tabular-nums text-muted-foreground">
                    {gt`${{ step: activeStepIndex + 1 }} of ${{ total: installSteps.length }}`}
                  </p>
                </div>
                <progress
                  aria-label={gt`Download progress`}
                  className="h-2 w-full appearance-none overflow-hidden rounded-full bg-muted forced-colors:border [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-primary forced-colors:[&::-moz-progress-bar]:bg-[Highlight] [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-primary forced-colors:[&::-webkit-progress-value]:bg-[Highlight]"
                  max={installSteps.length}
                  value={activeStepIndex + 1}
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  <T>Keep Matter open until it’s done.</T>
                </p>
              </div>
            </DialogPanel>
          ) : null}
          {isConfirming ? (
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => respondToRelayClientInstallConfirmation(false)}
              >
                <T>Cancel</T>
              </Button>
              <DialogAction onClick={() => respondToRelayClientInstallConfirmation(true)}>
                <T>Download</T>
              </DialogAction>
            </DialogFooter>
          ) : null}
        </DialogPopup>
      </Dialog>
    </DialogWindow>
  );
}
