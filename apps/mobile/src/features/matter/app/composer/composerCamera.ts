import * as Device from "expo-device";
import * as ImagePicker from "expo-image-picker";
import { msg } from "gt-react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { m } from "../../../../i18n/messages";

/** The Simulator has no camera, so the + menu leaves Take Photo out there. */
export const COMPOSER_SUPPORTS_CAMERA = Device.isDevice;

/** Takes one photo with the system camera; its file URI, or null when cancelled or refused. */
export async function takeComposerPhoto(): Promise<string | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    Dialog.alert(
      m(msg("Camera access is off")),
      m(msg("Turn on camera access in Settings to take a photo.")),
    );
    return null;
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 });
  if (result.canceled) return null;
  return result.assets[0]?.uri ?? null;
}
