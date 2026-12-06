import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/** Whether VoiceOver runs. */
export function useScreenReaderEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the system's VoiceOver setting
  useEffect(() => {
    let current = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((value) => {
      if (current) setEnabled(value);
    });
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setEnabled);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}
