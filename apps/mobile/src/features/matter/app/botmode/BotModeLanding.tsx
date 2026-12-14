import { BotModePages } from "./BotModePages";
import { useBotModeState } from "./botModeStore";

/** Home under Bot Mode: the crew, rooms or today, as the bar's menu chose. */
export function BotModeLanding() {
  return <BotModePages page={useBotModeState().page} />;
}
