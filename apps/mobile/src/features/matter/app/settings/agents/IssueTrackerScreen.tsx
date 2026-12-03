import { useAtomValue } from "@effect/atom-react";
import { MenuView, type MenuAction } from "@react-native-menu/menu";
import {
  boundIssueTrackerScopes,
  hasIssueTrackerTeams,
  issueTrackerBindInput,
  issueTrackerBindingFor,
  issueTrackerBindings,
  issueTrackerConnectFailure,
  issueTrackerScopeOptions,
  issueTrackerSummary,
} from "@t3tools/client-runtime/state/issue-trackers";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  IssueTrackerConnection,
  IssueTrackerConnectionList,
  ProjectId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { useColorScheme } from "react-native";

import * as Dialog from "../../../../../components/ui/Dialog";
import { tryOpenExternalUrl } from "../../../../../lib/openExternalUrl";
import { useProjects } from "../../../../../state/entities";
import { issueTrackerEnvironment } from "../../../../../state/issueTrackers";
import { useEnvironmentQuery } from "../../../../../state/query";
import { useAtomCommand } from "../../../../../state/use-atom-command";
import { IssueTrackerMark } from "../../../../settings/components/IssueTrackerSection";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MNoteRow, MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterNavigation, useMatterRoute } from "../../navigation/matterRoutes";
import { selectionHaptic, successHaptic } from "../../ui/haptics";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSymbol } from "../../ui/MSymbol";
import { useDetailEnvironment } from "./ServerSettingsChrome";
import { MarkTile } from "./SourceControlScreen";

const UNBOUND = "";

/** One issue tracker account on one machine: its credential, and which projects list its issues. */
export function IssueTrackerScreen() {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const route = useMatterRoute<MatterSettingsStackParamList, "IssueTracker">();
  const environmentId = route.params.environmentId as EnvironmentId;
  const { environment, canWrite } = useDetailEnvironment(environmentId);
  const query = useEnvironmentQuery(
    issueTrackerEnvironment.connections({ environmentId, input: {} }),
  );
  const canEdit = useAtomValue(issueTrackerEnvironment.connect.permissionAtom(environmentId));
  const tracker = [...(query.data?.trackers ?? []), ...(query.data?.accounts ?? [])].find(
    (entry) => entry.tracker === route.params.tracker && entry.accountId === route.params.accountId,
  );
  const title = tracker?.displayName ?? gt("Issue Tracker");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title names the tracker, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);
  if (!environment || !tracker) {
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
  const disabled = !canWrite || !canEdit;
  const bindings = issueTrackerBindings(query.data);
  const usable = tracker.connected && tracker.account !== null;
  const canAddAccount =
    route.params.accountId === undefined &&
    (tracker.connected ||
      (query.data?.accounts ?? []).some((account) => account.tracker === tracker.tracker)) &&
    environment.serverConfig.environment.capabilities.issueTrackerAccounts === true;
  return (
    <MGroupedScreen keyboard>
      <MSection iconInset header={gt("On {machine}", { machine: environment.label })}>
        <MRow
          title={tracker.workspace ? `${tracker.displayName} · ${tracker.workspace}` : title}
          subtitle={issueTrackerSummary(tracker, bindings, messages)}
          leading={
            <MarkTile>
              <IssueTrackerMark tracker={tracker.tracker} />
            </MarkTile>
          }
          accessory={query.isPending ? "spinner" : "none"}
        />
      </MSection>
      <CredentialSection
        environmentId={environmentId}
        tracker={tracker}
        header={gt("Connection")}
        disabled={disabled}
      />
      {usable && hasIssueTrackerTeams(tracker, bindings) ? (
        <ProjectsSection
          environmentId={environmentId}
          tracker={tracker}
          bindings={bindings}
          refreshing={query.isPending}
          refreshFailed={query.error !== null}
          disabled={disabled}
        />
      ) : null}
      {canAddAccount ? (
        <CredentialSection
          environmentId={environmentId}
          tracker={tracker}
          header={gt("Another Account")}
          footer={gt("Connect a second {tracker} workspace or user.", {
            tracker: tracker.displayName,
          })}
          disabled={disabled}
          addAccount
        />
      ) : null}
    </MGroupedScreen>
  );
}

/** The tracker's credential, with what replaces, removes or creates it. */
function CredentialSection(props: {
  readonly environmentId: EnvironmentId;
  readonly tracker: IssueTrackerConnection;
  readonly header: string;
  readonly footer?: string;
  readonly disabled: boolean;
  /** Saves the credential as a new account instead of replacing this one's. */
  readonly addAccount?: boolean;
}) {
  const gt = useGT();
  const { environmentId, tracker } = props;
  const connect = useAtomCommand(issueTrackerEnvironment.connect, { reportFailure: false });
  const [draft, setDraft] = useState("");
  const [generation, setGeneration] = useState(0);
  const fields = tracker.credential.fields ?? [];
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>(
    props.addAccount ? {} : (tracker.fields ?? {}),
  );
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const complete = fields.every((field) => drafts[field.key]?.trim());
  const submit = async (token: string | null) => {
    if (token !== null && !complete) return;
    setBusy(true);
    setFailure(null);
    const result = await connect({
      environmentId,
      input: {
        tracker: tracker.tracker,
        token,
        ...(props.addAccount ? { addAccount: true } : { accountId: tracker.accountId }),
        ...(token === null || fields.length === 0
          ? {}
          : {
              fields: Object.fromEntries(
                fields.map((field) => [field.key, drafts[field.key]!.trim()]),
              ),
            }),
      },
    });
    setBusy(false);
    if (!AsyncResult.isFailure(result)) {
      setDraft("");
      if (props.addAccount) setDrafts({});
      setGeneration((value) => value + 1);
      successHaptic();
      return;
    }
    const error = squashAtomCommandFailure(result);
    setFailure(issueTrackerConnectFailure(error) ?? gt("The request failed."));
  };
  const disconnect = () =>
    Dialog.confirm({
      title: gt("Disconnect {tracker}?", { tracker: tracker.displayName }),
      message: gt("Projects stop listing its issues until you connect it again."),
      confirmText: gt("Disconnect"),
      destructive: true,
      onConfirm: () => void submit(null),
    });
  const helpUrl = tracker.credential.helpUrl;
  const locked = props.disabled || busy;
  const replacing = tracker.connected && !props.addAccount;
  return (
    <>
      <MSection header={props.header} footer={props.footer}>
        {fields.map((field) => (
          <MTextFieldRow
            key={`${field.key}:${generation}`}
            title={field.label}
            value={drafts[field.key] ?? ""}
            placeholder={field.placeholder ?? field.label}
            disabled={locked}
            onChangeText={(value) => setDrafts((current) => ({ ...current, [field.key]: value }))}
          />
        ))}
        <MTextFieldRow
          key={`credential:${generation}`}
          title={tracker.credential.label}
          secure
          value={draft}
          placeholder={replacing ? gt("Saved") : gt("Required")}
          accessibilityLabel={tracker.credential.label}
          disabled={locked}
          onChangeText={setDraft}
        />
        <MRow
          title={
            replacing
              ? gt("Replace", { $context: "verb, replaces a saved credential" })
              : gt("Connect", { $context: "verb, connects an issue tracker" })
          }
          action
          accessory={busy ? "spinner" : "none"}
          disabled={locked || !draft.trim() || !complete}
          onPress={() => void submit(draft.trim())}
        />
        {helpUrl ? (
          <MRow
            title={gt("Create One")}
            action
            accessory={
              <MSymbol name="arrow.up.forward" size={15} weight="medium" color="tertiaryLabel" />
            }
            onPress={() => void tryOpenExternalUrl(helpUrl)}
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
      {replacing ? (
        <MSection>
          <MRow
            title={gt("Disconnect")}
            destructive
            accessory="none"
            disabled={locked}
            onPress={disconnect}
          />
        </MSection>
      ) : null}
    </>
  );
}

/** One row per project of the machine: which of the tracker's scopes it reads, if any. */
function ProjectsSection(props: {
  readonly environmentId: EnvironmentId;
  readonly tracker: IssueTrackerConnection;
  readonly bindings: IssueTrackerConnectionList["bindings"];
  readonly refreshing: boolean;
  readonly refreshFailed: boolean;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const scheme = useColorScheme();
  const { environmentId, tracker } = props;
  const bind = useAtomCommand(issueTrackerEnvironment.bindProject, {
    label: `bind project to ${tracker.displayName}`,
  });
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [picks, setPicks] = useState<Partial<Record<ProjectId, ReadonlyArray<string>>>>({});
  const [saving, setSaving] = useState(false);
  const held = Object.values(picks).some((scopes) => scopes !== undefined);
  if (held && !saving && !props.refreshing && !props.refreshFailed) setPicks({});
  const busy = saving || (held && props.refreshing);
  const bound = (projectId: ProjectId) =>
    picks[projectId] ?? boundIssueTrackerScopes(tracker, props.bindings[projectId]);
  const change = async (projectId: ProjectId, scopes: ReadonlyArray<string>) => {
    if (props.disabled || busy) return;
    const binding = issueTrackerBindingFor(tracker, bound(projectId), scopes);
    const before = picks[projectId];
    setSaving(true);
    setPicks((current) => ({
      ...current,
      [projectId]: boundIssueTrackerScopes(tracker, binding ?? undefined),
    }));
    const result = await bind({
      environmentId,
      input: issueTrackerBindInput(projectId, tracker, binding),
    });
    if (result._tag !== "Success") setPicks((current) => ({ ...current, [projectId]: before }));
    setSaving(false);
  };
  const rows = projects.map((project) => {
    // A project bound to another tracker or account keeps that binding; this row shows it unbound.
    const value = bound(project.id);
    const options = issueTrackerScopeOptions(tracker, value);
    const toggle = (key: string) =>
      key === UNBOUND
        ? []
        : value.includes(key)
          ? value.filter((scope) => scope !== key)
          : [...value, key];
    const locked = props.disabled || busy;
    const label =
      value.length === 0
        ? gt("Not Bound")
        : value
            .map((key) => tracker.scopes.find((scope) => scope.key === key)?.name ?? key)
            .join(", ");
    const actions: MenuAction[] = [
      {
        id: UNBOUND,
        title: gt("Not Bound"),
        state: value.length === 0 ? "on" : "off",
        attributes: locked ? { disabled: true } : undefined,
      },
      ...options.map((scope) => ({
        id: scope.key,
        title: `${scope.name} (${scope.key})`,
        state: value.includes(scope.key) ? ("on" as const) : ("off" as const),
        attributes: locked || !scope.addable ? { disabled: true } : undefined,
      })),
    ];
    const row = (
      <MRow
        key={project.id}
        title={project.title}
        value={label}
        disabled={locked}
        accessory={
          busy ? (
            "spinner"
          ) : (
            <MSymbol
              name="chevron.up.chevron.down"
              size={13}
              weight="medium"
              color={locked ? "tertiaryLabel" : "secondaryLabel"}
            />
          )
        }
      />
    );
    if (locked) return row;
    return (
      <MenuView
        key={project.id}
        title={gt("{tracker} {scope} for {project}", {
          tracker: tracker.displayName,
          scope: tracker.scopeNoun,
          project: project.title,
        })}
        actions={actions}
        themeVariant={scheme === "dark" ? "dark" : "light"}
        shouldOpenOnLongPress={false}
        isAnchoredToRight
        onPressAction={({ nativeEvent }) => {
          selectionHaptic();
          void change(project.id, toggle(nativeEvent.event));
        }}
      >
        {row}
      </MenuView>
    );
  });
  return (
    <MSection
      header={gt("Projects")}
      footer={gt(
        "Pick one or more {tracker} {scope}s for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.",
        { tracker: tracker.displayName, scope: tracker.scopeNoun },
      )}
    >
      {rows}
    </MSection>
  );
}
