import { getDocumentAsync } from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import * as WebBrowser from "expo-web-browser";
import { Linking } from "react-native";

import { removeDocumentPickerCacheFiles } from "../../../../../../lib/composerImages";
import { beginForegroundHandoff } from "../../../../../../lib/foreground-handoff";
import { uuidv4 } from "../../../../../../lib/uuid";

/**
 * Hands a file a card made (an .ics, a vCard, a draft's attachment) to the share sheet, where
 * Quick Look, Calendar, Contacts and Files take it. Nothing is written anywhere else.
 */
export async function shareCardFile(file: {
  readonly name: string;
  readonly content: string | Uint8Array;
  readonly mimeType: string;
  readonly uti?: string;
}): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  const directory = new Directory(Paths.cache, `matter-card-${uuidv4()}`);
  directory.create();
  try {
    const target = new File(directory, file.name);
    target.write(
      typeof file.content === "string" ? new TextEncoder().encode(file.content) : file.content,
    );
    const endHandoff = beginForegroundHandoff();
    try {
      await Sharing.shareAsync(target.uri, {
        dialogTitle: file.name,
        mimeType: file.mimeType,
        ...(file.uti ? { UTI: file.uti } : {}),
      });
      return true;
    } finally {
      endHandoff();
    }
  } finally {
    if (directory.exists) directory.delete();
  }
}

export interface PickedCardFile {
  readonly name: string;
  readonly contentType: string;
  readonly size: number;
  readonly contentBase64: string;
}

/** Files the user picks to attach to a draft, read as base64; null when cancelled. */
export async function pickCardFiles(): Promise<readonly PickedCardFile[] | null> {
  const endHandoff = beginForegroundHandoff();
  let result: Awaited<ReturnType<typeof getDocumentAsync>>;
  try {
    result = await getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  } finally {
    endHandoff();
  }
  if (result.canceled) return null;
  try {
    return await Promise.all(
      result.assets.map(async (asset) => {
        const file = new File(asset.uri);
        return {
          name: asset.name,
          contentType: asset.mimeType ?? "application/octet-stream",
          size: asset.size ?? file.size,
          contentBase64: await file.base64(),
        };
      }),
    );
  } finally {
    await removeDocumentPickerCacheFiles(result.assets.map((asset) => asset.uri));
  }
}

/** "12 KB", "1.4 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/**
 * Opens a link a card names: web pages in Safari's sheet (pages Apple Maps handles go to Maps),
 * `tel:` and `mailto:` to the system.
 */
export async function openCardUrl(url: string): Promise<void> {
  if (/^https:\/\/maps\.apple\.com\//.test(url) || !/^https?:\/\//.test(url)) {
    await Linking.openURL(url).catch(() => undefined);
    return;
  }
  await WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => undefined));
}
