import { createContext } from "react";

/** A page under this height (the Duo folded and held sideways) keeps only what must show. */
export const SHORT_PAGE = 500;

/**
 * A card waiting for an answer needs the whole page, so what stands around it gives way. The card
 * then says itself that its machine is away.
 */
export const CrampedChatContext = createContext(false);
