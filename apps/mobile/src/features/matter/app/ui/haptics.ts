import * as Haptics from "expo-haptics";

/** Haptics only at moments that matter: a commit, a success, a failure, a pick. */
export const tapHaptic = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
export const mediumHaptic = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
export const rigidHaptic = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
export const selectionHaptic = () => void Haptics.selectionAsync();
export const successHaptic = () =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
export const errorHaptic = () =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
