import { getMessages, msg } from "gt-react-native";
import { Alert, type AlertButton } from "react-native";

import type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";
import { setPromptOpen } from "./openPrompt";

export type { ConfirmDialogRequest, TextInputDialogRequest } from "./Dialog.types";

export function alert(...args: Parameters<typeof Alert.alert>): void {
  Alert.alert(...args);
}

export async function choose(title: string, choices: readonly AlertButton[]): Promise<void> {
  const m = await getMessages();
  Alert.alert(title, undefined, [...choices, { text: m(msg("Cancel")), style: "cancel" }]);
}

let confirming = 0;

/** Whether a question from `confirm` waits for its answer. */
export function isConfirming(): boolean {
  return confirming > 0;
}

export async function confirm(request: ConfirmDialogRequest): Promise<void> {
  confirming += 1;
  const answered = (then: (() => void) | undefined) => () => {
    confirming -= 1;
    then?.();
  };
  const m = await getMessages();
  Alert.alert(request.title, request.message, [
    {
      text: request.cancelText ?? m(msg("Cancel")),
      style: "cancel",
      onPress: answered(request.onCancel),
    },
    {
      text: request.confirmText,
      style: request.destructive ? "destructive" : "default",
      onPress: answered(request.onConfirm),
    },
  ]);
}

export async function prompt(request: TextInputDialogRequest): Promise<void> {
  const m = await getMessages();
  setPromptOpen(true);
  Alert.prompt(
    request.title,
    request.message,
    [
      {
        text: request.cancelText ?? m(msg("Cancel")),
        style: "cancel",
        onPress: () => {
          setPromptOpen(false);
          request.onCancel?.();
        },
      },
      {
        text: request.confirmText,
        onPress: (value) => {
          setPromptOpen(false);
          request.onConfirm(value ?? "");
        },
      },
    ],
    "plain-text",
    request.initialValue,
  );
}

export function Host() {
  return null;
}
