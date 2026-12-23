import { useClaudeCloudDialog } from "../addons/claudeCloudApi";
import { onDemand, useLoadedAfterFirstScreen, useOnceWanted } from "../lib/matterOnDemand";
import { useMatterNewBotOpen } from "./bots/matter/matterNewBotStore";
import { useMatterNewRoomHost } from "./bots/matter/matterNewRoomStore";
import { useMatterThreadRecapRequest } from "./chat/matterThreadRecapStore";
import { MatterDesignEventBridge } from "./matterDesign/useCanvasLibrary";

const Island = onDemand(() =>
  import("../island/MatterIslandHost").then((module) => module.MatterIslandHost),
);
const VoiceInputIndicator = onDemand(() =>
  import("./chat/GlobalVoiceInputIndicator").then((module) => module.GlobalVoiceInputIndicator),
);
const NewBot = onDemand(() =>
  import("./bots/matter/MatterNewBotDialog").then((module) => module.MatterNewBotHost),
);
const NewRoom = onDemand(() =>
  import("./bots/matter/MatterBotRoomSettings").then((module) => module.MatterNewRoomHost),
);
const Recap = onDemand(() =>
  import("./chat/MatterThreadRecap.matter").then((module) => module.MatterThreadRecap),
);
const CloudModal = onDemand(() =>
  import("./cloud/ClaudeCloudModal").then((module) => module.ClaudeCloudModalHost),
);

/**
 * Matter's app-wide hosts, mounted once in the chat layout. Dialogs load when they first open.
 * The Island and Voice Mode host answers shortcuts and probes the speech services, and dictation
 * must outlive the page it began on, so those two load by themselves right after the first screen.
 */
export function MatterChatHosts({ modalOpen }: { readonly modalOpen: boolean }) {
  const island = useLoadedAfterFirstScreen(Island);
  const voiceInput = useLoadedAfterFirstScreen(VoiceInputIndicator);
  const newBot = useOnceWanted(useMatterNewBotOpen() !== null);
  const newRoom = useOnceWanted(useMatterNewRoomHost() !== null);
  const recap = useMatterThreadRecapRequest();
  const cloud = useOnceWanted(useClaudeCloudDialog() !== null);
  return (
    <>
      {voiceInput ? <VoiceInputIndicator hidden={modalOpen} /> : null}
      {island ? <Island /> : null}
      <MatterDesignEventBridge />
      {newBot ? <NewBot /> : null}
      {newRoom ? <NewRoom /> : null}
      {recap ? <Recap recap={recap} /> : null}
      {cloud ? <CloudModal /> : null}
    </>
  );
}
