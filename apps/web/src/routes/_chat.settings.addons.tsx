import { createFileRoute } from "@tanstack/react-router";

import { AddonsSettingsPanel } from "../addons/AddonsSettingsPanel";
import { MatterNativeAddonsPanel } from "../components/matter/nativeMac/MatterNativeAddonsPanel";

export const Route = createFileRoute("/_chat/settings/addons")({
  // Tests keep the upstream panel, as they keep upstream's settings layout.
  component: import.meta.env.MODE === "test" ? AddonsSettingsPanel : MatterNativeAddonsPanel,
});
