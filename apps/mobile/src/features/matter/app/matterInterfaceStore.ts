import { Platform } from "react-native";

import { createDeviceChoice } from "./ui/deviceChoice";

export type MatterInterface = "matter" | "classic";

export const MATTER_INTERFACE_STORAGE_KEY = "mattr:mobile-interface:v1";

/** The new app is iOS-only; Android always runs the classic interface. */
export const MATTER_INTERFACE_AVAILABLE = Platform.OS === "ios";

export function parseStoredMatterInterface(raw: string | null): MatterInterface {
  if (raw === null) return "matter";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return "matter";
    return (parsed as Record<string, unknown>)[MATTER_INTERFACE_STORAGE_KEY] === "classic"
      ? "classic"
      : "matter";
  } catch {
    return "matter";
  }
}

const choice = createDeviceChoice<MatterInterface>({
  fileName: "matter-interface.json",
  parse: parseStoredMatterInterface,
  serialize: (value) => JSON.stringify({ [MATTER_INTERFACE_STORAGE_KEY]: value }),
  fallback: "matter",
});
let launched: MatterInterface | null = null;

/** The interface this launch opened in; launch links belong to it alone. */
export function launchedMatterInterface(): MatterInterface {
  return (launched ??= choice.get().value);
}

export function setMatterInterface(value: MatterInterface) {
  launchedMatterInterface();
  choice.set(value);
}

/** This device's interface. */
export function useMatterInterface(): MatterInterface {
  return choice.useChoice().value;
}

/** Whether the new interface is the one showing. */
export function matterInterfaceShowing(): boolean {
  return MATTER_INTERFACE_AVAILABLE && choice.get().value === "matter";
}
