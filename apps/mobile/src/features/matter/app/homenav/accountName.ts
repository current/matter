import { useAuth, useUser } from "@clerk/expo";
import { useEffect } from "react";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { createDeviceChoice } from "../ui/deviceChoice";

/** The last first name this device knew, so a launch draws it before the account has loaded. */
const lastName = createDeviceChoice<string | null>({
  fileName: "matter-account-name.json",
  parse: (text) => {
    const name: unknown = text === null ? null : JSON.parse(text);
    return typeof name === "string" && name !== "" ? name : null;
  },
  serialize: (name) => JSON.stringify(name),
  fallback: null,
});

/** The account's first name; null signed out, undefined until the account has answered. */
function useLiveFirstName(): string | null | undefined {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  if (!isLoaded) return undefined;
  if (!isSignedIn) return null;
  return user ? user.firstName?.trim() || null : undefined;
}

function useSignedInFirstName(): string | null {
  const live = useLiveFirstName();
  const last = lastName.useChoice().value;
  return live === undefined ? last : live;
}

function useSaveSignedInFirstName(): void {
  const live = useLiveFirstName();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the account's name on the device for the next launch, and removes it on sign-out
  useEffect(() => {
    if (live !== undefined) lastName.set(live);
  }, [live]);
}

/**
 * The signed-in Matter Connect account's first name, as Home's greeting reads it. A build without
 * Matter Connect has no Clerk provider, so it never asks; the choice is fixed for the build.
 */
export const useAccountFirstName: () => string | null = hasCloudPublicConfig()
  ? useSignedInFirstName
  : () => null;

/** Mounted once by the shell, so a sign-out clears the name whatever page shows. */
export const useSaveAccountFirstName: () => void = hasCloudPublicConfig()
  ? useSaveSignedInFirstName
  : () => undefined;
