import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { haptic } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { colors, radius, spacing, type } from '@/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * The app's one press behavior. The control sinks the instant a finger lands
 * (not on release) and springs back from wherever it is, so a quick tap, a
 * long hold and a drag-away-to-cancel all feel continuous.
 */
export function PressableScale({
  scaleTo = 0.97,
  style,
  onPressIn,
  onPressOut,
  children,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  /** How far it sinks. Smaller controls can take a deeper press. */
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  const [pressed] = useState(() => new Animated.Value(0));

  const animate = (toValue: number) =>
    Animated.spring(pressed, {
      toValue,
      useNativeDriver: true,
      ...(toValue === 1 ? springs.pressIn : springs.pressOut),
    }).start();

  return (
    <AnimatedPressable
      {...rest}
      onPressIn={(event: GestureResponderEvent) => {
        animate(1);
        onPressIn?.(event);
      }}
      onPressOut={(event: GestureResponderEvent) => {
        animate(0);
        onPressOut?.(event);
      }}
      style={[
        style,
        {
          opacity: pressed.interpolate({ inputRange: [0, 1], outputRange: [1, 0.86] }),
          transform: [
            { scale: pressed.interpolate({ inputRange: [0, 1], outputRange: [1, scaleTo] }) },
          ],
        },
      ]}
    >
      {children}
    </AnimatedPressable>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const busy = Boolean(loading || disabled);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ disabled: busy, busy: Boolean(loading) }}
      onPress={onPress}
      disabled={busy}
      style={[styles.primary, style]}
    >
      {/* Dimming lives on an inner layer: the press animation owns the outer opacity. */}
      <View style={[styles.buttonContent, busy && { opacity: 0.5 }]}>
        {loading ? (
          <ActivityIndicator color={colors.accentInk} />
        ) : (
          <Text style={styles.primaryLabel}>{label}</Text>
        )}
      </View>
    </PressableScale>
  );
}

export function SecondaryButton({
  label,
  onPress,
  style,
}: {
  label: string;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={onPress}
      style={[styles.secondary, style]}
    >
      <Text style={styles.secondaryLabel}>{label}</Text>
    </PressableScale>
  );
}

/** Round control that floats over photography: camera chrome, photo headers. */
export function IconButton({
  icon,
  label,
  onPress,
  disabled,
  size = 44,
  style,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  /** Read by screen readers; the icon alone says nothing. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      scaleTo={0.9}
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.iconButtonRound,
        { width: size, height: size, borderRadius: size / 2 },
        style,
      ]}
    >
      <Ionicons name={icon} size={Math.round(size * 0.5)} color={colors.ink} />
    </PressableScale>
  );
}

/** Header bar pinned to the safe area: back chevron, centered title, right slot. */
export function TopBar({
  title,
  right,
  showBack,
}: {
  title?: string;
  right?: ReactNode;
  showBack?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.topBarSide}>
        {showBack ? (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={12}
            scaleTo={0.9}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
            style={styles.iconButton}
          >
            <Ionicons name="chevron-back" size={26} color={colors.ink} />
          </PressableScale>
        ) : null}
      </View>
      {title ? (
        <Text style={styles.topBarTitle} numberOfLines={1}>
          {title}
        </Text>
      ) : (
        <View style={styles.topBarSide} />
      )}
      <View style={[styles.topBarSide, { alignItems: 'flex-end' }]}>{right}</View>
    </View>
  );
}

/** How much of the previous chip stays visible, so the row still reads as scrollable. */
const CHIP_PEEK = 72;

/** One choice out of a few: a row of chips that scrolls under the screen gutter. */
export function ChipRow<T extends string>({
  options,
  value,
  onChange,
  disabled,
  label,
}: {
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
  disabled?: boolean;
  /** Read by screen readers as the name of the group. */
  label: string;
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsets = useRef(new Map<T, number>());

  // The selection can change from outside (suggested tags) to a chip that is off-screen.
  const reveal = useCallback((id: T, animated: boolean) => {
    const x = offsets.current.get(id);
    if (x !== undefined) scroll.current?.scrollTo({ x: Math.max(0, x - CHIP_PEEK), animated });
  }, []);
  useEffect(() => reveal(value, true), [value, reveal]);

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={styles.chipScroll}
      contentContainerStyle={styles.chipRow}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <PressableScale
            key={option.id}
            onLayout={(event) => {
              offsets.current.set(option.id, event.nativeEvent.layout.x);
              if (selected) reveal(option.id, false);
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            scaleTo={0.94}
            onPress={() => {
              if (!selected) haptic.tick();
              onChange(option.id);
            }}
            style={[styles.chip, selected && styles.chipSelected]}
          >
            <Text
              style={[
                styles.chipLabel,
                selected && styles.chipLabelSelected,
                disabled && { opacity: 0.5 },
              ]}
            >
              {option.label}
            </Text>
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

/** A failure, with the way out: Settings when that is where it gets fixed. */
export function ErrorNote({ message, needsSettings }: { message: string; needsSettings: boolean }) {
  const router = useRouter();
  return (
    <View style={styles.errorNote}>
      <Text style={styles.errorText} accessibilityRole="alert">
        {message}
      </Text>
      {needsSettings ? (
        <SecondaryButton label="Open Settings" onPress={() => router.push('/settings')} />
      ) : null}
    </View>
  );
}

/** Small-caps section label. */
export function Eyebrow({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text accessibilityRole="header" style={[styles.eyebrow, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  buttonContent: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    color: colors.accentInk,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  secondary: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: radius.md,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  secondaryLabel: {
    color: colors.ink,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: -10,
  },
  iconButtonRound: {
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
    gap: spacing.sm,
    backgroundColor: colors.bg,
  },
  topBarSide: {
    width: 44,
    justifyContent: 'center',
  },
  topBarTitle: {
    ...type.title,
    color: colors.ink,
    textAlign: 'center',
    flex: 1,
  },
  // Bleed to the screen edges so chips scroll under the gutter instead of clipping at it.
  chipScroll: { marginHorizontal: -spacing.xl, flexGrow: 0 },
  chipRow: {
    paddingHorizontal: spacing.xl,
    gap: spacing.sm,
  },
  chip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg + 2,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipSelected: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  chipLabel: {
    ...type.label,
    fontWeight: '600',
    color: colors.ink,
  },
  chipLabelSelected: { color: colors.accentInk },
  errorNote: { gap: spacing.md },
  errorText: {
    ...type.body,
    color: colors.bad,
  },
  eyebrow: {
    ...type.eyebrow,
    color: colors.inkMuted,
  },
});
