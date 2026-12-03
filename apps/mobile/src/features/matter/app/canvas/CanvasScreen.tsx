import { useGT } from "gt-react-native";

import { useMatterDesignMachines } from "../api/matterDesign";
import { MRow, MSection } from "../ui/MList";
import { MPlaceholder } from "../ui/MPlaceholder";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";

/**
 * Matter Design's canvases. The tab shows only while a connected machine has the add-on on.
 * Phase 2 (package F) lists works and frames and opens a viewer.
 */
export function CanvasScreen() {
  const gt = useGT();
  const { machines } = useMatterDesignMachines();
  return (
    <MGroupedScreen>
      <MPlaceholder
        symbol="square.on.square.dashed"
        title={gt("Canvas Is Coming")}
        description={gt("Browsing and commenting on your designs is coming to this interface.")}
      />
      {machines.length > 0 ? (
        <MSection header={gt("Matter Design is on")}>
          {machines.map((machine) => (
            <MRow
              key={machine.environmentId}
              leading={<MStatusDot tone="running" />}
              title={machine.label}
            />
          ))}
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}
