/** The bar's geometry: 60pt tall, 21pt from each side and from the bottom, where iOS floats its tab bar. */
export const BOT_BAR = { height: 60, side: 21, bottom: 21, gap: 6 } as const;

/** The fade a page keeps above the bar, so its last row eases out instead of meeting the glass. */
export const BOT_BAR_EDGE_FADE = 28;

/** What a page keeps clear under its last row so it can scroll out from under the bar. */
export const BOT_BAR_RESERVED = BOT_BAR.height + BOT_BAR.bottom + BOT_BAR_EDGE_FADE;

/** The bar and its menu keep to a phone's width, centred, on the Duo's inner display and iPad. */
export const BOT_BAR_COLUMN = 440;
