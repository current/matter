import { hasCloudPublicConfig, readBuildTimeValue } from "../../cloud/hasCloudPublicConfig.ts";

declare const __MATTER_BUILD_SHARE_URL__: string | undefined;

export function parseShareHostOrigin(value: string): string | null {
  if (!URL.canParse(value)) return null;
  const { protocol, hostname, origin } = new URL(value);
  const isLoopback = hostname === "localhost" || hostname === "127.0.0.1";
  return protocol === "https:" || (protocol === "http:" && isLoopback) ? origin : null;
}

/** Matter's page host (infra/share). Null in a build without it or without Matter Connect. */
export const shareHostOrigin = hasCloudPublicConfig
  ? parseShareHostOrigin(
      process.env.MATTER_SHARE_URL?.trim() ||
        readBuildTimeValue(
          typeof __MATTER_BUILD_SHARE_URL__ === "undefined"
            ? undefined
            : __MATTER_BUILD_SHARE_URL__,
        ),
    )
  : null;
