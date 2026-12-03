import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  isManagedSettingPath,
  ProviderInstanceId,
  type ProviderInstanceMutation,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { m } from "../../../../../i18n/messages";
import { serverEnvironment } from "../../../../../state/server";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import {
  claudeConfigDir,
  DEFAULT_CLAUDE_INSTANCE_ID,
  planClaudeAccountSave,
  type ClaudeAccountDraft,
} from "../../../../settings/claude-accounts";
import type { SettingsTarget } from "../../../../settings/settings-environment-filter";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MNoteRow, MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { claudeAccountStatus } from "./ProvidersScreen";
import { useDetailEnvironment } from "./ServerSettingsChrome";
import { useMachineProviders } from "./useProviderAccount";

/** Adds a Claude account on a signed-in config folder, or edits or removes one. */
export function ClaudeAccountScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const route = useMatterRoute<MatterSettingsStackParamList, "ClaudeAccount">();
  const { environment } = useDetailEnvironment(route.params.environmentId);
  const instanceId =
    route.params.instanceId === undefined ? null : ProviderInstanceId.make(route.params.instanceId);
  const provider = useMachineProviders(environment).find(
    (entry) => entry.instanceId === instanceId,
  );
  const title =
    instanceId === null
      ? gt("Add {provider} Account", { provider: "Claude" })
      : (provider?.displayName ?? "Claude");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title names the account, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!environment || (instanceId !== null && !provider)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="person.crop.circle.badge.questionmark"
          title={gt("Account Unavailable")}
          description={gt("Connect this machine to change its accounts.")}
        />
      </MGroupedScreen>
    );
  }
  const instance =
    instanceId === null
      ? undefined
      : environment.serverConfig.settings.providerInstances[instanceId];
  return (
    <ClaudeAccountForm
      environment={environment}
      instanceId={instanceId}
      status={provider ? claudeAccountStatus(gt, provider) : null}
      initial={{ name: instance?.displayName ?? "", configDir: claudeConfigDir(instance) }}
    />
  );
}

function ClaudeAccountForm(props: {
  readonly environment: SettingsTarget;
  readonly instanceId: ProviderInstanceId | null;
  readonly status: string | null;
  readonly initial: ClaudeAccountDraft;
}) {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const { environment, instanceId } = props;
  const mutate = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
    reportDefect: false,
  });
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState(props.initial);
  const adding = instanceId === null;
  const removable =
    instanceId !== null &&
    instanceId !== DEFAULT_CLAUDE_INSTANCE_ID &&
    !isManagedSettingPath(
      environment.serverConfig.managedPolicy,
      `providerInstances.${instanceId}`,
    );

  async function run(mutation: ProviderInstanceMutation) {
    if (pendingRef.current) return false;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const result = await mutate({
      environmentId: environment.environmentId,
      input: { patch: {}, providerInstanceMutation: mutation },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (errorDisplayMessage(failure, m) ?? failure.message)
          : gt("Could not save the {provider} account.", { provider: "Claude" }),
      );
    }
    return false;
  }
  const save = () => {
    const plan = planClaudeAccountSave({
      providerInstances: environment.serverConfig.settings.providerInstances,
      policy: environment.serverConfig.managedPolicy,
      instanceId,
      draft,
    });
    if ("error" in plan) {
      setError(plan.error);
      return;
    }
    void run(plan.mutation).then((saved) => {
      if (!saved) return;
      successHaptic();
      navigation.goBack();
    });
  };
  const remove = () => {
    if (instanceId === null) return;
    const name = draft.name.trim() || props.initial.name || "Claude";
    Dialog.confirm({
      title: gt("Remove {account}?", { account: name }),
      message: gt(
        "It leaves the model picker on {environment}. The config folder and its sign-in stay on the server.",
        { environment: environment.label },
      ),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => {
        void run({ operation: "remove", instanceId }).then((removed) => {
          if (removed) navigation.goBack();
        });
      },
    });
  };
  const changed = draft.name !== props.initial.name || draft.configDir !== props.initial.configDir;

  return (
    <MGroupedScreen keyboard>
      {props.status ? (
        <MSection>
          <MRow title={gt("Status")} value={props.status} />
        </MSection>
      ) : null}
      <MSection
        header={adding ? gt("New Account") : gt("Account")}
        footer={gt(
          "Point at a {variable} folder on {environment} where {product} is already signed in. Sign in there with the {cli} first.",
          {
            variable: "CLAUDE_CONFIG_DIR",
            environment: environment.label,
            product: "Claude Code",
            cli: "Claude CLI",
          },
        )}
      >
        <MTextFieldRow
          title={gt("Name")}
          value={draft.name}
          placeholder={gt("e.g. Work")}
          autoCapitalize="words"
          accessibilityLabel={gt("Account name")}
          disabled={pending}
          onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
        />
        <MTextFieldRow
          title={gt("Config Folder")}
          value={draft.configDir}
          placeholder={adding ? "~/.claude-work" : gt("Default")}
          accessibilityLabel={gt("{provider} config folder", { provider: "Claude" })}
          disabled={pending}
          onChangeText={(configDir) => setDraft((current) => ({ ...current, configDir }))}
        />
      </MSection>
      {error ? (
        <MSection>
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
            {error}
          </MNoteRow>
        </MSection>
      ) : null}
      <MSection>
        <MRow
          title={adding ? gt("Add Account") : gt("Save")}
          action
          accessory={pending ? "spinner" : "none"}
          disabled={pending || (adding ? !draft.name.trim() || !draft.configDir.trim() : !changed)}
          onPress={save}
        />
      </MSection>
      {removable ? (
        <MSection>
          <MRow
            title={gt("Remove Account")}
            destructive
            accessory="none"
            disabled={pending}
            onPress={remove}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}
