// Matter Connect public configuration, injected at bundle time from T3CODE_RELAY_URL,
// T3CODE_CLERK_PUBLISHABLE_KEY, and T3CODE_CLERK_JWT_TEMPLATE.
declare const __MATTER_CLERK_PUBLISHABLE_KEY__: string | undefined;
declare const __MATTER_CLERK_JWT_TEMPLATE__: string | undefined;
declare const __MATTER_RELAY_URL__: string | undefined;

export const CLERK_PUBLISHABLE_KEY =
  typeof __MATTER_CLERK_PUBLISHABLE_KEY__ === "string" ? __MATTER_CLERK_PUBLISHABLE_KEY__ : "";
export const CLERK_RELAY_JWT_TEMPLATE =
  typeof __MATTER_CLERK_JWT_TEMPLATE__ === "string" && __MATTER_CLERK_JWT_TEMPLATE__.length > 0
    ? __MATTER_CLERK_JWT_TEMPLATE__
    : "t3-relay";
export const RELAY_URL = typeof __MATTER_RELAY_URL__ === "string" ? __MATTER_RELAY_URL__ : "";
