import { createFileRoute } from "@tanstack/react-router";
import { ConfirmationsSettingsPanel } from "../components/settings/SettingsPanels";

export const Route = createFileRoute("/_chat/settings/confirmations")({
  component: ConfirmationsSettingsPanel,
});
