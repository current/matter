import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

const native =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<{ readonly isRootPageMissing?: () => Promise<boolean> }>(
        "T3NativeControls",
      )
    : null;

/** Whether the root stack is on screen without its page. */
export const isRootPageMissing = async () => (await native?.isRootPageMissing?.()) ?? false;
