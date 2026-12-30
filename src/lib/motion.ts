import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/**
 * Spring described the way a designer thinks about it: how fast it gets there
 * (`response`, seconds) and whether it overshoots (`dampingRatio`, 1 = no
 * bounce). Converted to the stiffness/damping pair Animated.spring expects.
 * Springs start from the value on screen, so a press released mid-animation
 * reverses smoothly instead of jumping.
 */
export function spring(response: number, dampingRatio = 1) {
  return {
    mass: 1,
    stiffness: (2 * Math.PI / response) ** 2,
    damping: (4 * Math.PI * dampingRatio) / response,
  };
}

export const springs = {
  /** Finger down: near-instant, so the control answers the touch, not the release. */
  pressIn: spring(0.15),
  /** Finger up: a touch slower, settling without bounce. */
  pressOut: spring(0.3),
} as const;

/** ease-out cubic, for reveals that are shown rather than touched. */
export const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Follows the system "Reduce Motion" setting, including changes while the app is open. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReduced(value);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}
