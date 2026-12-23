import { rebrandNitroLinksSource } from "../../../matter/matterLinks.ts";
import { rebrandSource } from "../../../matter/rebrand.ts";

const MOBILE_NITRO_SOURCE =
  /\/(apps\/mobile-nitro\/src|apps\/mobile\/src\/i18n\/translations|packages\/[^/]+\/src)\//;

/**
 * Rewrites upstream's product names and mobile i18n catalogs in Nitro UI bundles at build time.
 */
export default function matterRebrand() {
  return {
    name: "matter:rebrand-mobile-nitro",
    transform(code: string, id: string) {
      if (process.env.VITEST) return null;
      const path = id.split("?")[0] ?? id;
      if (path.includes("/node_modules/") || !MOBILE_NITRO_SOURCE.test(path)) return null;
      if (!/\.(ts|tsx|json)$/.test(path)) return null;
      const next = rebrandNitroLinksSource(rebrandSource(code, path), path);
      return next === code ? null : { code: next, map: null };
    },
  };
}
