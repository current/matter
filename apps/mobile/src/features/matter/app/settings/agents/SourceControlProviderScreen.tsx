import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { isSourceControlProviderOffered } from "@t3tools/client-runtime/operations/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  readHostCredentialSettings,
  sourceControlClients,
  type SourceControlAppSignIn,
  type SourceControlDefinition,
  type SourceControlHostCredentials,
} from "@t3tools/client-runtime/source-control-clients";
import type {
  EnvironmentId,
  SettingsSecretValue,
  SourceControlProviderKind,
  SourceControlSignInPrompt,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Clipboard from "expo-clipboard";
import { msg, useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";

import * as Dialog from "../../../../../components/ui/Dialog";
import { m } from "../../../../../i18n/messages";
import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { useEnvironmentQuery } from "../../../../../state/query";
import { serverEnvironment } from "../../../../../state/server";
import { sourceControlEnvironment } from "../../../../../state/sourceControl";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { SourceControlIcon } from "../../../../projects/SourceControlIcon";
import { sourceControlProviderSummary } from "../../../../settings/components/SourceControlProvidersSection";
import type { SettingsTarget } from "../../../../settings/settings-environment-filter";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MNoteRow, MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSymbol } from "../../ui/MSymbol";
import { useDetailEnvironment } from "./ServerSettingsChrome";
import { MarkTile } from "./SourceControlScreen";

const openUrl = (url: string) => void tryOpenExternalUrl(url, "provider-auth");

const hasToken = (token: SettingsSecretValue | undefined) =>
  typeof token === "string" ? token.length > 0 : token !== undefined;

const saveFailure = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : m(msg("The settings could not be saved."));
};

const causeMessage = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : String(error);
};

const OpenGlyph = () => (
  <MSymbol name="arrow.up.forward" size={15} weight="medium" color="tertiaryLabel" />
);

/** One host on one machine: whether projects offer it, and how the machine signs in to it. */
export function SourceControlProviderScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const route = useMatterRoute<MatterSettingsStackParamList, "SourceControlProvider">();
  const environmentId = route.params.environmentId as EnvironmentId;
  const kind = route.params.kind as SourceControlProviderKind;
  const { environment, canWrite } = useDetailEnvironment(environmentId);
  const definition = sourceControlClients.find(kind);
  const discovery = useEnvironmentQuery(
    sourceControlEnvironment.discovery({ environmentId, input: {} }),
  );
  const canUpdate = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "save source control providers",
  });
  const item = discovery.data?.sourceControlProviders.find((entry) => entry.kind === kind);
  const title =
    item?.label ??
    definition?.label ??
    gt("Provider", { $context: "settings page of one source control provider" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title names the host, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!environment || !definition) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer.trianglebadge.exclamationmark"
          title={gt("Machine Unavailable")}
          description={gt("Connect this machine to change its settings.")}
        />
      </MGroupedScreen>
    );
  }
  const credentials = definition.credentials;
  const appSignIn = item?.appSignIn === true ? credentials?.appSignIn : undefined;
  const disabled = !canWrite || !canUpdate;
  const offered = isSourceControlProviderOffered(
    environment.serverConfig.settings.offeredSourceControlProviders,
    kind,
  );
  return (
    <MGroupedScreen keyboard>
      <MSection iconInset footer={environment.label}>
        <MRow
          title={title}
          subtitle={
            item
              ? [Option.getOrNull(item.version), sourceControlProviderSummary(item, messages)]
                  .filter(Boolean)
                  .join(" · ")
              : null
          }
          leading={
            <MarkTile>
              <SourceControlIcon icon={definition.icon} size={24} colorClassName="accent-icon" />
            </MarkTile>
          }
          accessory={discovery.isPending ? "spinner" : "none"}
        />
      </MSection>
      <MSection
        footer={gt("Offer {provider} when adding or publishing a project.", {
          provider: definition.label,
        })}
      >
        <MSwitchRow
          title={gt("Offer for Projects")}
          value={offered}
          disabled={disabled}
          onValueChange={(value) =>
            void updateSettings({
              environmentId,
              input: { patch: { offeredSourceControlProviders: { [kind]: value } } },
            })
          }
        />
      </MSection>
      {appSignIn ? (
        <AppSignInSection
          environment={environment}
          definition={definition}
          appSignIn={appSignIn}
          disabled={disabled}
        />
      ) : null}
      {!credentials && definition.settings ? (
        <HostFieldsSection
          environment={environment}
          definition={definition}
          settings={definition.settings}
          disabled={disabled}
          onSaved={discovery.refresh}
        />
      ) : null}
      {credentials ? (
        <TokenSection
          environment={environment}
          definition={definition}
          credentials={credentials}
          header={appSignIn ? gt("Or Use Your Own Token") : gt("Token")}
          disabled={disabled}
          onSaved={discovery.refresh}
        />
      ) : null}
    </MGroupedScreen>
  );
}

/** Signs the machine in through the host's own app, such as T3 Code for GitHub. */
function AppSignInSection(props: {
  readonly environment: SettingsTarget;
  readonly definition: SourceControlDefinition;
  readonly appSignIn: SourceControlAppSignIn;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { environment, definition, appSignIn } = props;
  const environmentId = environment.environmentId;
  const host = appSignIn.hosts[0] ?? "";
  const { signIns } = readHostCredentialSettings(
    environment.serverConfig.settings,
    definition.kind,
  );
  const signedIn = (signIns[host] ?? "").length > 0;
  const start = useAtomCommand(sourceControlEnvironment.startSignIn, { reportFailure: false });
  const wait = useAtomCommand(sourceControlEnvironment.waitForSignIn, { reportFailure: false });
  const cancel = useAtomCommand(sourceControlEnvironment.cancelSignIn, { reportFailure: false });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `sign out of ${appSignIn.appName}`,
  });
  // The attempt a pending `wait` belongs to; a cancel or a newer attempt makes its outcome stale.
  const attempt = useRef<SourceControlSignInPrompt | null>(null);
  const [pending, setPending] = useState<SourceControlSignInPrompt | "starting" | null>(null);
  const input = { provider: definition.kind, host };

  const showCode = (prompt: SourceControlSignInPrompt) => {
    void Clipboard.setStringAsync(prompt.userCode).catch(() => undefined);
    Dialog.alert(
      prompt.userCode,
      gt(
        "Enter this code on {host}, then approve {app}. It is copied. The server finishes signing in even if you leave the app.",
        { host: "GitHub", app: appSignIn.appName },
      ),
      [
        {
          text: gt("Cancel"),
          style: "cancel",
          onPress: () => {
            attempt.current = null;
            setPending(null);
            void cancel({ environmentId, input });
          },
        },
        {
          text: gt("Open {host}", { host: "GitHub" }),
          onPress: () => openUrl(prompt.verificationUri),
        },
      ],
    );
  };

  const signIn = async () => {
    setPending("starting");
    const started = await start({ environmentId, input });
    if (started._tag !== "Success") {
      setPending(null);
      Dialog.alert(gt("Could not start the sign-in"), causeMessage(started.cause));
      return;
    }
    const prompt = started.value;
    attempt.current = prompt;
    setPending(prompt);
    showCode(prompt);
    const finished = await wait({ environmentId, input });
    if (attempt.current !== prompt) return;
    attempt.current = null;
    setPending(null);
    if (finished._tag === "Success") successHaptic();
    else Dialog.alert(gt("Sign-in did not finish"), causeMessage(finished.cause));
  };

  const signOut = () =>
    Dialog.confirm({
      title: gt("Sign Out of {app}?", { app: appSignIn.appName }),
      message: gt("{host} requests go back to your own token or the CLI login.", {
        host: "GitHub",
      }),
      confirmText: gt("Sign Out"),
      destructive: true,
      onConfirm: () =>
        void updateSettings({
          environmentId,
          // Send the whole map; other hosts' redaction markers preserve their sessions.
          input: {
            patch: {
              sourceControlHosts: { [definition.kind]: { signIns: { ...signIns, [host]: "" } } },
            },
          },
        }),
    });

  return (
    <MSection
      header={gt("Sign In", { $context: "settings section title" })}
      footer={
        signedIn
          ? gt(
              "Signed in. {host} requests use the app's higher rate limit, in repositories where the app is installed.",
              { host: "GitHub" },
            )
          : gt("A far higher API rate limit than a personal token or CLI login.")
      }
    >
      {signedIn ? (
        <MRow title={appSignIn.appName} value={gt("Signed In")} />
      ) : (
        <MRow
          title={gt("Sign In With {app}", { app: appSignIn.appName })}
          value={
            pending !== null && pending !== "starting"
              ? gt("Enter {code}", { code: pending.userCode })
              : null
          }
          action
          accessory={pending === "starting" ? "spinner" : "none"}
          disabled={props.disabled || pending === "starting"}
          onPress={() => {
            if (pending !== null && pending !== "starting") showCode(pending);
            else if (pending === null) void signIn();
          }}
        />
      )}
      {signedIn ? (
        <MRow
          title={gt("Install on an Organization")}
          action
          accessory={<OpenGlyph />}
          onPress={() => openUrl(appSignIn.installUrl)}
        />
      ) : null}
      {signedIn ? (
        <MRow
          title={gt("Sign Out")}
          destructive
          accessory="none"
          disabled={props.disabled}
          onPress={signOut}
        />
      ) : null}
    </MSection>
  );
}

/** A token per host, used before the host's environment variable and CLI login. */
function TokenSection(props: {
  readonly environment: SettingsTarget;
  readonly definition: SourceControlDefinition;
  readonly credentials: SourceControlHostCredentials;
  readonly header: string;
  readonly disabled: boolean;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const { definition, credentials } = props;
  const { environmentId } = props.environment;
  // Translates the GitHub definition's English `tokenAccess`, as the web settings do.
  const tokenAccess =
    definition.kind === "github"
      ? gt("read and write access to pull requests and contents")
      : credentials.tokenAccess;
  const { tokens } = readHostCredentialSettings(
    props.environment.serverConfig.settings,
    definition.kind,
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `save ${definition.label} token`,
  });
  const defaultHost = definition.publicHost ?? "";
  const [host, setHost] = useState(defaultHost);
  const [draft, setDraft] = useState("");
  const [generation, setGeneration] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const target = host.trim().toLowerCase();
  const saved = hasToken(tokens[target]);
  const savedHosts = Object.entries(tokens)
    .filter(([, value]) => hasToken(value))
    .map(([name]) => name);

  const save = async (token: string) => {
    if (!target) return;
    setSaving(true);
    setFailure(null);
    const result = await updateSettings({
      environmentId,
      // Send the whole map; other tokens' redaction markers preserve their values.
      input: {
        patch: {
          sourceControlHosts: { [definition.kind]: { tokens: { ...tokens, [target]: token } } },
        },
      },
    });
    setSaving(false);
    if (result._tag !== "Success") {
      setFailure(saveFailure(result));
      return;
    }
    setDraft("");
    setGeneration((value) => value + 1);
    successHaptic();
    props.onSaved();
  };
  const remove = () =>
    Dialog.confirm({
      title: gt("Remove the Token for {host}?", { host: target }),
      message: gt("The server goes back to {envVar} or the {cliName} login.", {
        envVar: credentials.tokenEnvVar,
        cliName: credentials.cliName,
      }),
      confirmText: gt("Remove", { $context: "verb, removes a saved token" }),
      destructive: true,
      onConfirm: () => void save(""),
    });
  const locked = props.disabled || saving;
  return (
    <>
      <MSection
        header={props.header}
        footer={`${gt(
          "A token saved here is used before {envVar} and the {cliName} login, so {provider} works without the {cliLabel}. Give it {access}.",
          {
            envVar: credentials.tokenEnvVar,
            cliName: credentials.cliName,
            provider: definition.label,
            cliLabel: credentials.cliLabel,
            access: tokenAccess,
          },
        )} ${
          savedHosts.length === 0
            ? gt("No token saved; the server uses {envVar} or the {cliName} login.", {
                envVar: credentials.tokenEnvVar,
                cliName: credentials.cliName,
              })
            : gt("Saved for {hosts}.", { hosts: savedHosts.join(", ") })
        }`}
      >
        <MTextFieldRow
          title={gt("Host", { $context: "source control host name field" })}
          value={host}
          placeholder={defaultHost}
          keyboardType="url"
          disabled={locked}
          onChangeText={setHost}
        />
        <MTextFieldRow
          key={`token:${generation}`}
          title={gt("Token", { $context: "access token field" })}
          secure
          value={draft}
          placeholder={saved ? gt("Saved") : gt("Required")}
          accessibilityLabel={gt("{provider} token", { provider: definition.label })}
          disabled={locked}
          onChangeText={setDraft}
        />
        <MRow
          title={saved ? gt("Replace Token") : gt("Save Token")}
          action
          accessory={saving ? "spinner" : "none"}
          disabled={locked || !target || !draft.trim()}
          onPress={() => void save(draft.trim())}
        />
        {target || defaultHost ? (
          <MRow
            title={gt("Create a Token")}
            action
            accessory={<OpenGlyph />}
            onPress={() => openUrl(credentials.newTokenUrl(target || defaultHost))}
          />
        ) : null}
      </MSection>
      {failure ? (
        <MSection>
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
            {failure}
          </MNoteRow>
        </MSection>
      ) : null}
      {saved ? (
        <MSection>
          <MRow
            title={gt("Remove Token")}
            destructive
            accessory="none"
            disabled={locked}
            onPress={remove}
          />
        </MSection>
      ) : null}
    </>
  );
}

type HostSettings = NonNullable<SourceControlDefinition["settings"]>;

/** The fields a host declares, in its own order, with what its schema says about each. */
function hostSettingsFields(settings: HostSettings) {
  const order = Schema.resolveAnnotations(settings)?.providerSettingsFormSchema?.order ?? [];
  const position = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  return Object.keys(settings.fields)
    .sort((left, right) => position(left) - position(right))
    .flatMap((key) => {
      const field = settings.fields[key]!;
      const annotations = Schema.resolveAnnotationsKey(field) ?? Schema.resolveAnnotations(field);
      const form = annotations?.providerSettingsForm ?? {};
      if (form.hidden) return [];
      return [
        {
          key,
          label: typeof annotations?.title === "string" ? annotations.title : key,
          description:
            typeof annotations?.description === "string" ? annotations.description : undefined,
          placeholder: form.placeholder,
          secret: form.control === "password",
        },
      ];
    });
}

/** Credentials for a host that names its own fields rather than one token per host. */
function HostFieldsSection(props: {
  readonly environment: SettingsTarget;
  readonly definition: SourceControlDefinition;
  readonly settings: HostSettings;
  readonly disabled: boolean;
  readonly onSaved: () => void;
}) {
  const gt = useGT();
  const { definition } = props;
  const { environmentId } = props.environment;
  const saved: Readonly<Record<string, unknown>> =
    props.environment.serverConfig.settings.sourceControlHosts[definition.kind] ?? {};
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: `save ${definition.label} settings`,
  });
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const [generation, setGeneration] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const fields = hostSettingsFields(props.settings);
  const isSet = (key: string) => {
    const value = saved[key];
    return typeof value === "string" ? value.length > 0 : value !== undefined;
  };
  const changed = Object.fromEntries(
    Object.entries(drafts).flatMap(([key, value]) => (value.trim() ? [[key, value.trim()]] : [])),
  );
  const save = async (patch: Record<string, string>) => {
    setSaving(true);
    setFailure(null);
    const result = await updateSettings({
      environmentId,
      input: { patch: { sourceControlHosts: { [definition.kind]: patch } } },
    });
    setSaving(false);
    if (result._tag !== "Success") {
      setFailure(saveFailure(result));
      return;
    }
    setDrafts({});
    setGeneration((value) => value + 1);
    successHaptic();
    props.onSaved();
  };
  const locked = props.disabled || saving;
  const descriptions = fields.flatMap((field) =>
    field.description ? [`${field.label}: ${field.description}`] : [],
  );
  return (
    <>
      <MSection
        header={gt("Credentials")}
        footer={descriptions.length > 0 ? descriptions.join("\n") : undefined}
      >
        {fields.map((field) => (
          <MTextFieldRow
            key={`${field.key}:${generation}`}
            title={field.label}
            secure={field.secret}
            value={drafts[field.key] ?? ""}
            placeholder={
              field.secret
                ? isSet(field.key)
                  ? gt("Saved")
                  : field.label
                : typeof saved[field.key] === "string" && saved[field.key] !== ""
                  ? String(saved[field.key])
                  : field.placeholder
            }
            disabled={locked}
            onChangeText={(value) => setDrafts((current) => ({ ...current, [field.key]: value }))}
          />
        ))}
        <MRow
          title={gt("Save")}
          action
          accessory={saving ? "spinner" : "none"}
          disabled={locked || Object.keys(changed).length === 0}
          onPress={() => void save(changed)}
        />
      </MSection>
      {failure ? (
        <MSection>
          <MNoteRow symbol="exclamationmark.triangle.fill" tone="red">
            {failure}
          </MNoteRow>
        </MSection>
      ) : null}
      {fields.some((field) => isSet(field.key)) ? (
        <MSection>
          <MRow
            title={gt("Remove Credentials")}
            destructive
            accessory="none"
            disabled={locked}
            onPress={() =>
              Dialog.confirm({
                title: gt("Remove {provider} Credentials?", { provider: definition.label }),
                confirmText: gt("Remove", { $context: "verb, removes saved credentials" }),
                destructive: true,
                onConfirm: () =>
                  void save(Object.fromEntries(fields.map((field) => [field.key, ""]))),
              })
            }
          />
        </MSection>
      ) : null}
    </>
  );
}
