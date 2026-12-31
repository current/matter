import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotArtifact } from "@t3tools/contracts/matterBotArtifacts";
import { MATTER_ROUTINE_INPUT_LIMIT } from "@t3tools/contracts/scheduledTask";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { useStableCallback } from "../../../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../../../../state/presentation";
import { serverEnvironment } from "../../../../../state/server";
import { readEnvironmentScope } from "../../../../../state/session";
import { botArtifacts } from "../../api/matterBotArtifacts";
import { isBotReadCurrent } from "../../api/matterBots";
import { artifactIcons } from "../../bots/artifactIcons";
import { useBotRequest } from "../../bots/useBotRequest";
import { MRow, MSection } from "../../ui/MList";
import { MatterColors } from "../../ui/tokens";
import { MMenuRow, MNoteRow, MTextFieldRow } from "../kit/MSettingsRows";
import { chooseInput, type InputFiles } from "./routineInputs";

export type InputTarget = {
  environmentId: EnvironmentId;
  botId: string;
  sessionId: string;
  origin: string;
};

export function currentInputTarget(target: InputTarget, write: boolean) {
  const { environmentId } = target;
  return (
    isBotReadCurrent(target, target) &&
    (!write || readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) &&
    appAtomRegistry.get(connectedEnvironmentIdsAtom).includes(environmentId) &&
    appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .matterRoutineInputs === true
  );
}

export function RoutineInputsSection(props: {
  target: InputTarget | null;
  files: InputFiles;
  invalid: boolean;
  cleared: boolean;
  disabled: boolean;
  unavailable: string | null;
  onChange: (files: InputFiles) => void;
}) {
  const gt = useGT();
  const { target, files, invalid, cleared, disabled, unavailable } = props;
  const [picker, setPicker] = useState<{ replace: string | null; search: string } | null>(null);
  const [generation, setGeneration] = useState(0);
  const request = useBotRequest(
    async () => {
      if (!target || !currentInputTarget(target, false)) throw new Error("Unavailable");
      const list = await botArtifacts.list(target);
      if (!currentInputTarget(target, false)) throw new Error("Unavailable");
      return list;
    },
    !!target && !invalid && (files.length > 0 || !!picker),
    JSON.stringify([target, generation]),
  );
  const library = request.value;
  const editable = !!target && !disabled;
  const update = useStableCallback(
    (before: InputFiles, next: InputFiles, selection: typeof picker = null) => {
      if (
        !editable ||
        selection !== picker ||
        before !== files ||
        !currentInputTarget(target, true)
      )
        return;
      setPicker(null);
      props.onChange(next);
    },
  );
  const open = useStableCallback((replace: string | null) => {
    if (
      !editable ||
      picker ||
      !currentInputTarget(target, true) ||
      (replace !== null && !files.some((item) => item.artifactId === replace))
    )
      return;
    setGeneration((value) => value + 1);
    setPicker({ replace, search: "" });
  });
  const kindLabel = (item: MatterBotArtifact) =>
    item.kind === "doc"
      ? gt`Markdown`
      : item.kind === "html"
        ? gt`HTML text`
        : item.kind === "ui"
          ? gt`Interactive UI JSON`
          : gt`React text`;
  const count = files.length;
  const limit = MATTER_ROUTINE_INPUT_LIMIT;
  const choosing = picker && editable ? picker : null;
  const query = choosing?.search.trim().toLocaleLowerCase() ?? "";
  const choices = library?.filter(
    (item) =>
      !files.some((file) => file.artifactId === item.id) &&
      item.title.toLocaleLowerCase().includes(query),
  );
  const missing =
    library &&
    files.some(
      (file) =>
        !library.some((item) => item.id === file.artifactId && item.version >= file.version),
    );
  return (
    <MSection
      header={count ? gt`Saved inputs · ${{ count }} of ${{ limit }}` : gt`Saved inputs`}
      captionInk={MatterColors.secondaryInk}
      footer={
        cleared && !count
          ? gt`Save to remove the inputs. Copies already in the chat will stay there.`
          : gt`Each run copies these versions into the bot’s main chat. Anyone who can read the chat can read the copies.`
      }
    >
      {unavailable ? (
        <MNoteRow tone="orange" symbol="exclamationmark.triangle.fill">
          {unavailable}
        </MNoteRow>
      ) : null}
      {missing ? (
        <MNoteRow tone="orange" symbol="exclamationmark.triangle.fill">
          {gt`Runs are blocked until you replace or remove unavailable inputs.`}
        </MNoteRow>
      ) : null}
      {invalid && !cleared ? (
        <MNoteRow tone="orange" symbol="exclamationmark.triangle.fill">
          {gt`Saved inputs are damaged. Clear them and save before adding new ones.`}
        </MNoteRow>
      ) : null}
      {!invalid &&
        files.map(({ artifactId, version }, index) => {
          const item = library?.find((file) => file.id === artifactId);
          const missing = !!library && (!item || item.version < version);
          const newer = item && item.version > version ? item : null;
          const details = {
            title: item?.title ?? gt`Input ${{ number: index + 1 }}`,
            subtitle: [
              item && kindLabel(item),
              gt`Version ${{ version }}`,
              missing && gt`Unavailable`,
              choosing?.replace === artifactId && gt`Choose a replacement below`,
              newer && gt`Version ${{ latest: newer.version }} available`,
            ]
              .filter(Boolean)
              .join(" · "),
            ...(item ? { icon: artifactIcons[item.kind] } : {}),
          };
          if (!editable || choosing)
            return <MRow key={artifactId} {...details} detailColor="secondaryInk" />;
          return (
            <MMenuRow
              key={JSON.stringify([artifactId, version, item?.version])}
              {...details}
              placeholder={gt`Edit`}
              selected={undefined}
              choices={[
                ...(newer
                  ? [
                      {
                        value: "latest",
                        label: gt`Use version ${{ latest: newer.version }}`,
                        icon: "arrow.up.circle" as const,
                      },
                    ]
                  : []),
                { value: "replace", label: gt`Replace`, icon: "arrow.triangle.2.circlepath" },
                { value: "remove", label: gt`Remove`, icon: "minus.circle" },
              ]}
              onSelect={(action) => {
                if (action === "replace") open(artifactId);
                if (action === "remove")
                  update(
                    files,
                    files.filter((file) => file.artifactId !== artifactId),
                  );
                if (action === "latest" && newer)
                  update(
                    files,
                    chooseInput(files, artifactId, { artifactId, version: newer.version }),
                  );
              }}
            />
          );
        })}
      {choosing ? (
        <MRow action title={gt`Cancel`} accessory="none" onPress={() => setPicker(null)} />
      ) : editable && !invalid && count < limit ? (
        <MRow action title={gt`Add Input`} accessory="none" onPress={() => open(null)} />
      ) : null}
      {editable && !choosing && ((invalid && !cleared) || count > 1) ? (
        <MRow
          destructive
          title={gt`Clear Inputs`}
          accessory="none"
          onPress={() => update(files, [])}
        />
      ) : null}
      {target && !invalid && (choosing || count > 0) && !library ? (
        request.error ? (
          <MRow
            title={gt`Couldn’t load saved files`}
            action
            accessory="none"
            value={gt`Try Again`}
            onPress={request.reload}
          />
        ) : (
          <MRow title={gt`Loading saved files…`} accessory="spinner" />
        )
      ) : null}
      {choosing && library && library.length > 6 ? (
        <MTextFieldRow
          search
          value={choosing.search}
          placeholder={gt`Search saved files`}
          accessibilityLabel={gt`Search saved files`}
          autoCapitalize="none"
          onChangeText={(search) => setPicker({ ...choosing, search })}
        />
      ) : null}
      {choosing && choices?.length === 0 ? (
        <MNoteRow>
          {query ? gt`No matching files.` : gt`This bot has no other saved files.`}
        </MNoteRow>
      ) : null}
      {choosing &&
        choices?.map((item) => (
          <MRow
            key={item.id}
            title={item.title}
            subtitle={[kindLabel(item), gt`Version ${{ version: item.version }}`].join(" · ")}
            icon={artifactIcons[item.kind]}
            accessory="none"
            detailColor="secondaryInk"
            accessibilityHint={
              choosing.replace
                ? gt`Replaces the selected input.`
                : gt`Adds this version to the routine.`
            }
            onPress={() =>
              update(
                files,
                chooseInput(files, choosing.replace, {
                  artifactId: item.id,
                  version: item.version,
                }),
                choosing,
              )
            }
          />
        ))}
    </MSection>
  );
}
