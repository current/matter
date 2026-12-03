import * as Clipboard from "expo-clipboard";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { ProviderIcon } from "../../../../../components/ProviderIcon";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MNoteRow, MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import { MatterColors, MatterSpace } from "../../ui/tokens";
import { useDetailEnvironment } from "./ServerSettingsChrome";
import { useMachineProviders, useProviderAccount } from "./useProviderAccount";
import type { SettingsTarget } from "../../../../settings/settings-environment-filter";
import type { ServerProvider } from "@t3tools/contracts";

const ANSI_ESCAPE = /\x1b\[[0-?]*[ -/]*[@-~]/g;

/** One provider account on one machine: its sign-in, and every way to finish or undo it. */
export function ProviderAccountScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const route = useMatterRoute<MatterSettingsStackParamList, "ProviderAccount">();
  const { environment } = useDetailEnvironment(route.params.environmentId);
  const provider = useMachineProviders(environment).find(
    (entry) => entry.instanceId === route.params.instanceId,
  );
  const title = provider?.displayName ?? provider?.driver ?? gt("Provider");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title names the provider, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!environment || !provider) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="person.crop.circle.badge.questionmark"
          title={gt("Provider Unavailable")}
          description={gt("Connect this machine to change its providers.")}
        />
      </MGroupedScreen>
    );
  }
  return <ProviderAccount environment={environment} provider={provider} />;
}

function ProviderAccount(props: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const gt = useGT();
  const { environment, provider } = props;
  const account = useProviderAccount(environment, provider);
  const [revealed, setRevealed] = useState(false);
  const [draft, setDraft] = useState({ id: "", values: {} as Record<string, string> });
  const [generation, setGeneration] = useState(0);
  const values = draft.id === account.interactionKey ? draft.values : {};
  const setValue = (name: string, value: string) =>
    setDraft({ id: account.interactionKey, values: { ...values, [name]: value } });
  const clearDrafts = (sent: boolean) => {
    if (!sent) return;
    setDraft({ id: "", values: {} });
    setGeneration((value) => value + 1);
  };
  const { interaction } = account;
  const fieldKey = `${account.interactionKey}:${generation}`;
  const signOut = () =>
    Dialog.confirm({
      title: gt("Sign Out of {provider}?", { provider: account.name }),
      message: gt(
        "Running threads sharing this sign-in on {environment} will stop. Thread history is kept.",
        { environment: environment.label },
      ),
      confirmText: gt("Sign Out"),
      destructive: true,
      onConfirm: account.signOut,
    });
  const removeMethod = (methodId: string, methodName: string) =>
    Dialog.confirm({
      title: gt("Remove {method}?", { method: methodName }),
      message: gt("Removes this incomplete connection from {environment}.", {
        environment: environment.label,
      }),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => account.removeMethod(methodId),
    });
  const showFlow =
    account.url !== null ||
    interaction?.type === "deviceCode" ||
    interaction?.type === "terminal" ||
    interaction?.type === "credentials" ||
    (account.active && account.state?.flowId);
  const multipleMethods = account.methods.length > 1;

  return (
    <MGroupedScreen keyboard>
      <MSection
        iconInset
        footer={
          provider.enabled
            ? environment.label
            : gt(
                "Turned off on {machine}. Turn it on there in Matter: Settings → Providers. Then sign in here.",
                { machine: environment.label },
              )
        }
      >
        <MRow
          title={account.name}
          subtitle={account.status}
          leading={
            <View style={styles.mark}>
              <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={26} />
            </View>
          }
          accessory={account.pending ? "spinner" : "none"}
        />
        {account.email ? (
          <MRow
            title={gt("Email")}
            value={revealed ? account.email : "••••••@••••••"}
            accessory="none"
            accessibilityHint={
              revealed ? gt("Hides the account email") : gt("Reveals the account email")
            }
            onPress={() => setRevealed((value) => !value)}
          />
        ) : null}
      </MSection>

      {account.error ? (
        <MSection>
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
            {account.error}
          </MNoteRow>
        </MSection>
      ) : null}

      {showFlow ? (
        <MSection
          header={gt("Sign-In")}
          footer={
            interaction?.type === "deviceCode"
              ? gt("Enter the code on the sign-in page. Tap it to copy.")
              : account.showCallback
                ? gt(
                    "If the sign-in page ends on a localhost address that doesn't load, paste that address here.",
                  )
                : undefined
          }
        >
          {interaction?.type === "deviceCode" ? (
            <MRow
              title={gt("Code")}
              value={interaction.userCode}
              accessory={<TrailingSymbol name="doc.on.doc" />}
              onPress={() => {
                void Clipboard.setStringAsync(interaction.userCode).then(successHaptic);
              }}
            />
          ) : null}
          {account.url !== null ? (
            <MRow
              title={gt("Open Sign-In Page")}
              action
              accessory={<TrailingSymbol name="arrow.up.forward" />}
              disabled={account.disabled}
              onPress={() => void account.openSignInPage()}
            />
          ) : null}
          {interaction?.type === "terminal" ? (
            <ScrollView style={styles.terminal} nestedScrollEnabled>
              <MText variant="footnote" selectable style={styles.mono}>
                {interaction.output.replace(ANSI_ESCAPE, "")}
              </MText>
            </ScrollView>
          ) : null}
          {interaction?.type === "terminal" ? (
            <MTextFieldRow
              key={`terminal:${fieldKey}`}
              title={gt("Response")}
              secure
              value={values.input ?? ""}
              placeholder={gt("Terminal response")}
              disabled={account.disabled}
              onChangeText={(value) => setValue("input", value.slice(0, 4_095))}
            />
          ) : null}
          {interaction?.type === "terminal" ? (
            <MRow
              title={gt("Send Response")}
              action
              accessory="none"
              disabled={account.disabled}
              onPress={() => void account.sendTerminal(values.input ?? "").then(clearDrafts)}
            />
          ) : null}
          {interaction?.type === "credentials"
            ? interaction.fields.map((field) => (
                <MTextFieldRow
                  key={`${field.name}:${fieldKey}`}
                  title={field.label}
                  secure={field.secret}
                  value={values[field.name] ?? ""}
                  placeholder={field.label}
                  disabled={account.disabled}
                  onChangeText={(value) => setValue(field.name, value.slice(0, 16_384))}
                />
              ))
            : null}
          {interaction?.type === "credentials" ? (
            <MRow
              title={gt("Connect")}
              action
              accessory="none"
              disabled={account.disabled}
              onPress={() => void account.sendCredentials(values).then(clearDrafts)}
            />
          ) : null}
          {account.showCallback ? (
            <MTextFieldRow
              key={`callback:${fieldKey}`}
              title={gt("Final URL")}
              keyboardType="url"
              value={values.callback ?? ""}
              placeholder={gt("Final localhost URL")}
              disabled={account.disabled}
              onChangeText={(value) => setValue("callback", value.slice(0, 16_384))}
            />
          ) : null}
          {account.showCallback ? (
            <MRow
              title={gt("Continue")}
              action
              accessory="none"
              disabled={account.disabled || !values.callback?.trim()}
              onPress={() => void account.completeCallback(values.callback ?? "").then(clearDrafts)}
            />
          ) : null}
          {account.active && account.state?.flowId ? (
            <MRow
              title={gt("Cancel Sign-In")}
              destructive
              accessory="none"
              disabled={account.disabled}
              onPress={account.cancelSignIn}
            />
          ) : null}
        </MSection>
      ) : null}

      {account.canSignIn ? (
        <MSection
          header={
            account.signedIn
              ? gt("Change Account")
              : multipleMethods
                ? gt("Sign In With")
                : undefined
          }
        >
          {multipleMethods ? (
            account.methods.map((method) => (
              <MRow
                key={method.id}
                title={method.name}
                subtitle={method.description || null}
                action
                accessory="none"
                disabled={account.signInDisabled}
                onPress={() => account.startSignIn(method.id)}
              />
            ))
          ) : (
            <MRow
              title={
                account.signedIn
                  ? gt("Change Account")
                  : account.usesCredentials
                    ? gt("Connect")
                    : gt("Sign In")
              }
              action
              accessory="none"
              disabled={account.signInDisabled}
              onPress={() => account.startSignIn()}
            />
          )}
        </MSection>
      ) : null}

      {account.documentationUrl ? (
        <MSection footer={gt("This provider signs in outside the app. Its docs explain how.")}>
          <MRow
            title={gt("Open Setup Guide")}
            action
            accessory={<TrailingSymbol name="arrow.up.forward" />}
            onPress={account.openDocs}
          />
        </MSection>
      ) : null}

      {account.removableMethods.length > 0 ? (
        <MSection
          header={gt("Incomplete Connections")}
          footer={gt("Remove a connection that was started but never finished.")}
        >
          {account.removableMethods.map((method) => (
            <MRow
              key={method.id}
              title={method.name}
              destructive
              accessory="none"
              disabled={account.signInDisabled || account.active || !account.canRemoveMethod}
              onPress={() => removeMethod(method.id, method.name)}
            />
          ))}
        </MSection>
      ) : null}

      {account.canSignOut ? (
        <MSection>
          <MRow
            title={gt("Sign Out")}
            destructive
            accessory="none"
            disabled={account.disabled || account.state === null}
            onPress={signOut}
          />
        </MSection>
      ) : null}
    </MGroupedScreen>
  );
}

function TrailingSymbol(props: { readonly name: SFSymbol }) {
  return <MSymbol name={props.name} size={15} weight="medium" color="tertiaryLabel" />;
}

const styles = StyleSheet.create({
  mark: {
    width: MatterSpace.iconTile,
    height: MatterSpace.iconTile,
    alignItems: "center",
    justifyContent: "center",
  },
  terminal: {
    maxHeight: 256,
    marginHorizontal: 16,
    marginVertical: 10,
    borderRadius: 10,
    borderCurve: "continuous",
    backgroundColor: MatterColors.fill,
  },
  mono: { fontFamily: "Menlo", padding: 10 },
});
