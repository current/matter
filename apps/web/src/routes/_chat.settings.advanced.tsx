import { createFileRoute } from "@tanstack/react-router";
import { MatterAdvancedSettings } from "../components/settings/MatterAdvancedSettings";

export const Route = createFileRoute("/_chat/settings/advanced")({
  component: MatterAdvancedSettings,
});
