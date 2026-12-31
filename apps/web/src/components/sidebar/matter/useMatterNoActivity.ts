import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { useQuietRunSince } from "../../../hooks/useQuietRunSince";
import { useQuietThreadShell } from "../../../state/entities";

/**
 * When a working row's agent last sent anything, once it has been quiet long enough for upstream's
 * row to say "No activity"; null otherwise.
 */
export function useMatterNoActivity(ref: ScopedThreadRef, working: boolean): string | null {
  const shell = useQuietThreadShell(working ? ref : null);
  const quietSince = useQuietRunSince(ref.environmentId, shell);
  return working ? quietSince : null;
}
