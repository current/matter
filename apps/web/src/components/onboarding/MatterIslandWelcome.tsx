import { T, useGT } from "gt-react";

import { isElectron } from "../../env";
import { updateIslandSettings, useIslandSettings } from "../../island/islandSettingsStore";
import { isMacPlatform } from "../../lib/utils";
import { Button } from "../ui/button";
import { WelcomeSection } from "./WelcomePage";

/** Matter: offers the macOS notch Island on the welcome page instead of enabling it at launch. */
export function MatterIslandWelcome() {
  const gt = useGT();
  const island = useIslandSettings();
  if (
    !isElectron ||
    typeof navigator === "undefined" ||
    !isMacPlatform(navigator.platform) ||
    typeof window === "undefined" ||
    !window.desktopBridge?.island
  ) {
    return null;
  }
  return (
    <WelcomeSection title={gt`Matter Island`}>
      <div className="flex min-h-10 items-center gap-3 py-1 pl-8" data-matter-island-welcome="">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">
            <T>See your agents in the notch</T>
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <T>Press Control twice to open it over any app.</T>
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant={island.enabled ? "secondary" : "outline"}
          aria-pressed={island.enabled}
          onClick={() => updateIslandSettings({ enabled: !island.enabled })}
        >
          {island.enabled ? gt`Turn off` : gt`Turn on`}
        </Button>
      </div>
    </WelcomeSection>
  );
}
