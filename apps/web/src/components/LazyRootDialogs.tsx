import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense, useEffect } from "react";

import { onDemand, useLoadedAfterFirstScreen } from "../lib/matterOnDemand";
import { closeThreadWorkspaceDialog, threadWorkspaceDialogAtom } from "../state/threadWorkspace";
import { finishCustomSnooze, useCustomSnoozeRequest } from "./customSnoozeDialogStore";
import { DialogWindow } from "./DialogWindow";
import { mcpAppDialogRequestAtom } from "./mcp/useInAnotherAppDialogStore";

const LazyCustomSnoozeDialog = lazy(() =>
  import("./CustomSnoozeDialog").then((module) => ({ default: module.CustomSnoozeDialog })),
);
const LazyUseInAnotherAppDialog = lazy(() =>
  import("./mcp/UseInAnotherAppDialog").then((module) => ({
    default: module.UseInAnotherAppDialog,
  })),
);

export function CustomSnoozeDialogHost() {
  const request = useCustomSnoozeRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves any pending snooze request promise with null when the dialog host unmounts
  useEffect(() => () => finishCustomSnooze(null), []);
  if (!request) return null;
  return (
    <DialogWindow onWindowClosed={() => finishCustomSnooze(null)}>
      <Suspense fallback={null}>
        <LazyCustomSnoozeDialog />
      </Suspense>
    </DialogWindow>
  );
}

const ConnectOnboarding = onDemand(() =>
  import.meta.env.MODE === "test"
    ? import("./cloud/ConnectOnboardingDialog").then((module) => module.ConnectOnboardingDialog)
    : import("./cloud/MatterConnectSetup.matter").then((module) => module.MatterConnectSetup),
);

/** Opens by itself after a sign-in, so it loads right after the first screen. */
export function ConnectOnboardingDialogHost() {
  return useLoadedAfterFirstScreen(ConnectOnboarding) ? <ConnectOnboarding /> : null;
}

/** Hosted once at the root, so Cmd-K and Settings can open it from anywhere. */
export function UseInAnotherAppDialogHost() {
  const request = useAtomValue(mcpAppDialogRequestAtom);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyUseInAnotherAppDialog requested={request.environmentId} />
    </Suspense>
  );
}

const ThreadWorkspaceDialog = onDemand(() =>
  import("./chat/ThreadWorkspaceDialog").then((module) => module.ThreadWorkspaceDialogHost),
);

/** Its project picker brings the virtual list library. */
export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  return request === null ? null : (
    <ThreadWorkspaceDialog onUnavailable={() => closeThreadWorkspaceDialog(request)} />
  );
}

const ProjectCloneToasts = onDemand(() =>
  import("./ProjectCloneToastCoordinator").then((module) => module.ProjectCloneToastCoordinator),
);

/** Removing a cloned project reads its drafts, which brings the Markdown reader. */
export function ProjectCloneToastCoordinator() {
  return useLoadedAfterFirstScreen(ProjectCloneToasts) ? <ProjectCloneToasts /> : null;
}
