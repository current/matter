import { useAuth, useUser } from "@clerk/expo";

import { hasCloudPublicConfig } from "../../../cloud/publicConfig";

function useSignedInFirstName(): string | null {
  const { isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  return isSignedIn ? user?.firstName?.trim() || null : null;
}

/**
 * The signed-in Matter Connect account's first name, as Home's greeting reads it. A build without
 * Matter Connect has no Clerk provider, so it never asks; the choice is fixed for the build.
 */
export const useAccountFirstName: () => string | null = hasCloudPublicConfig()
  ? useSignedInFirstName
  : () => null;
