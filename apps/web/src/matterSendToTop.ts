import * as Schema from "effect/Schema";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, a sent message rises to the top of the chat and its reply streams in under it. */
const MATTER_SEND_TO_TOP_STORAGE_KEY = "mattr:chat-send-to-top:v1";
/** Tests keep upstream's stick-to-bottom timeline, so its suites see the behaviour they assert on. */
export const DEFAULT_MATTER_SEND_TO_TOP = import.meta.env.MODE !== "test";

export function useMatterSendToTopSetting() {
  return useLocalStorage(
    MATTER_SEND_TO_TOP_STORAGE_KEY,
    DEFAULT_MATTER_SEND_TO_TOP,
    Schema.Boolean,
  );
}

export function useMatterSendToTopEnabled(): boolean {
  return useMatterSendToTopSetting()[0];
}
