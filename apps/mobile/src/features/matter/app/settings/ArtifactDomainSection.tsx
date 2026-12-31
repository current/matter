import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isManagedSettingPath } from "@t3tools/contracts/managedPolicy";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import { useGT } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { serverEnvironment } from "../../../../state/server";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { MRow, MSection } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { artifactDomainDraft } from "./artifactDomain";
import { MTextFieldRow } from "./kit/MSettingsRows";

export function ArtifactDomainSection({
  environmentId,
  connected,
}: {
  environmentId: EnvironmentId;
  connected: boolean;
}) {
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const writable = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  if (!config) return null;
  const value = config.settings.customShareDomain ?? null;
  return (
    <DomainForm
      key={JSON.stringify([environmentId, value])}
      environmentId={environmentId}
      value={value}
      disabled={
        !connected || !writable || isManagedSettingPath(config.managedPolicy, "customShareDomain")
      }
    />
  );
}

function DomainForm({
  environmentId,
  value,
  disabled,
}: {
  environmentId: EnvironmentId;
  value: string | null;
  disabled: boolean;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState(value ?? "");
  const [pending, setPending] = useState(false);
  const update = useAtomCommand(serverEnvironment.updateSettings, {
    label: "artifact domain",
    reportFailure: true,
  });
  const { invalid, save, clear } = artifactDomainDraft(value, draft, disabled || pending);
  const commit = async (patch: ServerSettingsPatch | null) => {
    if (!patch) return;
    setPending(true);
    const result = await update({ environmentId, input: { patch } });
    setPending(false);
    if (result._tag === "Failure")
      Dialog.alert(gt`Could not save settings`, gt`Check your connection and try again.`);
  };
  const title = gt`Artifact custom domain`;
  return (
    <MSection
      header={title}
      captionInk={invalid ? MatterColors.errorInk : MatterColors.secondaryInk}
      footer={
        invalid
          ? gt`Enter an HTTPS origin without a path or trailing slash.`
          : gt`Point a reverse proxy or Cloudflare Tunnel at this Matter server to serve shared artifacts at /:slug.`
      }
    >
      <MTextFieldRow
        accessibilityLabel={title}
        value={draft}
        keyboardType="url"
        placeholder="https://docs.example.com"
        disabled={disabled || pending}
        onChangeText={setDraft}
      />
      <MRow
        action
        title={gt`Save`}
        accessory={pending ? "spinner" : "none"}
        disabled={!save}
        onPress={() => void commit(save)}
      />
      {value || draft ? (
        <MRow
          action
          title={gt`Clear`}
          accessory="none"
          disabled={disabled || pending}
          onPress={() => (clear ? void commit(clear) : setDraft(""))}
        />
      ) : null}
    </MSection>
  );
}
