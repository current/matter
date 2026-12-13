import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { beginForegroundHandoff } from "../../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../../lib/uuid";

export async function shareRoomTranscript(
  transcript: { name: string; markdown: string },
  allowed: () => boolean,
) {
  if (!(await Sharing.isAvailableAsync()) || !allowed()) return false;
  const directory = new Directory(Paths.cache, `matter-room-${uuidv4()}`);
  directory.create();
  try {
    const file = new File(directory, transcript.name);
    const bytes = new TextEncoder().encode(transcript.markdown);
    await file.write(bytes);
    if (!allowed() || file.size !== bytes.byteLength) return false;
    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(file.uri, {
        dialogTitle: transcript.name,
        mimeType: "text/markdown",
      });
      return true;
    } finally {
      endHandoff();
    }
  } finally {
    if (directory.exists) directory.delete();
  }
}
