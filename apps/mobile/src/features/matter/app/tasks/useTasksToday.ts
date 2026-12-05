import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** The local day, moved on when the app returns to the foreground on a later one. */
export function useTasksToday(): Date {
  const [today, setToday] = useState(() => new Date());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the screen stays mounted for days, so due labels follow the clock when the app comes back
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      setToday((current) => {
        const now = new Date();
        return now.toDateString() === current.toDateString() ? current : now;
      });
    });
    return () => subscription.remove();
  }, []);
  return today;
}
