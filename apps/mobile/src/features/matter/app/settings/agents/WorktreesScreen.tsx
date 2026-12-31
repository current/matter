import type { WorktreeSubmodules } from "@t3tools/contracts/environment";
import {
  BranchNamingMode,
  type ProjectScopedServerSettingKey,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { useEffect, useEffectEvent, useRef } from "react";

import { MCheckRow, MTextFieldRow } from "../kit/MSettingsRows";
import { useMatterServerSettings, type MatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import {
  choiceFooter,
  MServerSwitchRow,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";

const PROJECT_KEYS: readonly ProjectScopedServerSettingKey[] = [
  "newWorktreesStartFromOrigin",
  "worktreeSubmodules",
  "branchNamingMode",
  "branchNamePrefix",
  "branchNameInstructions",
];

const SUBMODULE_CHOICES: ReadonlyArray<{
  readonly mode: WorktreeSubmodules | null;
  readonly label: string | Msg;
  readonly description: string;
}> = [
  {
    mode: null,
    label: msg({ context: "use the inherited value" })`Inherit`,
    description: msg("Use the repository's matter.json, or initialize recursively."),
  },
  {
    mode: "recursive",
    label: msg({ context: "initialize submodules recursively" })`Recursive`,
    description: msg("Initialize nested submodules too."),
  },
  {
    mode: "top-level",
    label: msg("Top Level Only"),
    description: msg("Skip submodules declared inside other submodules."),
  },
  {
    mode: "none",
    label: msg({ context: "do not initialize submodules" })`Skip`,
    description: msg("Leave submodules empty for a setup script."),
  },
];

const NAMING_MODES = {
  static: {
    label: msg("Static Prefix"),
    description: msg("Add your prefix to the generated branch name."),
  },
  semantic: {
    label: msg("Semantic Prefix"),
    description: msg`Let the model choose ${{ examples: "feat/, fix/, refactor/" }}, or another prefix.`,
  },
  custom: {
    label: msg("Custom Instructions"),
    description: msg("Generate the complete name with no added prefix or suffix."),
  },
} satisfies Record<BranchNamingMode, { label: string; description: string | Msg }>;

export function WorktreesScreen() {
  const gt = useGT();
  const m = useMessages();
  useSettingsScopeMenu({ projects: true });
  const settings = useMatterServerSettings(PROJECT_KEYS);
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen keyboard>
        <NoSettingsTargets projectSelected={settings.projectSelected} />
      </MGroupedScreen>
    );
  }
  const submodulesMixed = settings.isMixed("worktreeSubmodules");
  return (
    <MGroupedScreen keyboard>
      <ServerSettingsHeader settings={settings} />
      <MSection
        header={gt`Creation`}
        footer={settings.managedSubtitle(
          "newWorktreesStartFromOrigin",
          gt`Uses the latest commit of the base branch’s tracked remote branch, even if its name differs. Otherwise uses the same-named branch on origin. Uses your local branch if that remote branch is missing.`,
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="newWorktreesStartFromOrigin"
          title={gt`Start from Remote`}
        />
      </MSection>
      <MSection
        header={gt`Submodules`}
        footer={choiceFooter(gt, settings, "worktreeSubmodules", submodulesMixed)}
      >
        {SUBMODULE_CHOICES.filter(
          (choice) => choice.mode !== null || !settings.projectSelected,
        ).map((choice) => (
          <MCheckRow
            key={choice.mode ?? "inherit"}
            title={m(choice.label)}
            subtitle={m(choice.description)}
            checked={!submodulesMixed && settings.uniform("worktreeSubmodules") === choice.mode}
            disabled={settings.disabledFor("worktreeSubmodules")}
            onPress={() => settings.write({ worktreeSubmodules: choice.mode })}
          />
        ))}
      </MSection>
      <BranchNaming key={settings.targetsKey} settings={settings} />
    </MGroupedScreen>
  );
}

type DraftField = "branchNamePrefix" | "branchNameInstructions";

/** Naming mode, plus the prefix or instructions it uses. Typed text is saved on leaving too. */
function BranchNaming(props: { readonly settings: MatterServerSettings }) {
  const gt = useGT();
  const m = useMessages();
  const { settings } = props;
  const mode = settings.uniform("branchNamingMode");
  const prefix = settings.uniform("branchNamePrefix");
  const instructions = settings.uniform("branchNameInstructions");
  const drafts = useRef<Partial<Record<DraftField, { text: string; over: string | null }>>>({});
  const savedValue = (field: DraftField) => (field === "branchNamePrefix" ? prefix : instructions);
  const edit = (field: DraftField, text: string) => {
    drafts.current[field] = { text, over: savedValue(field) };
  };
  // A draft typed over an older saved value is dropped: the newer value already replaced it.
  const take = (field: DraftField): ServerSettingsPatch => {
    const draft = drafts.current[field];
    delete drafts.current[field];
    const saved = savedValue(field);
    if (draft === undefined || draft.over !== saved) return {};
    const value = draft.text.trim();
    return saved === null || value !== saved ? { [field]: value } : {};
  };
  const send = (patch: ServerSettingsPatch) => {
    if (Object.keys(patch).length > 0) settings.write(patch);
  };
  const saveDrafts = useEffectEvent(() =>
    send({ ...take("branchNamePrefix"), ...take("branchNameInstructions") }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves unsent branch naming text to the machines when the page closes mid-edit
  useEffect(() => () => saveDrafts(), []);
  return (
    <>
      <MSection
        header={gt`Worktree Branch Naming`}
        footer={choiceFooter(gt, settings, "branchNamingMode", mode === null)}
      >
        {BranchNamingMode.literals.map((entry) => (
          <MCheckRow
            key={entry}
            title={m(NAMING_MODES[entry].label)}
            subtitle={m(NAMING_MODES[entry].description)}
            checked={mode === entry}
            disabled={settings.disabledFor("branchNamingMode")}
            onPress={() => settings.write({ branchNamingMode: entry })}
          />
        ))}
      </MSection>
      {mode === "static" ? (
        <MSection
          footer={settings.managedSubtitle(
            "branchNamePrefix",
            gt`Use ${{ short: "matter" }} or ${{ slash: "matter/" }} for ${{ example: "matter/add-search" }}. Leave empty for no prefix.`,
          )}
        >
          <MTextFieldRow
            key={prefix ?? ""}
            title={gt`Branch Prefix`}
            value={prefix ?? ""}
            placeholder={prefix === null ? gt`Mixed` : gt`No Prefix`}
            accessibilityLabel={gt`Branch prefix`}
            disabled={settings.disabledFor("branchNamePrefix")}
            onChangeText={(text) => edit("branchNamePrefix", text)}
            onCommit={() => send(take("branchNamePrefix"))}
          />
        </MSection>
      ) : null}
      {mode === "custom" ? (
        <MSection
          header={gt`Instructions`}
          footer={settings.managedSubtitle(
            "branchNameInstructions",
            gt`Appended to the prompt that names new branches.`,
          )}
        >
          <MTextFieldRow
            key={instructions ?? ""}
            multiline
            autoCapitalize="sentences"
            value={instructions ?? ""}
            placeholder={
              instructions === null
                ? gt`Mixed. Enter instructions for all selected targets.`
                : gt`Use ${{ prefix: "julius/" }} followed by the issue ID and a short description.`
            }
            accessibilityLabel={gt`Branch naming instructions`}
            disabled={settings.disabledFor("branchNameInstructions")}
            onChangeText={(text) => edit("branchNameInstructions", text)}
            onCommit={() => send(take("branchNameInstructions"))}
          />
        </MSection>
      ) : null}
    </>
  );
}
