import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { beginForegroundHandoff } from "../../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../../lib/uuid";

export function shareRoomTranscript(
  transcript: { name: string; markdown: string },
  allowed: () => boolean,
) {
  return shareMarkdownTranscript(
    { filename: transcript.name, content: transcript.markdown },
    allowed,
  );
}

export async function shareMarkdownTranscript(
  { filename, content }: { filename: string; content: string },
  allowed: () => boolean,
) {
  if (!(await Sharing.isAvailableAsync()) || !allowed()) return false;
  const directory = new Directory(Paths.cache, `matter-transcript-${uuidv4()}`);
  directory.create();
  try {
    const file = new File(directory, filename);
    const bytes = new TextEncoder().encode(content);
    await file.write(bytes);
    if (!allowed() || file.size !== bytes.byteLength) return false;
    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(file.uri, {
        dialogTitle: filename,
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
