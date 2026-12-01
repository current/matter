/**
 * Matter Design screenshots paint frames with Chromium's HTML-in-Canvas (`drawElementImage`),
 * which Electron 44 ships behind this Blink runtime feature. Main window only, so pages in
 * preview webviews never get the experimental API.
 */
export const matterDesignCaptureWebPreferences = {
  enableBlinkFeatures: "CanvasDrawElement",
} as const;
