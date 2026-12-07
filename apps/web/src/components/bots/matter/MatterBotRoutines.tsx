import type {
  EnvironmentId,
  MatterBotWithActivity,
  ScheduledTask,
  ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { useQuietThreadShell } from "../../../state/entities";
import { useEnvironmentQuery } from "../../../state/query";
import { serverEnvironment } from "../../../state/server";
import { WorkspacePageContainer } from "../../WorkspacePageContainer";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { SettingsScopeProvider } from "../../settings/SettingsScopeContext";
import { ScheduledTaskEditorDialog, ScheduledTaskRow } from "../../settings/ScheduledTasksSettings";
import { Button } from "../../ui/button";

const NO_SCOPE = {};
const ignoreScope = () => {};

/** Scheduled tasks bound to the bot: each runs as a message in its main chat. */
export function MatterBotRoutines({
  environmentId,
  bot,
  mainThreadId,
}: {
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
  mainThreadId: ThreadId | null;
}) {
  return (
    // The task rows and editor read the Settings scope; a bot's routines are never filtered.
    <SettingsScopeProvider search={NO_SCOPE} onChange={ignoreScope} singleEnvironment>
      <BotRoutineList environmentId={environmentId} bot={bot} mainThreadId={mainThreadId} />
    </SettingsScopeProvider>
  );
}

function BotRoutineList({
  environmentId,
  bot,
  mainThreadId,
}: {
  environmentId: EnvironmentId;
  bot: MatterBotWithActivity;
  mainThreadId: ThreadId | null;
}) {
  const gt = useGT();
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  const shell = useQuietThreadShell(
    mainThreadId ? { environmentId, threadId: mainThreadId } : null,
  );
  const [editing, setEditing] = useState<ScheduledTask | "new" | null>(null);
  const routines = tasksQuery.data?.tasks.filter((task) => task.botId === bot.id) ?? null;
  const projectId = shell?.projectId ?? bot.projectId;
  const canAdd = mainThreadId !== null && projectId !== null;
  return (
    <div data-mla-settings="" className="flex min-h-0 flex-1 flex-col">
      <div className="topbar-scroll-fade flex-1 overflow-y-auto" data-settings-page-scroll="">
        <WorkspacePageContainer width="readable" className="gap-8">
          <SettingsSection
            title={gt`Routines`}
            headerAction={
              <Button
                size="xs"
                variant="outline"
                data-mns-push=""
                disabled={!canAdd}
                onClick={() => setEditing("new")}
              >
                <PlusIcon />
                {gt`New routine`}
              </Button>
            }
          >
            {tasksQuery.error ? (
              <SettingsRow title={gt`Could not load routines`} description={tasksQuery.error} />
            ) : routines === null ? (
              <SettingsRow title={gt`Loading routines…`} />
            ) : routines.length === 0 ? (
              <SettingsRow
                title={gt`No routines yet`}
                description={gt`A routine sends ${{ name: bot.name }} a prompt on a schedule, in its own chat, like a standing check-in.`}
              />
            ) : (
              routines.map((task) => (
                <ScheduledTaskRow
                  key={task.id}
                  environmentId={environmentId}
                  task={task}
                  timeZone={tasksQuery.data?.timeZone}
                  onEdit={() => setEditing(task)}
                />
              ))
            )}
          </SettingsSection>
        </WorkspacePageContainer>
      </div>
      {editing !== null && mainThreadId !== null && projectId !== null ? (
        <ScheduledTaskEditorDialog
          initialEnvironmentId={environmentId}
          task={editing === "new" ? null : editing}
          bot={{ id: bot.id, threadId: mainThreadId, projectId }}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
