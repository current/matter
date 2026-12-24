import { BOT_PINS_STORAGE_KEY, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import * as Schema from "effect/Schema";

import { createDeviceChoice } from "../ui/deviceChoice";

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ [BOT_PINS_STORAGE_KEY]: Schema.Array(Schema.String) })),
);

const pins = createDeviceChoice<readonly string[]>({
  fileName: "matter-bot-pins.json",
  parse: (text) => (text === null ? [] : decode(text)[BOT_PINS_STORAGE_KEY]),
  serialize: (value) => JSON.stringify({ [BOT_PINS_STORAGE_KEY]: value }),
  fallback: [],
});

export function useBotPins() {
  return pins.useChoice().value;
}

export function setBotPinned(key: string, pinned: boolean) {
  pins.set(withBotPin(pins.get().value, key, pinned));
}
