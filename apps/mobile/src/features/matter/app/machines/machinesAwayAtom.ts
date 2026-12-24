import { createMachinesAwayAtom } from "@t3tools/client-runtime/matter/machines-away";

import { environmentCatalog } from "../../../../connection/catalog";
import { environmentPresentations } from "../../../../state/presentation";

/** The machines that can't be reached: what waits on the user there can't be answered. */
export const machinesAwayAtom = createMachinesAwayAtom({
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  presentationAtom: environmentPresentations.presentationAtom,
});
