import { useGT } from "gt-react-native";

import { setMatterInterface, useMatterInterface } from "../matterInterfaceStore";
import { MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MatterColors } from "../ui/tokens";

export function DeveloperScreen() {
  const gt = useGT();
  const { value } = useMatterInterface();
  return (
    <MGroupedScreen>
      <MSection
        footer={gt(
          "Shows the previous interface, which has every feature while this one is rebuilt. To come back, turn on New Interface in its Settings → About.",
        )}
      >
        <MSwitchRow
          title={gt("Classic Interface")}
          icon={{ name: "rectangle.on.rectangle", tile: MatterColors.gray }}
          value={value === "classic"}
          onValueChange={(on) => setMatterInterface(on ? "classic" : "matter")}
        />
      </MSection>
    </MGroupedScreen>
  );
}
