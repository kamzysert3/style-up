import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Haptics for the few moments that earn them: the shutter, a choice changing,
 * a score landing, a destructive confirm. Used everywhere they would stop
 * meaning anything. Never throws; silent on web and unsupported devices.
 */
function fire(run: () => Promise<void>): void {
  if (Platform.OS === 'web') return;
  run().catch(() => {});
}

export const haptic = {
  /** The shutter: a firm, physical click. */
  shutter: () => fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)),
  /** A value or selection changed by one notch. */
  tick: () => fire(() => Haptics.selectionAsync()),
  /** Something finished well: a score landed, a rating saved. */
  success: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  /** About to do something that can't be undone. */
  warning: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
  /** It didn't work. */
  error: () => fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error)),
};
