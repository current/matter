import * as Device from "expo-device";
import { msg } from "gt-react-native";
import { Linking } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { mSource as m } from "gt-react-native";
import type { ComposerMediaSource } from "../../../../lib/composerImages";

/** The Simulator has no camera, so the + menu leaves Take Photo out there. */
export const COMPOSER_SUPPORTS_CAMERA = Device.isDevice;

/**
 * The system camera (UIImagePickerController), as Messages and Mail offer it. Upstream's composer
 * draws its own camera panel; the Matter app keeps the native sheet.
 */
export const SYSTEM_CAMERA_SOURCE: ComposerMediaSource = {
  captureMedia: async (maxVideoBytes) => {
    // Expo's iOS camera picker crashes rather than rejects where there is no camera.
    if (!COMPOSER_SUPPORTS_CAMERA) throw new Error("No camera on this device");
    const imagePicker = await import("expo-image-picker");
    let permission = await imagePicker.getCameraPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) {
      permission = await imagePicker.requestCameraPermissionsAsync();
    }
    if (!permission.granted) {
      if (!permission.canAskAgain) {
        Dialog.alert(
          m(msg("Camera access needed")),
          m(msg("Camera access was denied for this app. Open Settings to enable it.")),
          [
            { text: m(msg("Cancel")), style: "cancel" },
            { text: m(msg("Open Settings")), onPress: () => void Linking.openSettings() },
          ],
        );
      }
      return null;
    }
    return imagePicker.launchCameraAsync({
      mediaTypes: maxVideoBytes > 0 ? ["images", "videos"] : ["images"],
      base64: false,
      quality: 1,
    });
  },
};
