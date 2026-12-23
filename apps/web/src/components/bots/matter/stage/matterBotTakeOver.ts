export type MatterBotTakeOverRequest = { readonly requestedAt: number };

/** @public One click's request to take control in the stage. Expires unused after 30 seconds. */
export function requestMatterBotTakeOver(): MatterBotTakeOverRequest {
  return Object.freeze({ requestedAt: Date.now() });
}
