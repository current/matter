import { BOT_PINS_STORAGE_KEY, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";

const Pins = Schema.Array(Schema.String);
const EMPTY: readonly string[] = [];

export function useBotPins() {
  const [pins, save] = useLocalStorage(BOT_PINS_STORAGE_KEY, EMPTY, Pins);
  return {
    pins,
    setPinned: (key: string, pinned: boolean) =>
      save((current) => withBotPin(current, key, pinned)),
  };
}
