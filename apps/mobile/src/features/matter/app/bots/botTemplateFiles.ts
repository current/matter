import {
  botTemplateFile,
  readBotTemplate,
  type MatterBotTemplate,
} from "@t3tools/client-runtime/matter/bot-templates";
import { MATTER_BOT_TEMPLATE_MAX_BYTES } from "@t3tools/contracts/matterBotTemplates";
import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";

import { removeDocumentPickerCacheFiles } from "../../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../lib/uuid";

/** Files → a template someone shared. Null when the user cancels; the file is checked strictly. */
export async function pickBotTemplate(): Promise<
  { template: MatterBotTemplate } | { error: string } | null
> {
  const endHandoff = beginForegroundHandoff();
  let result;
  try {
    result = await getDocumentAsync({
      multiple: false,
      copyToCacheDirectory: true,
      type: ["application/json", "public.json"],
    });
  } finally {
    endHandoff();
  }
  if (result.canceled) return null;
  const asset = result.assets[0];
  if (!asset) return null;
  try {
    const file = new File(asset.uri);
    // Refuse before reading: the picker copies any file, however large.
    if (file.size > MATTER_BOT_TEMPLATE_MAX_BYTES)
      return readBotTemplate(asset.name, new Uint8Array(MATTER_BOT_TEMPLATE_MAX_BYTES + 1));
    return readBotTemplate(asset.name, await file.bytes());
  } finally {
    await removeDocumentPickerCacheFiles([asset.uri]);
  }
}

/** The share sheet with the template as a file, removed from the cache once it closes. */
export async function shareBotTemplate(template: MatterBotTemplate) {
  if (!(await Sharing.isAvailableAsync())) return false;
  const { name, text } = botTemplateFile(template);
  const directory = new Directory(Paths.cache, `matter-template-${uuidv4()}`);
  directory.create();
  try {
    const file = new File(directory, name);
    const bytes = new TextEncoder().encode(text);
    await file.write(bytes);
    if (file.size !== bytes.byteLength) return false;
    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(file.uri, {
        dialogTitle: name,
        mimeType: "application/json",
        UTI: "public.json",
      });
      return true;
    } finally {
      endHandoff();
    }
  } finally {
    if (directory.exists) directory.delete();
  }
}
