// Escaped so the build-time rebrand, which turns the product name into "Matter", leaves it alone.
export const T3_CODE_NAME = "T3\u00a0Code";

export interface T3CodeImportOffer {
  readonly projectCount: number;
  readonly chatCount: number;
  readonly projectNames: ReadonlyArray<string>;
}

/**
 * Projects and chats found in a T3 Code install on this computer, or null.
 * Stand-in until the server can look for one: development builds show sample counts and copy
 * nothing, production builds never offer it.
 */
export function t3CodeImportOffer(): T3CodeImportOffer | null {
  return import.meta.env.DEV && import.meta.env.MODE !== "test" ? SAMPLE_OFFER : null;
}

const SAMPLE_OFFER: T3CodeImportOffer = {
  projectCount: 14,
  chatCount: 212,
  projectNames: ["harbor", "field-notes", "tidepool"],
};
