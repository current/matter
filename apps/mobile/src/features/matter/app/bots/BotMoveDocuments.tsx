import {
  MATTER_DESKTOP_FILE_BYTES,
  type MatterDesktopDocuments,
  type MatterDesktopFile,
} from "@t3tools/contracts/matterNativeBots";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { documentsLimit } from "@t3tools/shared/matterBotTransferDocuments";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { MRow, MSection } from "../ui/MList";

export function MoveDocuments({
  available,
  selected,
  onChange,
}: {
  available: MatterDesktopDocuments;
  selected: readonly MatterDesktopFile[];
  onChange: (file: MatterDesktopFile) => void;
}) {
  const gt = useGT();
  const [limit, setLimit] = useState(12);
  const bytes = selected.reduce((sum, item) => sum + item.bytes, 0);
  const names = new Set(selected.map((f) => f.name));
  return (
    <MSection
      header={gt`Documents`}
      footer={
        available.truncated
          ? gt`The machine returned a partial list. Only selected files will move.`
          : gt`Up to 8 MB per file and 128 MB in total. Review checks each selected file on this device.`
      }
    >
      <MRow
        title={gt`Selected files`}
        value={String(selected.length)}
        subtitle={formatBytes(bytes)}
        accessory="none"
      />
      {available.files.slice(0, limit).map((file) => {
        const checked = names.has(file.name);
        const tooLarge = file.bytes > MATTER_DESKTOP_FILE_BYTES;
        const full = !checked && bytes + file.bytes > documentsLimit;
        const size = formatBytes(file.bytes);
        return (
          <MRow
            key={file.name}
            title={file.name}
            subtitle={
              tooLarge
                ? gt`${{ size }} · Over 8 MB`
                : full
                  ? gt`${{ size }} · Would exceed 128 MB`
                  : size
            }
            accessory={checked ? "check" : "none"}
            disabled={tooLarge || full}
            accessibilityHint={checked ? gt`Remove from selection` : gt`Select file`}
            onPress={() => onChange(file)}
          />
        );
      })}
      {available.files.length > limit ? (
        <MRow title={gt`Show More`} action onPress={() => setLimit(limit + 24)} accessory="none" />
      ) : available.files.length === 0 ? (
        <MRow title={gt`No documents`} accessory="none" />
      ) : null}
    </MSection>
  );
}
