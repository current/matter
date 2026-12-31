import type { DesktopDockIcon as AppIcon } from "@t3tools/contracts/ipc";
import { requireOptionalNativeModule } from "expo";
import { useGT } from "gt-react-native";
import { useSyncExternalStore, useState } from "react";
import { Alert, Image } from "react-native";

import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterSpace } from "../../ui/tokens";
import { MCheckRow } from "../kit/MSettingsRows";

const native = requireOptionalNativeModule<{
  getMatterAppIcon?: () => Promise<AppIcon | null>;
  setMatterAppIcon?: (icon: AppIcon) => Promise<void>;
}>("T3NativeControls");

const previews = {
  dark: require("../../../../../../../../assets/matter/dark-192.png"),
  "dark-quartz": require("../../../../../../../../assets/matter/dark-quartz-192.png"),
  "light-ink": require("../../../../../../../../assets/matter/light-ink-192.png"),
  light: require("../../../../../../../../assets/matter/light-192.png"),
};

let current: AppIcon | null = null;
let asked = false;
const listeners = new Set<() => void>();

function setCurrent(icon: AppIcon | null) {
  current = icon;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    // UIKit owns and persists the Home Screen icon.
    void native?.getMatterAppIcon?.().then(setCurrent, () => {});
  }
  return () => {
    listeners.delete(listener);
  };
}

/** The Home Screen icon this device shows, read once; Dark, the default, until UIKit answers. */
export function useMatterAppIcon() {
  const icon = useSyncExternalStore(subscribe, () => current);
  return {
    supported: native?.setMatterAppIcon !== undefined,
    icon,
    image: previews[icon ?? "dark"],
  };
}

export function useAppIconName(icon: AppIcon | null): string | null {
  const gt = useGT();
  if (icon === null) return null;
  const quartz = gt`Sunlit Quartz`;
  return {
    dark: gt`Luminous Pearl`,
    "dark-quartz": quartz,
    light: quartz,
    "light-ink": gt`Pure Jet Ink`,
  }[icon];
}

export function AppIconScreen() {
  const gt = useGT();
  const { icon: selected } = useMatterAppIcon();
  const [busy, setBusy] = useState(false);
  const choose = (icon: AppIcon) => {
    if (busy || icon === selected) return;
    setBusy(true);
    void native
      ?.setMatterAppIcon?.(icon)
      .then(
        () => setCurrent(icon),
        () => Alert.alert(gt`Couldn’t change the app icon.`),
      )
      .finally(() => setBusy(false));
  };

  const dark = gt({ context: "dark appearance" })`Dark`;
  const light = gt({ context: "light appearance" })`Light`;
  const quartz = gt`Sunlit Quartz`;
  const options = [
    ["dark", gt`Luminous Pearl`, dark],
    ["dark-quartz", quartz, dark],
    ["light", quartz, light],
    ["light-ink", gt`Pure Jet Ink`, light],
  ] as const;

  return (
    <MGroupedScreen>
      <MSection iconInset>
        {options.map(([icon, title, subtitle]) => (
          <MCheckRow
            key={icon}
            title={title}
            subtitle={subtitle}
            leading={
              <Image
                source={previews[icon]}
                accessibilityIgnoresInvertColors
                accessibilityElementsHidden
                style={{ width: MatterSpace.iconTile, height: MatterSpace.iconTile }}
              />
            }
            checked={selected === icon}
            onPress={() => choose(icon)}
          />
        ))}
      </MSection>
    </MGroupedScreen>
  );
}
