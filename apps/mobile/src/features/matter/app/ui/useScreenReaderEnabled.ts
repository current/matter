import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

let enabled = false;
let following = false;
const listeners = new Set<() => void>();

function follow(value: boolean) {
  if (enabled === value) return;
  enabled = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!following) {
    following = true;
    AccessibilityInfo.addEventListener("screenReaderChanged", follow);
    void AccessibilityInfo.isScreenReaderEnabled().then(follow);
  }
  return () => listeners.delete(listener);
}

const getEnabled = () => enabled;

/** Whether VoiceOver runs. */
export function useScreenReaderEnabled(): boolean {
  return useSyncExternalStore(subscribe, getEnabled, getEnabled);
}
