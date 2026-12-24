import { useGT, useMessages } from "gt-react-native";
import type { EnvironmentId, ServerSettingsPatch } from "@t3tools/contracts";
import { settingsWriteErrorText } from "@t3tools/client-runtime/matter/settings-write-queue";

import * as Dialog from "../../components/ui/Dialog";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { createFailureAlert } from "./failureAlert";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

const alertFailure = createFailureAlert();

export function useSettingsWriter() {
  const gt = useGT();
  const m = useMessages();
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "environment settings update",
    reportFailure: true,
  });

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
        return settingsWriteErrorText(label, result, m);
      }),
    );
    const failures = outcomes.filter((outcome) => outcome !== null);
    for (const failure of failures) {
      alertFailure(failure, (message, closed) =>
        Dialog.alert(gt`Could not save settings`, message, [{ text: gt`OK`, onPress: closed }], {
          onDismiss: closed,
        }),
      );
    }
    return failures.length === 0;
  };
}
