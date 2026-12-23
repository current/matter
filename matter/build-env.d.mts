type ConnectEnv = {
  readonly T3CODE_RELAY_URL: string;
  readonly T3CODE_CLERK_PUBLISHABLE_KEY: string;
  readonly T3CODE_CLERK_JWT_TEMPLATE: string;
  readonly T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: string;
};

export declare const BUILD_ENV: {
  readonly CSC_IDENTITY_AUTO_DISCOVERY: string;
  readonly T3CODE_DESKTOP_UPDATE_REPOSITORY: string;
};
export declare function connectBuildEnv(
  env: Record<string, string | undefined>,
): Partial<ConnectEnv>;
export declare function localConnectEnv(file?: string): Partial<ConnectEnv>;
export declare function nodeSpec(checkout: string): string;
