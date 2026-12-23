import { MATTER_MARK_PATH } from "@t3tools/shared/matterMark";
import { rawAsset } from "../rawAsset.ts";

export type LoopbackAuthorizationStage = "dev" | "nightly" | "latest";

declare const __T3CODE_BUILD_CHANNEL__: "nightly" | "latest" | undefined;

function resolveLoopbackAuthorizationStage(): LoopbackAuthorizationStage {
  return typeof __T3CODE_BUILD_CHANNEL__ === "undefined" ? "dev" : __T3CODE_BUILD_CHANNEL__;
}

const template = rawAsset("cloud/cliAuth.raw.html");

const stageBrands = {
  dev: "Matter (Dev)",
  nightly: "Matter (Nightly)",
  latest: "Matter",
} as const satisfies Record<LoopbackAuthorizationStage, string>;

const MATTER_FAVICON_DATA_URI =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="226" fill="#121215"/><path fill="#e1e7ff" transform="translate(223 194) scale(.893)" fill-rule="evenodd" d="${MATTER_MARK_PATH}"/></svg>`,
  );

export function renderLoopbackAuthorizationCompleteHtml(
  stage: LoopbackAuthorizationStage = resolveLoopbackAuthorizationStage(),
): string {
  const stageBrand = stageBrands[stage];

  return template
    .replaceAll("__stage__", stage)
    .replace("__brand__", stageBrand)
    .replace("__favicon__", MATTER_FAVICON_DATA_URI);
}
