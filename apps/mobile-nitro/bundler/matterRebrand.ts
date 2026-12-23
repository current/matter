import { connectBuildEnv } from "../../../matter/build-env.mjs";
import { rebrandSource } from "../../../matter/rebrand.ts";
import { loadRepoEnv } from "../../../scripts/lib/public-config.ts";

const MOBILE_NITRO_SOURCE =
  /\/(apps\/mobile-nitro\/src|apps\/mobile\/src\/i18n\/translations|packages\/[^/]+\/src)\//;

interface BuildOptions {
  readonly transform?: { readonly define?: Readonly<Record<string, string>> };
}

/**
 * Rewrites upstream's product names and mobile i18n catalogs in Nitro UI bundles at build time,
 * and injects Matter Connect configuration from the build environment.
 */
export default function matterRebrand() {
  return {
    name: "matter:rebrand-mobile-nitro",
    options(options: BuildOptions) {
      if (process.env.VITEST) return null;
      const connectEnv = connectBuildEnv(loadRepoEnv());
      return {
        ...options,
        transform: {
          ...options.transform,
          define: {
            ...options.transform?.define,
            __MATTER_CLERK_PUBLISHABLE_KEY__: JSON.stringify(
              connectEnv.T3CODE_CLERK_PUBLISHABLE_KEY?.trim() ?? "",
            ),
            __MATTER_CLERK_JWT_TEMPLATE__: JSON.stringify(
              connectEnv.T3CODE_CLERK_JWT_TEMPLATE?.trim() ?? "",
            ),
            __MATTER_RELAY_URL__: JSON.stringify(connectEnv.T3CODE_RELAY_URL?.trim() ?? ""),
          },
        },
      };
    },
    transform(code: string, id: string) {
      if (process.env.VITEST) return null;
      const path = id.split("?")[0] ?? id;
      if (path.includes("/node_modules/") || !MOBILE_NITRO_SOURCE.test(path)) return null;
      if (!/\.(ts|tsx|json)$/.test(path)) return null;
      const next = rebrandSource(code, path);
      return next === code ? null : { code: next, map: null };
    },
  };
}
