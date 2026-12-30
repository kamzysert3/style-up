import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

import { BuyCard, ItemAdvice } from '@/components/advice';
import {
  ChipRow,
  ErrorNote,
  Eyebrow,
  PrimaryButton,
  SecondaryButton,
  TopBar,
} from '@/components/ui';
import { describeError } from '@/lib/api';
import { haptic } from '@/lib/haptics';
import { DEFAULT_OCCASION, OCCASIONS, type Occasion } from '@/lib/occasion';
import {
  listItems,
  logWear,
  requestDress,
  type DressResult,
  type WardrobeItem,
} from '@/lib/wardrobe';
import { colors, spacing, type } from '@/theme';

/** A whole outfit from the wardrobe, for one occasion. */
export default function DressScreen() {
  const db = useSQLiteContext();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<WardrobeItem[]>([]);
  const [occasion, setOccasion] = useState<Occasion>(DEFAULT_OCCASION);
  const [result, setResult] = useState<DressResult | null>(null);
  // Outfits already offered for this occasion, so "another" really is another.
  const [offered, setOffered] = useState<number[][]>([]);
  const [loading, setLoading] = useState(false);
  const [logged, setLogged] = useState(false);
  const [error, setError] = useState<{ message: string; needsSettings: boolean } | null>(null);

  useFocusEffect(
    useCallback(() => {
      void listItems(db).then(setItems);
    }, [db]),
  );

  function pickOccasion(next: Occasion) {
    if (next === occasion) return;
    setOccasion(next);
    setResult(null);
    setOffered([]);
    setError(null);
  }

  async function suggest() {
    setLoading(true);
    setError(null);
    try {
      const next = await requestDress(occasion, items, offered);
      setResult(next);
      setOffered((all) => [...all, next.itemIds].slice(-5));
      setLogged(false);
      haptic.success();
    } catch (err) {
      setError(describeError(err, 'Could not put an outfit together.'));
      haptic.error();
    } finally {
      setLoading(false);
    }
  }

  async function wear(ids: number[]) {
    await logWear(db, ids);
    haptic.success();
    setLogged(true);
    setItems(await listItems(db));
  }

  const outfit = (result?.itemIds ?? []).flatMap((id) => items.find((item) => item.id === id) ?? []);

  return (
    <View style={styles.fill}>
      <TopBar showBack />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
      >
        <Text style={styles.title}>Dress me</Text>
        <View style={{ gap: spacing.sm }}>
          <Eyebrow>Dressing for</Eyebrow>
          <ChipRow
            label="Dressing for"
            options={OCCASIONS}
            value={occasion}
            onChange={pickOccasion}
            disabled={loading}
          />
        </View>

        {result ? (
          <>
            <Text style={styles.reason}>{result.reason}</Text>
            {outfit.map((item) => (
              <ItemAdvice key={item.id} item={item} title={item.name}>
                <Text style={styles.muted}>
                  {[item.color, item.pattern].filter(Boolean).join(' · ')}
                </Text>
              </ItemAdvice>
            ))}
            {result.buy ? <BuyCard buy={result.buy} /> : null}
          </>
        ) : (
          <Text style={styles.help}>
            One outfit from the {items.length} {items.length === 1 ? 'item' : 'items'} in your
            wardrobe, favoring what you haven’t worn lately.
          </Text>
        )}

        {error ? <ErrorNote {...error} /> : null}

        {result ? (
          <View style={{ gap: spacing.md }}>
            {logged ? (
              <Text style={styles.logged}>Logged as worn today.</Text>
            ) : (
              <PrimaryButton
                label="Wearing this today"
                onPress={() => void wear(outfit.map((item) => item.id))}
                disabled={loading || outfit.length === 0}
              />
            )}
            {loading ? (
              <PrimaryButton label="Show me another" onPress={() => {}} loading />
            ) : (
              <SecondaryButton label="Show me another" onPress={() => void suggest()} />
            )}
          </View>
        ) : (
          <PrimaryButton
            label="Pick my outfit"
            onPress={() => void suggest()}
            loading={loading}
            disabled={items.length === 0}
          />
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.xl, paddingTop: spacing.sm, gap: spacing.xl },
  title: { ...type.screenTitle, color: colors.ink },
  reason: { ...type.bodyLg, color: colors.ink },
  help: { ...type.body, color: colors.inkMuted },
  muted: { ...type.label, color: colors.inkMuted },
  logged: { ...type.body, fontWeight: '600', color: colors.good },
});
