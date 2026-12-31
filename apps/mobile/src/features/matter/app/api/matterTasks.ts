import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useMemo } from "react";

import { useEnvironments } from "../../../../state/environments";
import { environmentSession } from "../../../../state/session";
import { useMatterTasks } from "../../tasks/useMatterTasks";

export { matterTasksActions } from "../../tasks/useMatterTasks";

// The machines last read, so a sheet or a second screen opening doesn't read every list again.
let readKey = "";

/**
 * Every connected machine's task board (`/api/mattr/tasks`), merged, with the classic tab's
 * optimistic writes. A machine reads as connected before its prepared connection settles, so
 * the lists load again once each one can actually be asked.
 */
export function useMachineTasks() {
  const tasks = useMatterTasks();
  const { environments } = useEnvironments();
  const connectedKey = environments
    .filter((environment) => environment.connection.phase === "connected")
    .map((environment) => environment.environmentId)
    .join(",");
  const preparedAtom = useMemo(
    () =>
      Atom.make((get) =>
        connectedKey
          .split(",")
          .filter(
            (environmentId) =>
              environmentId !== "" &&
              Option.isSome(
                get(environmentSession.preparedConnectionValueAtom(environmentId as EnvironmentId)),
              ),
          )
          .join(","),
      ),
    [connectedKey],
  );
  const preparedKey = useAtomValue(preparedAtom);
  const failed = tasks.errors.length > 0;
  const refresh = useEffectEvent(() => void tasks.refresh());
  const refreshFailed = useEffectEvent(() => failed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a cold launch connects machines before their prepared connections exist, so the first read fails until they do
  useEffect(() => {
    // A list that failed is read again whenever a screen asks for it.
    if (preparedKey === readKey && !refreshFailed()) return;
    readKey = preparedKey;
    if (preparedKey !== "") refresh();
  }, [preparedKey]);
  // A machine still on its way in may yet bring tasks, so the list isn't empty until it settles.
  // One retrying after a lost connection may never come back, so it doesn't hold the list.
  const settling = environments.some((environment) =>
    SETTLING_PHASES.has(environment.connection.phase),
  );
  return { ...tasks, settling };
}

const SETTLING_PHASES: ReadonlySet<string> = new Set(["connecting", "preparing", "synchronizing"]);
