import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import {
  connectionDiagnosisText,
  pullRequestRoutingConnectionKey,
  pullRequestRoutingPermissionFor,
  type ConnectionDiagnosis,
  type PullRequestRoutingPermission,
} from "@t3tools/client-runtime/connection";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { peerLinkHealth } from "@t3tools/client-runtime/state/peerLinks";
import { AuthAccessReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { msg, useGT, useMessages, plural, part, type Msg } from "gt-react-native";
import { useCallback, useContext, useState } from "react";
import { AppState } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { environmentCatalog } from "../../../../connection/catalog";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../../../lib/openExternalUrl";
import { useEnvironmentServerConfig } from "../../../../state/entities";
import { peerLinkEnvironment } from "../../../../state/peerLinks";
import { useEnvironmentQuery } from "../../../../state/query";
import { useEnvironmentScope } from "../../../../state/session";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { MMenuRow, MLeading } from "../settings/kit/MSettingsRows";
import { MRow, MSection } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";

/** Why a machine isn't answering: each hop checked, then what to try. */
export function MachineDiagnosisSection(props: {
  readonly hostLabel: string;
  readonly diagnosis: ConnectionDiagnosis;
}) {
  const gt = useGT();
  const { diagnosis } = props;
  return (
    <>
      <MSection header={gt`Diagnosis`} footer={diagnosis.headline} iconInset>
        {diagnosis.hops.map((hop) => (
          <MRow
            key={hop.hop}
            leading={
              <MLeading>
                <MSymbol
                  name={
                    hop.result === "ok"
                      ? "checkmark.circle.fill"
                      : hop.result === "failed"
                        ? "xmark.circle.fill"
                        : "circle.dashed"
                  }
                  size={20}
                  type="hierarchical"
                  color={
                    hop.result === "ok"
                      ? "green"
                      : hop.result === "failed"
                        ? "red"
                        : "tertiaryLabel"
                  }
                />
              </MLeading>
            }
            title={hop.label}
            value={
              hop.result === "failed"
                ? gt`Failed`
                : hop.result === "unchecked"
                  ? gt`Not checked`
                  : null
            }
          />
        ))}
      </MSection>
      <MSection header={gt`What to Try`} iconInset>
        {diagnosis.steps.map((step, index) => (
          <MRow
            key={step}
            leading={
              <MLeading>
                <MSymbol
                  name={`${index + 1}.circle` as "1.circle"}
                  size={20}
                  color="secondaryLabel"
                />
              </MLeading>
            }
            title={step}
          />
        ))}
      </MSection>
      <MSection footer={gt`Copies the technical details for a bug report.`}>
        <MRow
          action
          title={gt`Copy Diagnostics`}
          accessory="none"
          onPress={() =>
            copyTextWithHaptic(connectionDiagnosisText(props.hostLabel, diagnosis), {
              target: "connection-diagnostics",
            })
          }
        />
        {diagnosis.moreInfoUrl ? (
          <MRow
            action
            title={gt`More Info`}
            accessory="none"
            onPress={() => void tryOpenExternalUrl(diagnosis.moreInfoUrl!)}
          />
        ) : null}
      </MSection>
    </>
  );
}

const ROUTING_CHOICES: ReadonlyArray<{
  readonly value: PullRequestRoutingPermission;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    value: "off",
    label: msg({ context: "pull request routing permission" })`Off`,
    description: msg("Keep source control requests on this machine."),
  },
  {
    value: "read",
    label: msg("Read PRs"),
    description: msg("Share PR data with other enabled machines."),
  },
  {
    value: "read-write",
    label: msg("Read and Act"),
    description: msg(
      "Actions may use broader source control permissions than the original machine.",
    ),
  },
];

/** Whether this machine shares pull request data and source control access with the others. */
export function MachinePullRequestRoutingSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const permissions = useAtomValue(environmentCatalog.pullRequestRoutingPermissionsValueAtom);
  const update = useAtomCommand(environmentCatalog.setPullRequestRoutingPermission);
  const [saving, setSaving] = useState(false);
  const entry = catalog.entries.get(props.environmentId);
  if (entry === undefined || catalog.entries.size < 2) return null;
  const selected = pullRequestRoutingPermissionFor(entry, permissions);
  return (
    <MSection
      footer={gt`Share pull request data and source control access with the other machines you turn this on for. Applies only to this device.`}
    >
      <MMenuRow
        title={gt`Pull Request Routing`}
        choices={ROUTING_CHOICES.map((choice) => ({
          value: choice.value,
          label: m(choice.label),
          description: m(choice.description),
        }))}
        selected={selected}
        disabled={!catalog.isReady || saving || pullRequestRoutingConnectionKey(entry) === null}
        onSelect={(permission) => {
          setSaving(true);
          void update({ environmentId: props.environmentId, permission }).then((result) => {
            setSaving(false);
            if (result._tag === "Failure")
              Dialog.alert(
                gt`Could not save pull request routing`,
                gt`Try again before leaving this screen.`,
              );
          });
        }}
      />
    </MSection>
  );
}

/** Machines this one linked to as peers, and whether each still answers. */
export function MachineLinkedSection(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(props.environmentId);
  const canRead = useEnvironmentScope(props.environmentId, AuthAccessReadScope);
  const supported = canRead && offersLinkedEnvironments(config);
  const listAtom = supported
    ? peerLinkEnvironment.list({ environmentId: props.environmentId, input: {} })
    : null;
  const links = useEnvironmentQuery(listAtom);
  const registry = useContext(RegistryContext);
  // Links change outside this client and the list revalidates only when built, so showing the
  // page and coming back to the app ask again.
  useFocusEffect(
    useCallback(() => {
      if (listAtom === null) return;
      const askAgain = () => {
        if (!registry.get(listAtom).waiting) registry.refresh(listAtom);
      };
      askAgain();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") askAgain();
      });
      return () => subscription.remove();
    }, [listAtom, registry]),
  );
  const [nowMs] = useState(Date.now);
  if (!supported || links.error || !links.data || links.data.links.length === 0) return null;
  const now = DateTime.makeUnsafe(nowMs);
  return (
    <MSection
      header={gt`Linked from ${{ environment: props.environmentLabel }}`}
      footer={gt`Agents on ${{ environment: props.environmentLabel }} can reach these machines.`}
      iconInset
    >
      {links.data.links.map((link) => {
        const health = peerLinkHealth(link, now);
        const ok = health.kind === "reachable" && health.expiresInDays === null;
        const status =
          health.kind === "expired"
            ? gt`Expired. Link it again with a new pairing code.`
            : health.kind === "unreachable"
              ? (health.detail ?? gt`Not answering right now.`)
              : health.kind === "failing"
                ? health.detail
                : health.expiresInDays !== null
                  ? gt`${plural(
                      { count: health.expiresInDays },
                      {
                        one: part`Expires in ${{ count: health.expiresInDays }} day`,
                        other: part`Expires in ${{ count: health.expiresInDays }} days`,
                      },
                    )}`
                  : gt`Reachable`;
        return (
          <MRow
            key={link.environmentId}
            leading={
              <MLeading>
                <MSymbol
                  name={ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill"}
                  size={20}
                  type="hierarchical"
                  color={ok ? "green" : "orange"}
                />
              </MLeading>
            }
            title={link.label}
            subtitle={status}
          />
        );
      })}
    </MSection>
  );
}
