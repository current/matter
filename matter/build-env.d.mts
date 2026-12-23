type ConnectEnv = {
  readonly T3CODE_RELAY_URL: string;
  readonly T3CODE_CLERK_PUBLISHABLE_KEY: string;
  readonly T3CODE_CLERK_JWT_TEMPLATE: string;
  readonly T3CODE_CLERK_CLI_OAUTH_CLIENT_ID: string;
};

type LocalMobileEnv = {
  readonly T3CODE_IOS_APPLE_TEAM_ID?: string;
  readonly T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID?: string;
};

export declare const BUILD_ENV: Partial<ConnectEnv> &
  LocalMobileEnv & {
    readonly CSC_IDENTITY_AUTO_DISCOVERY: string;
    readonly T3CODE_DESKTOP_UPDATE_REPOSITORY: string;
  };
export declare function connectBuildEnv(
  env: Record<string, string | undefined>,
): Partial<ConnectEnv>;
