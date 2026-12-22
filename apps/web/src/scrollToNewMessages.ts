import {
  DEFAULT_SEND_TO_TOP,
  SEND_TO_TOP_STORAGE_KEY,
} from "@t3tools/client-runtime/matter/chat-scroll";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Per device; keeps the key older versions wrote, so a stored choice carries over. */
export function useScrollToNewMessagesSetting() {
  return useLocalStorage(SEND_TO_TOP_STORAGE_KEY, DEFAULT_SEND_TO_TOP, Schema.Boolean);
}
