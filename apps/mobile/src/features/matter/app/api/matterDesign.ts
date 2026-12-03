import type { AddonListResponse } from "@t3tools/contracts";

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
