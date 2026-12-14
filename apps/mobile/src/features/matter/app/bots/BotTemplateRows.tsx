import {
  botTemplateHandle,
  botTemplateScheduleParts,
  type MatterBotTemplate,
} from "@t3tools/client-runtime/matter/bot-templates";
import type { MatterBotTemplateSchedule } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { MRow, MSection } from "../ui/MList";
import { MatterBotAvatar } from "./avatar/MatterBotAvatar";
import { MatterColors } from "../ui/tokens";

const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6].map((day) => new Date(Date.UTC(2023, 0, 1 + day)));

function useScheduleText() {
  const gt = useGT();
  return (schedule: MatterBotTemplateSchedule) => {
    const parts = botTemplateScheduleParts(schedule);
    if (parts.kind === "minutes") return gt`Every ${{ count: parts.count }} minutes`;
    if (parts.kind === "hours")
      return parts.count === 1 ? gt`Every hour` : gt`Every ${{ count: parts.count }} hours`;
    if (parts.kind === "days")
      return parts.count === 1 ? gt`Every day` : gt`Every ${{ count: parts.count }} days`;
    const time = parts.time;
    if (parts.days === "daily") return gt`Every day at ${{ time }}`;
    if (parts.days === "weekdays") return gt`Weekdays at ${{ time }}`;
    if (parts.days === "weekends") return gt`Weekends at ${{ time }}`;
    const format = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
    const days = parts.days.map((day) => format.format(WEEKDAYS[day])).join(", ");
    return gt`${{ days }} at ${{ time }}`;
  };
}

/**
 * What a template brings, one grouped section per kind, as Settings lists a profile's payload.
 * Its starter drafts are choices in New Bot's own Draft picker, so they get no list here.
 */
export function BotTemplateRows({
  template,
}: {
  template: Pick<MatterBotTemplate, "routines" | "playbooks">;
}) {
  const gt = useGT();
  const schedule = useScheduleText();
  return (
    <>
      {template.routines.length > 0 ? (
        <MSection
          header={gt`Routines`}
          footer={gt`Routines arrive paused. Turn them on in the bot’s routines when you’re ready.`}
        >
          {template.routines.map((routine) => (
            <MRow
              key={`${routine.title}:${JSON.stringify(routine.schedule)}`}
              title={routine.title}
              subtitle={schedule(routine.schedule)}
              icon={{ name: "clock.fill", tile: MatterColors.orange }}
            />
          ))}
        </MSection>
      ) : null}
      {template.playbooks.length > 0 ? (
        <MSection header={gt`Playbooks`}>
          {template.playbooks.map((file) => (
            <MRow
              key={file.path}
              title={file.path.slice("playbooks/".length).replace(/\.md$/, "")}
              value={gt`${{ count: Math.max(1, Math.round(new TextEncoder().encode(file.content).byteLength / 1024)) }} KB`}
              icon={{ name: "book.closed.fill", tile: MatterColors.green }}
            />
          ))}
        </MSection>
      ) : null}
    </>
  );
}

/** The template a new bot starts from, with a way to drop it again. */
export function NewBotTemplateSection({
  template,
  disabled,
  onPick,
  onRemove,
}: {
  template: MatterBotTemplate | null;
  disabled: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  if (!template)
    return (
      <MSection footer={gt`Fill in a new bot from a file someone shared with you.`}>
        <MRow
          title={gt`Start From a Template…`}
          action
          accessory="none"
          disabled={disabled}
          onPress={onPick}
        />
      </MSection>
    );
  return (
    <>
      <MSection
        header={gt`Template`}
        footer={gt`Templates never include memory, the journal, chats, permissions, models, accounts or sign-ins. You choose the computer, project and model.`}
      >
        <MRow
          title={template.name}
          subtitle={`@${botTemplateHandle(template.name)}`}
          {...(template.avatar
            ? {
                leading: (
                  <MatterBotAvatar
                    avatar={template.avatar}
                    identity={`template:${template.name}`}
                    size={30}
                    activity="idle"
                    motion="static"
                  />
                ),
              }
            : { icon: { name: "doc.on.doc.fill", tile: MatterColors.indigo } })}
        />
        <MRow
          title={gt`Choose Another Template…`}
          action
          accessory="none"
          disabled={disabled}
          onPress={onPick}
        />
        <MRow
          title={gt`Remove Template`}
          action
          destructive
          accessory="none"
          disabled={disabled}
          onPress={onRemove}
        />
      </MSection>
    </>
  );
}
