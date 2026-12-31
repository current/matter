import { MatterArtifactSlug } from "@t3tools/contracts/matterArtifactLinks";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodeSlug = Schema.decodeUnknownOption(MatterArtifactSlug);

export function artifactSlug(value: string) {
  return value === "" ? undefined : Option.getOrNull(decodeSlug(value));
}

export function artifactLink(origin: string, domain: string | null, slug: string) {
  return domain ? new URL(domain).origin + "/" + slug : new URL(origin).origin + "/a/" + slug;
}
