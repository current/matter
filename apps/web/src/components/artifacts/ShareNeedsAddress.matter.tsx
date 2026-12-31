import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { Button } from "../ui/button";

/** Shown where a link would only open on this computer. */
export function ShareNeedsAddress({ environmentId }: { environmentId: EnvironmentId | null }) {
  const gt = useGT();
  const router = useRouter();
  return (
    <div className="grid justify-items-start gap-2">
      <div>
        <p className="font-medium text-foreground">{gt`Share needs a public address`}</p>
        <p>{gt`A link made here would only open on this machine. Set up an address others can reach, or send a copy.`}</p>
      </div>
      <Button
        size="compact"
        variant="outline"
        onClick={() =>
          void router.navigate({
            to: "/settings/access",
            search: environmentId ? { machine: environmentId } : {},
            hash: "artifact-domain",
          })
        }
      >{gt`Set up`}</Button>
    </div>
  );
}
