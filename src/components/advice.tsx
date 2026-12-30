import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Eyebrow, PressableScale } from '@/components/ui';
import { shoppingUrl, type BuySuggestion, type WardrobeItem } from '@/lib/wardrobe';
import { colors, radius, spacing, type } from '@/theme';

/** One of the user's own items beside a line of advice. Tapping it opens the item. */
export function ItemAdvice({
  item,
  title,
  children,
}: {
  /** null when it was deleted after the advice was saved. */
  item: WardrobeItem | null;
  title: string;
  children?: ReactNode;
}) {
  const router = useRouter();
  const body = (
    <>
      {item ? (
        <Image source={{ uri: item.photoUri }} style={styles.photo} contentFit="cover" />
      ) : (
        <View style={[styles.photo, styles.photoMissing]}>
          <Ionicons name="shirt-outline" size={28} color={colors.inkMuted} />
        </View>
      )}
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        {children}
        {item ? null : <Text style={styles.muted}>No longer in your wardrobe</Text>}
      </View>
    </>
  );
  if (!item) return <View style={styles.row}>{body}</View>;
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityHint="Opens this item"
      onPress={() => router.push({ pathname: '/item', params: { id: String(item.id) } })}
      style={styles.row}
    >
      {body}
    </PressableScale>
  );
}

/** A piece the user doesn't own. A search link only: no product, shop or price is implied. */
export function BuyCard({ buy }: { buy: BuySuggestion }) {
  return (
    <View style={styles.buy}>
      <Eyebrow>Worth buying</Eyebrow>
      <Text style={styles.title}>{buy.name}</Text>
      <Text style={styles.reason}>{buy.reason}</Text>
      <PressableScale
        accessibilityRole="link"
        accessibilityLabel={`Search shops for ${buy.query}`}
        hitSlop={8}
        onPress={() => void Linking.openURL(shoppingUrl(buy.query)).catch(() => {})}
        style={styles.link}
      >
        <Text style={styles.linkText}>Search shops</Text>
        <Ionicons name="open-outline" size={16} color={colors.accent} />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.lg, alignItems: 'center' },
  photo: {
    width: 96,
    height: 120,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  photoMissing: { alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: spacing.xs },
  title: { ...type.body, fontWeight: '700', color: colors.ink },
  muted: { ...type.caption, color: colors.inkMuted },
  reason: { ...type.body, color: colors.inkMuted },

  buy: {
    padding: spacing.xl,
    gap: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
    minHeight: 44,
  },
  linkText: { ...type.label, fontWeight: '700', color: colors.accent },
});
