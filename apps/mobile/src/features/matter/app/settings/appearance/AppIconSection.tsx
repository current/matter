import { requireOptionalNativeModule } from "expo";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Alert, Image } from "react-native";

import { MSection } from "../../ui/MList";
import { MatterSpace } from "../../ui/tokens";
import { MCheckRow } from "../kit/MSettingsRows";

type AppIcon = "dark" | "light";

const native = requireOptionalNativeModule<{
  getMatterAppIcon?: () => Promise<AppIcon | null>;
  setMatterAppIcon?: (light: boolean) => Promise<void>;
}>("T3NativeControls");

const previews = {
  dark: require("../../../../../../../../assets/matter/dark-192.png"),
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
    void changeIcon(icon === "light")
      .then(
        () => setSelected(icon),
        () => Alert.alert(gt`Couldn’t change the app icon.`),
      )
      .finally(() => setBusy(false));
  };

  return (
    <MSection header={gt`App Icon`} iconInset>
      {(["dark", "light"] as const).map((icon) => (
        <MCheckRow
          key={icon}
          title={
            icon === "dark"
              ? gt({ context: "dark appearance" })`Dark`
              : gt({ context: "light appearance" })`Light`
          }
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
