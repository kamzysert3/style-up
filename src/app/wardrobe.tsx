import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

import { ChipRow, PressableScale, PrimaryButton, SecondaryButton, TopBar } from '@/components/ui';
import {
  CATEGORIES,
  isNeglected,
  listItems,
  type Category,
  type WardrobeItem,
} from '@/lib/wardrobe';
import { colors, radius, spacing, type } from '@/theme';

type Filter = 'all' | 'neglected' | Category;

export default function WardrobeScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<WardrobeItem[] | null>(null);
  const [filter, setFilter] = useState<Filter>('all');

  useFocusEffect(
    useCallback(() => {
      void listItems(db).then(setItems);
    }, [db]),
  );

  const all = items ?? [];
  // Only offer filters that would show something.
  const options: { id: Filter; label: string }[] = [
    { id: 'all', label: 'All' },
    ...(all.some((item) => isNeglected(item))
      ? [{ id: 'neglected' as const, label: 'Not worn lately' }]
      : []),
    ...CATEGORIES.filter((c) => all.some((item) => item.category === c.id)),
  ];
  // The filter's last item may just have been deleted or re-categorized.
  const active = options.some((o) => o.id === filter) ? filter : 'all';
  const shown = all.filter(
    (item) =>
      active === 'all' || (active === 'neglected' ? isNeglected(item) : item.category === active),
  );

  if (items !== null && all.length === 0) {
    return (
      <View style={styles.fill}>
        <TopBar showBack />
        <View style={styles.empty}>
          <Ionicons name="shirt-outline" size={44} color={colors.inkMuted} />
          <Text style={styles.emptyTitle}>Your wardrobe is empty</Text>
          <Text style={styles.emptyBody}>
            Photograph the clothes and accessories you own. StyleUp then suggests swaps from
            them, and can put whole outfits together.
          </Text>
          <PrimaryButton
            label="Add your first item"
            onPress={() => router.push('/item')}
            style={{ alignSelf: 'stretch', marginTop: spacing.lg }}
          />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <TopBar showBack />
      <View style={styles.header}>
        <Text style={styles.title}>Wardrobe</Text>
        <Text style={styles.subtitle}>
          {all.length} {all.length === 1 ? 'item' : 'items'}
        </Text>
        <View style={{ marginTop: spacing.md }}>
          <ChipRow label="Filter" options={options} value={active} onChange={setFilter} />
        </View>
      </View>

      <FlatList
        data={shown}
        keyExtractor={(item) => String(item.id)}
        numColumns={2}
        columnWrapperStyle={{ gap: spacing.md }}
        contentContainerStyle={styles.grid}
        showsVerticalScrollIndicator={false}
        renderItem={({ item }) => (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel={`${item.name}, ${wearLabel(item)}`}
            onPress={() => router.push({ pathname: '/item', params: { id: String(item.id) } })}
            scaleTo={0.96}
            style={styles.tile}
          >
            <Image
              source={{ uri: item.photoUri }}
              style={styles.tileImage}
              contentFit="cover"
              transition={100}
            />
            <Text style={styles.tileName} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.subtitle}>{wearLabel(item)}</Text>
          </PressableScale>
        )}
      />

      <View style={[styles.actions, { paddingBottom: insets.bottom + spacing.lg }]}>
        <SecondaryButton label="Add item" onPress={() => router.push('/item')} style={styles.action} />
        <PrimaryButton label="Dress me" onPress={() => router.push('/dress')} style={styles.action} />
      </View>
    </View>
  );
}

function wearLabel(item: WardrobeItem): string {
  return item.wearCount === 0 ? 'No wears logged' : `Worn ${item.wearCount}×`;
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.xs,
  },
  title: { ...type.screenTitle, color: colors.ink },
  subtitle: { ...type.caption, color: colors.inkMuted },

  grid: { paddingHorizontal: spacing.xl, paddingBottom: spacing.xl, gap: spacing.lg },
  // Half the row even when it holds a single item.
  tile: { flex: 1, maxWidth: '48.5%' },
  tileImage: {
    aspectRatio: 4 / 5,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    marginBottom: spacing.sm,
  },
  tileName: { ...type.label, fontWeight: '600', color: colors.ink },

  actions: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  action: { flex: 1 },

  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  emptyTitle: { ...type.title, color: colors.ink, marginTop: spacing.lg },
  emptyBody: {
    ...type.body,
    color: colors.inkMuted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
});
