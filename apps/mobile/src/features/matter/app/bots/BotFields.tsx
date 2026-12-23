import { avatarPalette } from "@t3tools/client-runtime/matter/bot-avatar";
import { switchBotModelSelection } from "@t3tools/client-runtime/matter/new-bot-models";
import type { MenuAction } from "@react-native-menu/menu";
import { botRoleGroups, botRoles, type BotRole } from "@t3tools/client-runtime/matter/bot-presets";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type {
  EnvironmentId,
  MatterBotAvatar as MatterBotAvatarValue,
  ProjectId,
  ProviderInstanceId,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import {
  PlatformColor,
  Pressable,
  StyleSheet,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { buildModelOptions } from "../../../../lib/modelOptions";
import { useEnvironmentServerConfig, useProjects } from "../../../../state/entities";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { selectionHaptic } from "../ui/haptics";
import { MRow, MSection, MSwitchRow, useMatterRowTextEdge } from "../ui/MList";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import type { MChoice } from "../settings/kit/MSettingsRows";
import { TaskMenuRow } from "../tasks/TaskMenuRow";
import {
  BOT_COLOR_LIST,
  botColorHex,
  SHIPPED_BOT_AVATAR_SHAPE_KEYS,
  type BotColorId,
} from "./avatar/spec";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { newBotEffort, withNewBotEffort } from "./newBotModel.logic";

export type MascotAvatar = Extract<MatterBotAvatarValue, { kind: "mascot" }>;

/** The fields a bot is drafted with, in the new bot sheet and its settings. */
export interface BotDraft {
  readonly name: string;
  readonly avatar: MatterBotAvatarValue;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly options?: ReadonlyArray<ProviderOptionSelection>;
  readonly projectId: ProjectId | null;
}

interface BotPreset {
  readonly value: BotRole;
  readonly onSelect: (role: BotRole) => void;
}

export function BotRoleMenu({ value, onSelect }: BotPreset) {
  const gt = useGT();
  const m = useMessages();
  const scheme = useColorScheme();
  const scale = useMatterGlyphScale();
  const [open, setOpen] = useState(false);
  const title = gt`Job`;
  const current = m(botRoles.find((role) => role.value === value)!.label);
  const actions: MenuAction[] = botRoleGroups.map((group) => ({
    id: `group:${group.roles[0].value}`,
    title: group.label === null ? "" : m(group.label),
    displayInline: group.label === null,
    subtitle: group.label && group.roles.some((role) => role.value === value) ? current : undefined,
    subactions: group.roles.map((role): MenuAction => ({
      id: role.value,
      title: m(role.label),
      state: role.value === value ? "on" : "off",
    })),
  }));
  return (
    <AccessibleMenuView
      accessible
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={{ text: current }}
      actions={actions}
      themeVariant={scheme === "dark" ? "dark" : "light"}
      shouldOpenOnLongPress={false}
      isAnchoredToRight
      onOpenMenu={() => setOpen(true)}
      onCloseMenu={() => setOpen(false)}
      onPressAction={({ nativeEvent }) => {
        const choice = botRoles.find((role) => role.value === nativeEvent.event);
        if (!choice || choice.value === value) return;
        selectionHaptic();
        onSelect(choice.value);
      }}
    >
      <View style={open ? styles.menuOpen : null}>
        <MRow
          title={title}
          icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
          value={current}
          accessory={
            <MSymbol
              name="chevron.up.chevron.down"
              size={13 * scale}
              weight="medium"
              color="secondaryLabel"
            />
          }
        />
      </View>
    </AccessibleMenuView>
  );
}

export function BotNameField(props: {
  readonly name: string;
  readonly autoFocus?: boolean;
  readonly onNameChange: (value: string) => void;
  readonly onNameBlur?: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const { fontScale } = useWindowDimensions();
  return (
    <TextRow>
      <TextInput
        accessibilityLabel={gt`Name`}
        autoFocus={props.autoFocus}
        maxLength={128}
        placeholder={gt`Name`}
        placeholderTextColor={MatterColors.placeholder}
        selectionColor={tint}
        returnKeyType="next"
        value={props.name}
        onChangeText={props.onNameChange}
        onBlur={props.onNameBlur}
        style={[styles.input, { minHeight: 30 * fontScale }]}
      />
    </TextRow>
  );
}

export function BotInstructionsField(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur?: () => void;
}) {
  const tint = useMatterTint();
  const { fontScale } = useWindowDimensions();
  return (
    <TextRow>
      <TextInput
        accessibilityLabel={props.label}
        multiline
        maxLength={8000}
        placeholder={props.placeholder}
        placeholderTextColor={MatterColors.placeholder}
        selectionColor={tint}
        value={props.value}
        onChangeText={props.onChange}
        onBlur={props.onBlur}
        textAlignVertical="top"
        style={[styles.input, { minHeight: Math.max(110, 66 * fontScale) }]}
      />
    </TextRow>
  );
}

/** Name and role in one card, as Contacts opens a contact on its name. */
export function BotNameRoleSection(props: {
  readonly name: string;
  readonly rolePrompt: string;
  readonly onNameChange: (value: string) => void;
  readonly onRoleChange: (value: string) => void;
  readonly onNameBlur?: () => void;
  readonly onRoleBlur?: () => void;
}) {
  const gt = useGT();
  return (
    <MSection
      footer={gt`The role is the bot’s standing brief: what it does, how it works and what it should leave to you.`}
    >
      <BotNameField
        name={props.name}
        onNameChange={props.onNameChange}
        onNameBlur={props.onNameBlur}
      />
      <BotInstructionsField
        label={gt({ context: "a bot's standing instructions" })`Role`}
        placeholder={gt`Role, such as “Reviews every pull request and keeps the changelog”`}
        value={props.rolePrompt}
        onChange={props.onRoleChange}
        onBlur={props.onRoleBlur}
      />
    </MSection>
  );
}

function TextRow(props: { readonly children: React.ReactNode }) {
  const onLayout = useMatterRowTextEdge();
  return (
    <View style={styles.textRow} onLayout={onLayout}>
      {props.children}
    </View>
  );
}

const PREVIEW = 88;
const CHIP = 44;

/**
 * The face, as Memoji's editor picks one: the bot as it will look, then its shape and colour as
 * rows of choices. The preview hops when tapped.
 */
export function BotAvatarSection(props: {
  readonly identity: string;
  readonly avatar: MascotAvatar;
  readonly onChange: (avatar: MascotAvatar) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const dark = useColorScheme() === "dark";
  const shapeNames: Record<(typeof SHIPPED_BOT_AVATAR_SHAPE_KEYS)[number], string> = {
    bean: gt({ context: "bot avatar shape" })`Bean`,
    egg: gt({ context: "bot avatar shape" })`Egg`,
    capsule: gt({ context: "bot avatar shape" })`Capsule`,
    cylinder: gt({ context: "bot avatar shape" })`Cylinder`,
    gem: gt({ context: "bot avatar shape" })`Gem`,
    crystal: gt({ context: "bot avatar shape" })`Crystal`,
    shield: gt({ context: "bot avatar shape" })`Shield`,
    dome: gt({ context: "bot avatar shape" })`Dome`,
    arch: gt({ context: "bot avatar shape" })`Arch`,
    leaf: gt({ context: "bot avatar shape" })`Leaf`,
    square: gt({ context: "bot avatar shape" })`Square`,
    sparkle: gt({ context: "bot avatar shape" })`Sparkle`,
    clover: gt({ context: "bot avatar shape" })`Clover`,
    flower: gt({ context: "bot avatar shape" })`Flower`,
    heart: gt({ context: "bot avatar shape" })`Heart`,
    house: gt({ context: "bot avatar shape" })`House`,
    star: gt({ context: "bot avatar shape" })`Star`,
    pumpkin: gt({ context: "bot avatar shape" })`Pumpkin`,
    turkey: gt({ context: "bot avatar shape" })`Turkey`,
    snowflake: gt({ context: "bot avatar shape" })`Snowflake`,
    hex: gt({ context: "bot face shape" })`Hexagon`,
    wedge: gt({ context: "bot face shape" })`Wedge`,
    squircle: gt({ context: "bot face shape" })`Rounded Square`,
    tablet: gt({ context: "bot face shape" })`Tablet`,
    pebble: gt({ context: "bot face shape" })`Pebble`,
    blob: gt({ context: "bot face shape" })`Blob`,
    teardrop: gt({ context: "bot face shape" })`Teardrop`,
    cloud: gt({ context: "bot face shape" })`Cloud`,
  };
  const colorNames: Record<BotColorId, string> = {
    black: gt({ context: "bot avatar color" })`Black`,
    white: gt({ context: "bot face color" })`White`,
    violet: gt({ context: "bot face color" })`Violet`,
    green: gt({ context: "bot face color" })`Green`,
    orange: gt({ context: "bot face color" })`Orange`,
    cyan: gt({ context: "bot face color" })`Cyan`,
    blue: gt({ context: "bot face color" })`Blue`,
    yellow: gt({ context: "bot face color" })`Yellow`,
    brown: gt({ context: "bot face color" })`Brown`,
    red: gt({ context: "bot face color" })`Red`,
    magenta: gt({ context: "bot face color" })`Magenta`,
    gray: gt({ context: "bot face color" })`Gray`,
  };
  const pick = (avatar: MascotAvatar) => {
    selectionHaptic();
    props.onChange(avatar);
  };
  return (
    <>
      <MSection header={gt({ context: "a bot's avatar" })`Face`}>
        <View
          style={styles.preview}
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${shapeNames[SHIPPED_BOT_AVATAR_SHAPE_KEYS[props.avatar.shape]!]}, ${colorNames[props.avatar.color]}`}
        >
          <MatterBotAvatar
            avatar={props.avatar}
            identity={props.identity}
            size={PREVIEW}
            activity="idle"
            motion="live"
            pokeable
          />
        </View>
        <View
          style={[styles.choices, styles.shapeGrid]}
          accessibilityRole="radiogroup"
          accessibilityLabel={gt`Shape`}
        >
          {SHIPPED_BOT_AVATAR_SHAPE_KEYS.map((key, shape) => {
            const selected = shape === props.avatar.shape;
            return (
              <Pressable
                key={key}
                accessibilityRole="radio"
                accessibilityLabel={shapeNames[key]}
                accessibilityState={{ selected }}
                onPress={() => pick({ ...props.avatar, shape })}
                style={[styles.chip, selected ? { borderColor: tint } : null]}
              >
                <MatterBotAvatar
                  avatar={{ ...props.avatar, shape }}
                  identity={`${props.identity}:${key}`}
                  size={CHIP - 10}
                  activity="idle"
                  motion="static"
                />
              </Pressable>
            );
          })}
        </View>
        <View style={styles.choices} accessibilityRole="radiogroup" accessibilityLabel={gt`Color`}>
          {BOT_COLOR_LIST.map((color) => {
            const selected =
              color.id === (props.avatar.color === "white" ? "black" : props.avatar.color);
            return (
              <Pressable
                key={color.id}
                accessibilityRole="radio"
                accessibilityLabel={colorNames[color.id]}
                accessibilityState={{ selected }}
                onPress={() => pick({ ...props.avatar, color: color.id })}
                style={[styles.swatchRing, selected ? { borderColor: tint } : null]}
              >
                <View
                  style={[
                    styles.swatch,
                    {
                      backgroundColor: botColorHex(color.id, dark),
                      experimental_backgroundImage: avatarPalette(color.id, dark).gradient,
                    },
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
      </MSection>
    </>
  );
}

/** The computer a new bot lives on. It can't change once the bot exists, except by a move. */
export function BotMachineRow(props: {
  readonly environmentId: EnvironmentId;
  readonly machines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly disabled: boolean;
  readonly onMachine: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const { machines } = props;
  const disconnected = !machines.some((machine) => machine.environmentId === props.environmentId);
  return (
    <TaskMenuRow
      key={JSON.stringify(machines.map((item) => item.environmentId))}
      title={gt`Runs On`}
      icon={{ name: "desktopcomputer", tile: MatterColors.gray }}
      choices={[
        ...(disconnected ? [{ value: props.environmentId, label: gt`Disconnected` }] : []),
        ...machines.map((machine) => ({ value: machine.environmentId, label: machine.label })),
      ]}
      disabled={props.disabled || machines.length === 0}
      selected={props.environmentId}
      onSelect={props.onMachine}
    />
  );
}

/** The bot's model and its project, as pop-up rows. */
export function BotPlacementSection(props: {
  readonly environmentId: EnvironmentId;
  readonly draft: Pick<BotDraft, "providerInstanceId" | "model" | "options" | "projectId">;
  /** Only the project, or everything but it, for a form that asks for them apart. */
  readonly part?: "project" | "model";
  readonly projectLocked?: boolean;
  readonly modelDisabled?: boolean;
  readonly newBotModelRows?: React.ReactNode;
  readonly placementDisabled?: boolean;
  readonly newBotProjects?: readonly { readonly id: ProjectId; readonly title: string }[];
  readonly lead?: {
    readonly delegate: boolean;
    readonly disabled: boolean;
    readonly onDelegateChange: (value: boolean) => void;
  } | null;
  readonly onChange: (patch: Partial<BotDraft>) => void;
}) {
  const gt = useGT();
  const config = useEnvironmentServerConfig(props.environmentId);
  const projects = useProjects();
  const models = props.newBotModelRows
    ? []
    : buildModelOptions(config, null, undefined, props.draft.projectId).filter(
        (option) =>
          (!option.isHidden && !option.isLegacy && !option.isUnavailable) ||
          (option.selection.instanceId === props.draft.providerInstanceId &&
            option.selection.model === props.draft.model),
      );
  const selectedOption =
    models.find(
      (option) =>
        option.selection.instanceId === props.draft.providerInstanceId &&
        option.selection.model === props.draft.model,
    ) ?? null;
  const selectedModel = selectedOption?.key ?? "";
  const currentSelection =
    props.draft.providerInstanceId && props.draft.model
      ? createModelSelection(props.draft.providerInstanceId, props.draft.model, props.draft.options)
      : null;
  const effort = !props.newBotModelRows && selectedOption ? newBotEffort(selectedOption) : null;
  const effortValues = effort?.choices.map((choice) => ({
    value: String(choice.id),
    label: "label" in choice ? choice.label : choice.id ? gt`On` : gt`Off`,
  }));
  const modelChoices: MChoice<string>[] = models.map((option) => ({
    value: option.key,
    label: option.label,
    description: option.providerLabel,
  }));
  const candidates =
    props.newBotProjects ??
    projects.filter(
      (project) =>
        project.environmentId === props.environmentId &&
        (project.id === props.draft.projectId ||
          (!project.archivedAt && !isScratchProject(project, config?.scratchWorkspaceRoot))),
    );
  const projectChoices: MChoice<string>[] = candidates.map((project) => ({
    value: project.id,
    label: project.title,
  }));
  const selectedProject = candidates.find((project) => project.id === props.draft.projectId);
  const requiresProject = !!props.lead || !config?.scratchWorkspaceRoot;
  if (!requiresProject) {
    projectChoices.unshift({ value: "none", label: gt({ context: "no project for a bot" })`None` });
  }
  const needsProject = !selectedProject && (requiresProject || props.draft.projectId !== null);
  if (needsProject) {
    projectChoices.unshift({ value: "", label: gt`Choose a project` });
  }
  return (
    <MSection
      footer={
        props.projectLocked || props.part === "model"
          ? undefined
          : requiresProject
            ? candidates.length === 0
              ? config?.scratchWorkspaceRoot
                ? gt`Add a project on this computer or choose another job.`
                : gt`Add a project on this computer before creating a bot.`
              : needsProject && props.lead
                ? gt`A project lead needs a project on this machine.`
                : undefined
            : gt`A bot works in its project’s folder, or in a scratch folder without one.`
      }
    >
      {props.part === "project"
        ? null
        : (props.newBotModelRows ?? [
            <TaskMenuRow
              key="model"
              title={gt`Model`}
              icon={{ name: "cpu", tile: MatterColors.indigo }}
              choices={
                selectedModel === ""
                  ? [
                      { value: "", label: gt({ context: "no model chosen yet" })`Choose…` },
                      ...modelChoices,
                    ]
                  : modelChoices
              }
              selected={selectedModel}
              disabled={props.modelDisabled === true}
              onSelect={(key) => {
                const option = models.find((candidate) => candidate.key === key);
                if (option) {
                  const next = switchBotModelSelection(
                    currentSelection,
                    option.selection.instanceId,
                    option.selection.model,
                    option.capabilities?.optionDescriptors,
                  );
                  props.onChange({
                    providerInstanceId: next.instanceId,
                    model: next.model,
                    options: next.options ?? [],
                  });
                }
              }}
            />,
            effort && effortValues && currentSelection ? (
              <TaskMenuRow
                key={JSON.stringify([
                  props.environmentId,
                  props.draft.projectId,
                  selectedOption?.key,
                  effort.id,
                  effortValues,
                ])}
                title={gt({ context: "model reasoning effort" })`Effort`}
                icon={{ name: "brain", tile: MatterColors.orange }}
                choices={[{ value: "", label: gt`Default` }, ...effortValues]}
                selected={String(
                  currentSelection.options?.find((item) => item.id === effort.id)?.value ?? "",
                )}
                disabled={props.modelDisabled === true}
                onSelect={(key) => {
                  const choice = effort.choices.find((item) => String(item.id) === key);
                  if (choice || key === "") {
                    const next = withNewBotEffort(currentSelection, effort.id, choice?.id ?? null);
                    props.onChange({
                      providerInstanceId: next.instanceId,
                      model: next.model,
                      options: next.options ?? [],
                    });
                  }
                }}
              />
            ) : null,
          ])}
      {props.part === "model" ? null : props.projectLocked ? (
        <MRow
          title={gt`Project`}
          icon={{ name: "folder.fill", tile: MatterColors.blue }}
          value={
            selectedProject?.title ??
            (props.draft.projectId
              ? gt`Unavailable`
              : gt({ context: "no project for a bot" })`None`)
          }
        />
      ) : (
        <TaskMenuRow
          key={
            props.newBotProjects &&
            JSON.stringify([props.environmentId, projectChoices.map((item) => item.value)])
          }
          title={gt`Project`}
          icon={{ name: "folder.fill", tile: MatterColors.blue }}
          choices={projectChoices}
          selected={selectedProject?.id ?? (needsProject ? "" : "none")}
          disabled={props.placementDisabled || (requiresProject && candidates.length === 0)}
          onSelect={(value) => {
            if (value)
              props.onChange({ projectId: value === "none" ? null : (value as ProjectId) });
          }}
        />
      )}
      {props.lead && props.part !== "project" ? (
        <MSwitchRow
          title={gt({ context: "bot permission" })`Delegate work`}
          subtitle={gt`Start subagents and delegated tasks on other accounts.`}
          icon={{ name: "person.2.fill", tile: MatterColors.indigo }}
          value={props.lead.delegate}
          disabled={props.lead.disabled}
          onValueChange={(value) => {
            if (props.lead && !props.lead.disabled) props.lead.onDelegateChange(value);
          }}
        />
      ) : null}
    </MSection>
  );
}

const styles = StyleSheet.create({
  menuOpen: { backgroundColor: PlatformColor("systemGray4") },
  textRow: { paddingHorizontal: 16, paddingVertical: 11 },
  input: { fontSize: 17, letterSpacing: -0.43, padding: 0, color: MatterColors.label },
  preview: { alignItems: "center", paddingTop: 20, paddingBottom: 12 },
  choices: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 2,
    alignSelf: "center",
    width: "100%",
    maxWidth: 440,
    paddingHorizontal: 10,
    paddingBottom: 14,
  },
  shapeGrid: { flexWrap: "wrap", justifyContent: "center", gap: 4 },
  chip: {
    width: CHIP,
    height: CHIP,
    borderRadius: 12,
    borderCurve: "continuous",
    borderWidth: 2,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  swatchRing: {
    flex: 1,
    maxWidth: 36,
    aspectRatio: 1,
    borderRadius: 18,
    borderWidth: 2,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  swatch: {
    width: "76%",
    aspectRatio: 1,
    borderRadius: 13,
    // A full point, so the white swatch still has an edge on a white row.
    borderWidth: 1,
    borderColor: MatterColors.separator,
  },
});
