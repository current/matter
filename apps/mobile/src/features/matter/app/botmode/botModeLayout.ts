/** The bar's geometry: 60pt tall, 21pt from each side and from the bottom, where iOS floats its tab bar. */
export const BOT_BAR = { height: 60, side: 21, bottom: 21, gap: 6 } as const;

/** What a page keeps clear under its last row so it can scroll out from under the bar. */
export const BOT_BAR_RESERVED = BOT_BAR.height + BOT_BAR.bottom + 28;

/** The bar and its menu keep to a phone's width, centred, on the Duo's inner display and iPad. */
export const BOT_BAR_COLUMN = 440;
