import { isDesignFrameLiveUrl } from "@t3tools/contracts/matterDesign/designLiveUrl";

const BARE_HOST = /^(?:\[[0-9a-f:]+\]|[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::\d{1,5})?(?:[/?#]|$)/i;
const LOCAL_HOST =
  /^(?:localhost|[^/:]+\.localhost|[^/:]+\.local|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::|\/|\?|#|$)/i;

/**
 * What the user typed in Live page as a link the frame can store, or null when it is none.
 * A bare host gets a scheme the way a browser's address bar would: http for this machine and
 * the local network, https elsewhere. A single word without a dot or port stays invalid.
 */
export function liveUrlFromInput(text: string): string | null {
  const value = text.trim();
  if (isDesignFrameLiveUrl(value)) return value;
  if (!BARE_HOST.test(value)) return null;
  const local = LOCAL_HOST.test(value);
  const host = value.split(/[/?#]/, 1)[0]!;
  if (!local && !host.includes(".") && !host.includes(":")) return null;
  const url = `${local ? "http" : "https"}://${value}`;
  return isDesignFrameLiveUrl(url) ? url : null;
}
