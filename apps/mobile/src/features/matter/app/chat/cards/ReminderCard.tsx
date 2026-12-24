import { isMatterReminder } from "@t3tools/client-runtime/work-log/thread-feed";
import { useGT } from "gt-react-native";

import { MText } from "../../ui/MText";
import { CardHeader, CardSurface } from "./cardSurface";
import type { MatterChatCardProps } from "./index";

export function ReminderCard({ entry }: MatterChatCardProps) {
  const gt = useGT();
  const { item } = entry;
  if (!isMatterReminder(item)) return null;
  return (
    <CardSurface>
      <CardHeader
        symbol="bell"
        title={gt`Reminder`}
        caption={new Date(item.reminderDueAt).toLocaleString([], {
          dateStyle: "medium",
          timeStyle: "short",
        })}
      />
      <MText selectable dataDetectorType="none">
        {item.message}
      </MText>
    </CardSurface>
  );
}
