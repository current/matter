// Set by bundler/matterConnect.ts. A build without a Matter Connect deployment gets no values.
declare const __MATTER_CONNECT__: Readonly<Record<string, string | undefined>> | undefined;

const connect = typeof __MATTER_CONNECT__ === "undefined" ? {} : __MATTER_CONNECT__;

export const CLERK_PUBLISHABLE_KEY = connect.T3CODE_CLERK_PUBLISHABLE_KEY ?? "";
export const CLERK_RELAY_JWT_TEMPLATE = connect.T3CODE_CLERK_JWT_TEMPLATE ?? "";
export const RELAY_URL = connect.T3CODE_RELAY_URL ?? "";
/** Without this, the app shows nothing of Matter Connect. */
export const hasCloudPublicConfig = RELAY_URL !== "";
