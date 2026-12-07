import { waitingBotComputers } from "../api/matterBots";
import { matterNavigationRef } from "../navigation/matterLinking";

export function openWaitingComputer() {
  const [waiting] = waitingBotComputers();
  if (!waiting || !matterNavigationRef.isReady()) return false;
  matterNavigationRef.navigate("BotComputer", {
    environmentId: waiting.environmentId,
    botId: waiting.bot.id,
  });
  return true;
}
