import { AuthAccessWriteScope } from "@t3tools/contracts";
import { useState } from "react";
import { TextInput, type TextStyle } from "react-native";
import { useEnvironmentScope } from "../../../../../../state/session";
import { MatterColors } from "../../../ui/tokens";
import { CardButtons, type BotCardViewProps } from "./botCardParts";

export function ConfirmActions({
  card,
  actions,
  busy,
  act,
  environmentId,
  fieldStyle,
}: BotCardViewProps<"confirm"> & { fieldStyle: TextStyle }) {
  const { payload } = card;
  const canManage = useEnvironmentScope(environmentId, AuthAccessWriteScope);
  const [secret, setSecret] = useState("");
  const typing = payload.secretAction && payload.secretAction !== "remove";
  const waiting = busy !== null;
  return (
    <>
      {typing && canManage && actions.includes("confirm") ? (
        <TextInput
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          editable={!waiting}
          accessibilityLabel={payload.confirmLabel}
          value={secret}
          onChangeText={setSecret}
          style={[fieldStyle, { color: MatterColors.label, backgroundColor: MatterColors.fill }]}
        />
      ) : null}
      <CardButtons
        buttons={[
          actions.includes("cancel") && {
            key: "cancel",
            title: payload.cancelLabel,
            disabled: waiting,
            loading: busy === "cancel",
            onPress: () => void act({ action: "cancel" }),
          },
          actions.includes("confirm") &&
            canManage &&
            !!payload.alwaysLabel && {
              key: "always",
              title: payload.alwaysLabel,
              disabled: waiting,
              onPress: () => void act({ action: "confirm", alwaysAllow: true }),
            },
          actions.includes("confirm") &&
            (!payload.secretAction || canManage) && {
              key: "confirm",
              title: payload.confirmLabel,
              variant: "filled",
              destructive: payload.tone === "danger",
              disabled: waiting || (!!typing && !secret.trim()),
              loading: busy === "confirm",
              onPress: () => {
                void act({ action: "confirm", ...(typing ? { secret } : {}) });
                setSecret("");
              },
            },
        ]}
      />
    </>
  );
}
