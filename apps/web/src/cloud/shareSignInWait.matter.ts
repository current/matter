import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/** The computer a person pressed Sign in for. Signing in can close the dialog that asked. */
let waitingFor: EnvironmentId | null = null;

export const waitForShareSignIn = (environmentId: EnvironmentId) => {
  waitingFor = environmentId;
};
/** Every sign-in that starts anywhere calls this first, so an abandoned one is forgotten. */
export const clearShareSignInWait = () => {
  waitingFor = null;
};
export const isShareSignInWaitingFor = (environmentId: EnvironmentId) =>
  waitingFor === environmentId;

/** Signing in to publish a page is its own task, so it doesn't lead to setting up Connect. */
export const isShareSignInWaiting = () => waitingFor !== null;
