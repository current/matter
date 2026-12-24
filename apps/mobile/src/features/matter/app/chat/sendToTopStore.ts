import {
  DEFAULT_SEND_TO_TOP,
  SEND_TO_TOP_STORAGE_KEY,
  parseStoredSendToTop,
} from "@t3tools/client-runtime/matter/chat-scroll";

import { createDeviceChoice } from "../ui/deviceChoice";

const sendToTop = createDeviceChoice<boolean>({
  fileName: "matter-chat-send-to-top.json",
  parse: parseStoredSendToTop,
  serialize: (value) => JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: value }),
  fallback: DEFAULT_SEND_TO_TOP,
});

export const setSendToTop = sendToTop.set;
/** This device's "Scroll to New Messages". */
export const useSendToTopSetting = sendToTop.useChoice;
