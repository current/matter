import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { isMatterBotsRequestError, matterBotsActions } from "../api/matterBots";
import { MRow, MSection } from "../ui/MList";
import { MatterColors } from "../ui/tokens";
import { useBotRequest } from "./useBotRequest";

/**
 * Host-wide shared memory files in the bot's Memory sheet.
 * Every bot on the machine reads these notes.
 */
export function BotSharedMemorySection({
  environmentId,
  canRead,
  reloadKey,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly canRead: boolean;
  readonly reloadKey: number;
  readonly onOpen: (path: string) => void;
}) {
  const gt = useGT();
  const files = useBotRequest(
    () =>
      matterBotsActions.sharedMemoryList(environmentId).catch((error: unknown) => {
        if (isMatterBotsRequestError(error) && error.status === 404) return [];
        throw error;
      }),
    canRead,
    JSON.stringify([environmentId, "shared-memory", reloadKey]),
  );

  if (!canRead || files.error !== null || !files.value || files.value.length === 0) return null;

  const sorted = [...files.value].sort((left, right) => left.path.localeCompare(right.path));
  return (
    <MSection
      header={gt`Shared memory`}
      footer={gt`Every bot on this machine reads shared memory.`}
      iconInset
    >
      {sorted.map((file) => (
        <MRow
          key={file.path}
          title={file.path}
          subtitle={new Date(file.updatedAt).toLocaleString([], {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
          icon={{ name: "person.2.fill", tile: MatterColors.blue }}
          onPress={() => onOpen(file.path)}
        />
      ))}
    </MSection>
  );
}
