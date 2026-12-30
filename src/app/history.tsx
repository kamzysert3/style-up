import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

import { PressableScale, PrimaryButton, TopBar } from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { AGREEMENT_TOLERANCE, agreementStats, isAgreement } from '@/lib/calibration';
import { deleteOutfit, listOutfits, type OutfitRecord } from '@/lib/db';
import { colors, radius, spacing, type, scoreColor } from '@/theme';

export default function HistoryScreen() {
  const db = useSQLiteContext();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [records, setRecords] = useState<OutfitRecord[] | null>(null);

  const load = useCallback(async () => {
    setRecords(await listOutfits(db));
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const confirmDelete = useCallback(
    (record: OutfitRecord) => {
      Alert.alert('Delete this score?', 'The photo and its score will be removed.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            await deleteOutfit(db, record.id);
            await load();
          },
        },
      ]);
    },
    [db, load],
  );

  const count = records?.length ?? 0;
  const average = count > 0 ? Math.round(records!.reduce((a, r) => a + r.score, 0) / count) : null;
  const { rated, agreed } = agreementStats(records ?? []);

  return (
    <View style={styles.fill}>
      <TopBar showBack />
      <View style={styles.header}>
        <Text style={styles.title}>History</Text>
        {count > 0 ? (
          <Text style={styles.subtitle}>
            {count} {count === 1 ? 'outfit' : 'outfits'} · average {average}
          </Text>
        ) : null}
        {count > 0 ? (
          <Text style={styles.subtitle}>
            {rated > 0
              ? `Model within ±${AGREEMENT_TOLERANCE} of your score on ${agreed} of ${rated} rated`
              : 'Open an outfit and add your own score to measure agreement'}
          </Text>
        ) : null}
      </View>

      {records !== null && count === 0 ? (
        <View style={styles.empty}>
          <Ionicons name="image-outline" size={44} color={colors.inkMuted} />
          <Text style={styles.emptyTitle}>Nothing scored yet</Text>
          <Text style={styles.emptyBody}>
            Photos you score collect here. This is your calibration set — the more you score,
            the better StyleUp matches your taste.
          </Text>
          <PrimaryButton
            label="Score an outfit"
            onPress={() => router.dismissTo('/')}
            style={{ alignSelf: 'stretch', marginTop: spacing.lg }}
          />
        </View>
      ) : null}

      {count > 0 ? (
        <FlatList
          data={records ?? []}
          keyExtractor={(item) => String(item.id)}
          numColumns={2}
          columnWrapperStyle={styles.row}
          contentContainerStyle={{
            paddingHorizontal: spacing.xl,
            paddingBottom: insets.bottom + spacing.xxxl,
            gap: spacing.md,
          }}
          showsVerticalScrollIndicator={false}
          renderItem={({ item }) => (
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={
                `Outfit scored ${item.score} out of 100` +
                (item.userScore !== null ? `, your score ${item.userScore}` : '')
              }
              onPress={() => router.push({ pathname: '/score', params: { id: String(item.id) } })}
              onLongPress={() => {
                haptic.warning();
                confirmDelete(item);
              }}
              scaleTo={0.96}
              style={styles.tile}
            >
              <Image
                source={{ uri: item.photoUri }}
                style={styles.tileImage}
                contentFit="cover"
                transition={100}
              />
              <View style={styles.badge}>
                <Text style={[styles.badgeText, { color: scoreColor(item.score) }]}>
                  {item.score}
                </Text>
                {item.userScore !== null ? (
                  <Text
                    style={[
                      styles.badgeYou,
                      !isAgreement(item.score, item.userScore) && { color: colors.accent },
                    ]}
                  >
                    you {item.userScore}
                  </Text>
                ) : null}
              </View>
            </PressableScale>
          )}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },

  header: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
    gap: spacing.xs,
  },
  title: {
    ...type.screenTitle,
    color: colors.ink,
  },
  subtitle: {
    ...type.caption,
    color: colors.inkMuted,
  },

  row: { gap: spacing.md },
  tile: {
    flex: 1,
    aspectRatio: 3 / 4,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.surface,
  },
  tileImage: { flex: 1 },
  badge: {
    position: 'absolute',
    left: spacing.sm,
    bottom: spacing.sm,
    backgroundColor: colors.scrim,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
    minWidth: 40,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
    gap: 6,
  },
  badgeYou: {
    ...type.caption,
    fontWeight: '600',
    color: colors.inkMuted,
  },
  badgeText: {
    ...type.label,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },

  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    paddingBottom: spacing.xxxl,
  },
  emptyTitle: {
    ...type.title,
    color: colors.ink,
    marginTop: spacing.lg,
  },
  emptyBody: {
    ...type.body,
    color: colors.inkMuted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
});
