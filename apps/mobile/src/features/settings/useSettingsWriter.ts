import { useGT, useMessages } from "gt-react-native";
import { environmentWriteFailure } from "@t3tools/client-runtime/environment-matrix";
import {
  createSettingsSaveQueue,
  saveScopedWrites,
} from "@t3tools/client-runtime/settings-save-queue";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsPatch } from "@t3tools/contracts/settings";
import { commandErrorText } from "@t3tools/client-runtime/matter/command-error";

import { appAtomRegistry } from "../../state/atom-registry";
import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { createFailureAlert } from "./failureAlert";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

<<<<<<< refs/up/ours
const alertFailure = createFailureAlert();

export function useSettingsWriter() {
  const gt = useGT();
  const m = useMessages();
||||||| refs/up/base
export function useSettingsWriter() {
  const gt = useGT();
=======
/** Every save that sends a setting whole goes through this, so none is built from older settings. */
export const queueSettingsSave = createSettingsSaveQueue((environmentId) =>
  appAtomRegistry.get(serverEnvironment.settingsValueAtom(environmentId)),
);

type SettingsPlan = (targets: readonly ScopedMobileSettingsTarget[]) => readonly {
  readonly environmentId: EnvironmentId;
  readonly patch: ServerSettingsPatch;
}[];

function useSaveWrites() {
>>>>>>> refs/up/theirs
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "environment settings update",
    reportFailure: true,
  });
<<<<<<< refs/up/ours

  return async (
    targets: readonly ScopedMobileSettingsTarget[],
    writes: readonly {
      readonly environmentId: EnvironmentId;
      readonly patch: ServerSettingsPatch;
    }[],
  ) => {
    const outcomes = await Promise.all(
      writes.map(async (entry) => {
        const result = await updateSettings({
          environmentId: entry.environmentId,
          input: { patch: entry.patch },
        });
        if (result._tag !== "Failure") return null;
        const label =
          targets.find((target) => target.environment.environmentId === entry.environmentId)
            ?.environment.label ?? entry.environmentId;
        return commandErrorText(label, result, m);
      }),
||||||| refs/up/base

  return async (
    targets: readonly ScopedMobileSettingsTarget[],
    writes: readonly {
      readonly environmentId: EnvironmentId;
      readonly patch: ServerSettingsPatch;
    }[],
  ) => {
    const outcomes = await Promise.all(
      writes.map(async (entry) => {
        const result = await updateSettings({
          environmentId: entry.environmentId,
          input: { patch: entry.patch },
        });
        if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return null;
        const label =
          targets.find((target) => target.environment.environmentId === entry.environmentId)
            ?.environment.label ?? entry.environmentId;
        const error = squashAtomCommandFailure(result);
        return gt`${{ environment: label }}: ${{ error: error instanceof Error ? error.message : String(error) }}`;
      }),
=======
  return (targets: readonly ScopedMobileSettingsTarget[], plan: SettingsPlan) =>
    saveScopedWrites(targets, plan, queueSettingsSave, (environmentId, patch) =>
      updateSettings({ environmentId, input: { patch } }),
>>>>>>> refs/up/theirs
    );
<<<<<<< refs/up/ours
    const failures = outcomes.filter((outcome) => outcome !== null);
    for (const failure of failures) {
      alertFailure(failure, (message, closed) =>
        Dialog.alert(gt`Could not save settings`, message, [{ text: gt`OK`, onPress: closed }], {
          onDismiss: closed,
        }),
||||||| refs/up/base
    const failures = outcomes.filter((outcome) => outcome !== null);
    if (failures.length > 0) {
      Dialog.alert(gt`Could not save settings`, failures.join("\n\n"));
=======
}

/** For a form: resolves what to show when a write did not land, or null once all did. */
export function useSettingsSave() {
  const m = useMessages();
  const saveWrites = useSaveWrites();
  return async (targets: readonly ScopedMobileSettingsTarget[], plan: SettingsPlan) =>
    environmentWriteFailure(await saveWrites(targets, plan), m)?.message ?? null;
}

/** Saves to each environment and resolves to whether all of them took it. */
export function useSettingsWriter() {
  const gt = useGT();
  const m = useMessages();
  const saveWrites = useSaveWrites();
  return async (targets: readonly ScopedMobileSettingsTarget[], plan: SettingsPlan) => {
    const { failed } = await saveWrites(targets, plan);
    // An interrupted write has neither; the lost connection already shows.
    const failures = failed.filter(({ error, refused }) => refused || error !== undefined);
    if (failures.length > 0) {
      Dialog.alert(
        gt`Could not save settings`,
        failures
          .map(
            ({ environment, reason }) =>
              gt`${{ environment: environment.label }}: ${{ error: reason(m) }}`,
          )
          .join("\n\n"),
>>>>>>> refs/up/theirs
      );
    }
<<<<<<< refs/up/ours
    return failures.length === 0;
||||||| refs/up/base
=======
    return failed.length === 0;
>>>>>>> refs/up/theirs
  };
}
