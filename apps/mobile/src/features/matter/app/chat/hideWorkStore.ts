import { createDeviceChoice } from "../ui/deviceChoice";

const STORAGE_KEY = "mattr:chat-hide-work:v1";

const hideWork = createDeviceChoice<boolean>({
  fileName: "matter-chat-hide-work.json",
  parse: (text) =>
    text !== null && (JSON.parse(text) as Record<string, unknown> | null)?.[STORAGE_KEY] === true,
  serialize: (value) => JSON.stringify({ [STORAGE_KEY]: value }),
  fallback: false,
});

export const setHideWork = hideWork.set;
/** This device's "Hide Work Details". */
export const useHideWorkSetting = hideWork.useChoice;
