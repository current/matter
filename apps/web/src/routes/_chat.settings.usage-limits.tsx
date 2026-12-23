import { createFileRoute } from "@tanstack/react-router";
import { MatterUsageLimitsSettings } from "../components/settings/MatterUsageLimitsSettings";

export const Route = createFileRoute("/_chat/settings/usage-limits")({
  component: MatterUsageLimitsSettings,
});
