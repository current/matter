import * as Device from "expo-device";

/** The Simulator has no camera, so the + menu leaves Take Photo out there. */
export const COMPOSER_SUPPORTS_CAMERA = Device.isDevice;
