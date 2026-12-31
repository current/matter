import { MatterArtifactShareOrigin } from "@t3tools/contracts/matterArtifactLinks";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState } from "react";

import type { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const validOrigin = Schema.is(MatterArtifactShareOrigin);

export function ArtifactDomainRow({
  value,
  disabled,
  update,
}: {
  value: string;
  disabled: boolean;
  update: ReturnType<typeof useUpdateEnvironmentSettings>;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [draft, setDraft] = useState(value);
  const [pending, setPending] = useState(false);
  const origin = draft.trim().toLowerCase();
  const valid = validOrigin(origin);
  const invalid = !!origin && !valid;
  const save = (customShareDomain: string | null) => {
    setPending(true);
    update(
      { customShareDomain },
      {
        onFailed: () => setPending(false),
        onSaved: () => {
          setDraft(customShareDomain ?? "");
          setPending(false);
        },
      },
    );
  };
  return (
    <SettingsRow
      {...searchableSetting("matter-artifact-custom-domain")}
      description={gt`Point a reverse proxy or Cloudflare Tunnel at this Matter server to serve shared artifacts at /:slug.`}
      resetAction={
        !disabled && value ? (
          <SettingResetButton
            ariaLabel={gt`Reset artifact custom domain to default`}
            onClick={() => save(null)}
          />
        ) : null
      }
    >
      <form
        className="flex flex-col gap-2 pt-2 pb-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled && !pending && valid && origin !== value) save(origin);
        }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-44 flex-1">
            <Input
              size="compact"
              aria-label={gt`Artifact custom domain`}
              aria-invalid={invalid}
              placeholder="https://docs.example.com"
              autoCapitalize="none"
              spellCheck={false}
              disabled={disabled || pending}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
          </div>
          <Button
            type="button"
            size="compact"
            variant="ghost"
            disabled={disabled || pending || (!value && !draft)}
            onClick={() => (value ? save(null) : setDraft(""))}
          >{gt`Clear`}</Button>
          <Button
            type="submit"
            size="compact"
            disabled={disabled || pending || !valid || origin === value}
          >{gt`Save`}</Button>
        </div>
        {invalid ? (
          <p
            role="alert"
            className="text-xs text-destructive-foreground"
          >{gt`Enter an HTTPS origin without a path or trailing slash.`}</p>
        ) : (
          <p className="text-xs wrap-anywhere text-muted-foreground select-text">
            {(origin || "https://docs.example.com") + "/my-doc"}
          </p>
        )}
      </form>
    </SettingsRow>
  );
}
