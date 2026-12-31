import { MatterArtifactShareOrigin } from "@t3tools/contracts/matterArtifactLinks";
import * as Schema from "effect/Schema";

const validOrigin = Schema.is(MatterArtifactShareOrigin);

export function artifactDomainDraft(value: string | null, draft: string, disabled: boolean) {
  const origin = draft.trim().toLowerCase();
  const valid = validOrigin(origin);
  return {
    invalid: !!origin && !valid,
    save: !disabled && valid && origin !== value ? { customShareDomain: origin } : null,
    clear: !disabled && value ? { customShareDomain: null } : null,
  };
}
