import { connectBuildEnv } from "../../../matter/build-env.mjs";
import { loadRepoEnv } from "../../../scripts/lib/public-config.ts";

interface BuildOptions {
  readonly transform?: { readonly define?: Readonly<Record<string, string>> };
}

/** Fills `src/cloud/config.ts` with the Matter Connect deployment this build carries, if any. */
export default function matterConnect() {
  return {
    name: "matter:connect-config",
    options(options: BuildOptions) {
      return {
        ...options,
        transform: {
          ...options.transform,
          define: {
            ...options.transform?.define,
            __MATTER_CONNECT__: JSON.stringify(connectBuildEnv(loadRepoEnv())),
          },
        },
      };
    },
  };
}
