import {
  type AtomCommand,
  createEnvironmentRpcCommand,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  DESIGN_CANVAS_DISABLED_CODE,
  EnvironmentId,
  MATTER_DESIGN_WS_METHODS,
  type AddonListResponse,
  type CanvasAssetData,
  type CanvasCommentChangeInput,
  type CanvasWork,
  type CanvasWorkSummary,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { connectionAtomRuntime } from "../../../../connection/runtime";
import { appAtomRegistry } from "../../../../state/atom-registry";
import type { LoadedDesignAsset } from "../canvas/designFrameHtml";
import { useMachinesJson } from "./matterHttp";

const MATTER_DESIGN_ADDON_ID = "matter-design";

/**
 * Connected machines with the Matter Design add-on on, read from `/api/mattr/addons`. The Canvas
 * tab shows only while one has it. Reads again when `reloadKey` or the connected set changes.
 */
export function useMatterDesignMachines(reloadKey = 0) {
  const { loading, machines } = useMachinesJson<AddonListResponse>("/api/mattr/addons", reloadKey);
  return {
    loading,
    machines: machines.filter((machine) =>
      machine.value.addons.some(
        (addon) => addon.manifest.id === MATTER_DESIGN_ADDON_ID && addon.state.enabled,
      ),
    ),
  };
}

// The phone never subscribes to `matterDesign.subscribe`: the server counts every subscriber as
// a window that can render screenshots for agents, and a phone can't answer those. It reads
// again when a screen comes into view or is pulled to refresh instead.
const M = MATTER_DESIGN_WS_METHODS;
const commands = {
  list: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "matter-design:list",
    tag: M.list,
  }),
  get: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "matter-design:get",
    tag: M.get,
  }),
  getAsset: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "matter-design:getAsset",
    tag: M.getAsset,
  }),
  changeComments: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "matter-design:changeComments",
    tag: M.changeComments,
  }),
};

/** Runs one canvas call on a machine; resolves its value or throws its error. */
async function run<W, A, E>(command: AtomCommand<W, A, E>, input: W): Promise<A> {
  const result = await runAtomCommand(appAtomRegistry, command, input, { reportFailure: false });
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

const target = <I>(environmentId: string, input: I) => ({
  environmentId: EnvironmentId.make(environmentId),
  input,
});

/** A message for a failed canvas call; the add-on being off gets words of its own. */
export function describeDesignError(error: unknown, gt: ReturnType<typeof useGT>): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === DESIGN_CANVAS_DISABLED_CODE
  ) {
    return gt`Matter Design was turned off on this machine. Turn it back on in Settings → Add-ons there.`;
  }
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error)
    return String((error as { message: unknown }).message);
  return String(error);
}

export interface DesignMachineWorks {
  readonly environmentId: string;
  readonly label: string;
  readonly works: ReadonlyArray<CanvasWorkSummary>;
  readonly error: string | null;
}

/**
 * Each design machine's works, newest first (the server's order), read again on `reloadKey`.
 * A machine keeps its last list while a read fails.
 */
export function useDesignLibrary(reloadKey: number) {
  const design = useMatterDesignMachines(reloadKey);
  const machineKey = design.machines.map((machine) => machine.environmentId).join(",");
  const [state, setState] = useState<{
    readonly key: string;
    readonly machines: ReadonlyArray<DesignMachineWorks>;
  } | null>(null);
  const requestKey = `${machineKey}\n${reloadKey}`;
  const machines = useEffectEvent(() => design.machines);
  const gt = useGT();
  const describe = useEffectEvent((error: unknown) => describeDesignError(error, gt));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads each machine's canvas library over its connection
  useEffect(() => {
    let cancelled = false;
    const targets = machines();
    void Promise.allSettled(
      targets.map((machine) => run(commands.list, target(machine.environmentId, { limit: 100 }))),
    ).then((results) => {
      if (cancelled) return;
      setState((previous) => ({
        key: requestKey,
        machines: targets.map((machine, index) => {
          const result = results[index]!;
          const before = previous?.machines.find(
            (item) => item.environmentId === machine.environmentId,
          );
          return result.status === "fulfilled"
            ? {
                environmentId: machine.environmentId,
                label: machine.label,
                works: result.value.works,
                error: null,
              }
            : {
                environmentId: machine.environmentId,
                label: machine.label,
                works: before?.works ?? [],
                error: describe(result.reason),
              };
        }),
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [requestKey]);
  return {
    /** Still finding which machines have Matter Design, or reading their first lists. */
    loading: design.loading || (machineKey !== "" && state === null),
    refreshing: state !== null && state.key !== requestKey,
    machines: state?.machines ?? [],
    hasDesignMachine: design.machines.length > 0,
  };
}

// The works this session read last, so going back and forth between a work's pages is instant
// and a comment change shows everywhere at once. Each holds every page's layers, so few are kept.
const WORKS_KEPT = 8;
const works = new Map<string, CanvasWork>();
const workListeners = new Set<() => void>();
const workKey = (environmentId: string, workId: string) => `${environmentId}\n${workId}`;
const publishWork = (environmentId: string, work: CanvasWork) => {
  const key = workKey(environmentId, work.id);
  works.delete(key);
  works.set(key, work);
  for (const [oldest] of works) {
    if (works.size <= WORKS_KEPT) break;
    works.delete(oldest);
  }
  for (const listener of workListeners) listener();
};
const subscribeWorks = (listener: () => void) => {
  workListeners.add(listener);
  return () => workListeners.delete(listener);
};

/** One work, read when the screen asks (`reloadKey`) and kept while recently used. */
export function useDesignWork(environmentId: string, workId: string, reloadKey: number) {
  const work = useSyncExternalStore(subscribeWorks, () =>
    works.get(workKey(environmentId, workId)),
  );
  const [status, setStatus] = useState<{
    readonly key: number;
    readonly error: string | null;
  } | null>(null);
  const gt = useGT();
  const describe = useEffectEvent((error: unknown) => describeDesignError(error, gt));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the work over the machine's connection
  useEffect(() => {
    let cancelled = false;
    run(commands.get, target(environmentId, { workId }))
      .then((value) => {
        if (cancelled) return;
        publishWork(environmentId, value);
        setStatus({ key: reloadKey, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setStatus({ key: reloadKey, error: describe(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [environmentId, workId, reloadKey]);
  return {
    work: work ?? null,
    loading: status?.key !== reloadKey,
    error: status?.error ?? null,
  };
}

type CommentOperation = CanvasCommentChangeInput["operation"];

/** Saves one comment change and shows the work the server returns. Throws on failure. */
export async function changeDesignComments(
  environmentId: string,
  workId: string,
  pageId: string,
  operation: CommentOperation,
): Promise<CanvasWork> {
  const work = await run(
    commands.changeComments,
    target(environmentId, { workId, pageId, operation }),
  );
  publishWork(environmentId, work);
  return work;
}

/** A new comment or message ID in the canvas's ID alphabet. */
export function newDesignCommentId(prefix: "c" | "m"): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}${Date.now().toString(36)}${random}`;
}

// Asset bytes, shared by every thumbnail and viewer of a work. Assets are content-addressed and
// never change under an ID, so a read is good for the session; the oldest go past the budget.
const ASSET_BUDGET_CHARS = 48 * 1024 * 1024;
const ASSET_TIMEOUT_MS = 20_000;
const assets = new Map<string, Promise<CanvasAssetData | null>>();
const assetSizes = new Map<string, number>();
let assetChars = 0;

function loadAsset(environmentId: string, workId: string, assetId: string) {
  const key = `${environmentId}\n${workId}\n${assetId}`;
  const cached = assets.get(key);
  if (cached) {
    assets.delete(key);
    assets.set(key, cached);
    return cached;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = Promise.race([
    run(commands.getAsset, target(environmentId, { workId, assetId })),
    // A read that never answers draws the frame without the asset rather than spinning forever.
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Asset read timed out")), ASSET_TIMEOUT_MS);
    }),
  ])
    .finally(() => clearTimeout(timer))
    .then(
      (asset) => {
        // Dropped while it loaded: the caller still gets it, but the budget never counted it.
        if (assets.get(key) !== read) return asset;
        assetSizes.set(key, asset.data.length);
        assetChars += asset.data.length;
        for (const [oldest] of assets) {
          if (assetChars <= ASSET_BUDGET_CHARS) break;
          // Reads still in flight have no size yet and stay.
          if (oldest === key || !assetSizes.has(oldest)) continue;
          assetChars -= assetSizes.get(oldest)!;
          assetSizes.delete(oldest);
          assets.delete(oldest);
        }
        return asset;
      },
      () => {
        // A missing or unreadable asset draws as absent, as on the canvas; a later read retries.
        if (assets.get(key) === read) assets.delete(key);
        return null;
      },
    );
  assets.set(key, read);
  return read;
}

/** The assets a frame needs, by ID, with the work's details of each; missing ones are left out. */
export async function loadDesignAssets(
  environmentId: string,
  work: Pick<CanvasWork, "id" | "assets">,
  ids: readonly string[],
): Promise<Map<string, LoadedDesignAsset>> {
  const loaded = await Promise.all(ids.map((id) => loadAsset(environmentId, work.id, id)));
  return new Map(
    loaded.flatMap((asset, index) => {
      const id = ids[index]!;
      const meta = work.assets?.find((item) => item.id === id);
      return asset && meta
        ? [[id, { ...meta, mimeType: asset.mimeType, data: asset.data }] as const]
        : [];
    }),
  );
}
