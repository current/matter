import { MATTER_TASK_STATUSES, type MatterTask, type MatterTaskStatus } from "@t3tools/contracts";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { useMachineTasks } from "../api/matterTasks";
import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MSection, MRow } from "../ui/MList";
import { MEmptyState } from "../ui/MEmptyState";
import { MPlaceholderNote } from "../ui/MPlaceholder";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";

const STATUS_SYMBOL: Record<MatterTaskStatus, SFSymbol> = {
  todo: "circle",
  in_progress: "circle.lefthalf.filled",
  in_review: "eye.circle",
  done: "checkmark.circle.fill",
};

/**
 * Each machine's task board, read only (phase 2, package E, adds editing, Start and the board).
 * Done tasks are left out; the classic interface and the Mac show them.
 */
export function TasksScreen() {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const [reloadKey, setReloadKey] = useState(0);
  const { loading, machines, failed } = useMachineTasks(reloadKey);
  const statusLabel: Record<MatterTaskStatus, string> = {
    todo: gt("To Do"),
    in_progress: gt("In Progress"),
    in_review: gt("In Review"),
    done: gt("Done"),
  };
  const open = machines.flatMap((machine) =>
    machine.tasks.filter((task) => task.status !== "done").map((task) => ({ machine, task })),
  );
  const showMachine = machines.length > 1;

  return (
    <MGroupedScreen
      refreshControl={
        <RefreshControl
          refreshing={loading && reloadKey > 0}
          onRefresh={() => setReloadKey((key) => key + 1)}
        />
      }
    >
      {loading && reloadKey === 0 ? (
        <View style={{ paddingVertical: 24 }}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      ) : open.length === 0 ? (
        <MEmptyState
          symbol="checklist.checked"
          title={gt("No Open Tasks")}
          description={gt("Tasks you or your agents add on your Mac show up here.")}
        />
      ) : (
        MATTER_TASK_STATUSES.filter((status) => status !== "done").map((status) => {
          const rows = open
            .filter(({ task }) => task.status === status)
            .sort((left, right) => left.task.order - right.task.order);
          if (rows.length === 0) return null;
          return (
            <MSection key={status} header={statusLabel[status]}>
              {rows.map(({ machine, task }) => (
                <MRow
                  key={`${machine.environmentId}:${task.id}`}
                  leading={
                    <MSymbol
                      name={STATUS_SYMBOL[task.status]}
                      size={20}
                      color={task.status === "todo" ? "tertiaryLabel" : "blue"}
                    />
                  }
                  title={task.title}
                  subtitle={taskSubtitle(task, showMachine ? machine.label : null)}
                  subtitleLines={1}
                  accessory={task.linkedThreadRef ? "chevron" : "none"}
                  onPress={
                    task.linkedThreadRef
                      ? () => root.navigate("Chat", { ...task.linkedThreadRef! })
                      : undefined
                  }
                />
              ))}
            </MSection>
          );
        })
      )}
      {failed.length > 0 ? (
        <MText variant="footnote" color="secondaryLabel" style={{ paddingHorizontal: 36 }}>
          {gt("Couldn't read tasks from {machines}.", { machines: failed.join(", ") })}
        </MText>
      ) : null}
      <MPlaceholderNote
        description={gt("Adding, editing and starting tasks are coming to this interface.")}
      />
    </MGroupedScreen>
  );
}

function taskSubtitle(task: MatterTask, machine: string | null): string | undefined {
  const parts = [machine, task.dueDate, task.note.split("\n")[0]?.trim() || null].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
