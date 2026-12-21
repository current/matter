import type { DesktopDockIcon as AppIcon } from "@t3tools/contracts";
import { requireOptionalNativeModule } from "expo";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Alert, Image } from "react-native";

import { MSection } from "../../ui/MList";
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

export function AppIconSection() {
  const gt = useGT();
  const [selected, setSelected] = useState<AppIcon | null>(null);
  const [busy, setBusy] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- UIKit owns and persists the Home Screen icon, so read it whenever Appearance opens.
  useEffect(() => {
    let active = true;
    void native?.getMatterAppIcon?.().then(
      (icon) => {
        if (active) setSelected(icon);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, []);

  const changeIcon = native?.setMatterAppIcon;
  if (!selected || !changeIcon) return null;

  const choose = (icon: AppIcon) => {
    if (busy || icon === selected) return;
    setBusy(true);
    void changeIcon(icon)
      .then(
        () => setSelected(icon),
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
    <MSection header={gt`App Icon`} iconInset>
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
          disabled={busy}
          onPress={() => choose(icon)}
        />
      ))}
    </MSection>
  );
}
