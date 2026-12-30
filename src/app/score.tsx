import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  Animated,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

import {
  ErrorNote,
  Eyebrow,
  IconButton,
  PressableScale,
  PrimaryButton,
  SecondaryButton,
  TopBar,
} from '@/components/ui';
import { BuyCard, ItemAdvice } from '@/components/advice';
import { describeError } from '@/lib/api';
import { AGREEMENT_TOLERANCE, isAgreement } from '@/lib/calibration';
import {
  deleteOutfit,
  getOutfit,
  saveRecommendation,
  setUserScore,
  type OutfitRecord,
} from '@/lib/db';
import { haptic } from '@/lib/haptics';
import { readPhotoBase64 } from '@/lib/image';
import { easeOut, useReducedMotion } from '@/lib/motion';
import { occasionLabel } from '@/lib/occasion';
import {
  listItems,
  requestRecommendation,
  type Recommendation,
  type WardrobeItem,
} from '@/lib/wardrobe';
import { colors, radius, spacing, type, scoreBandLabel, scoreColor } from '@/theme';

const STEPS = [-5, -1, 1, 5] as const;

/**
 * One section of a fresh result easing into place, in reading order, so the
 * score lands first and the detail follows. Off (static) when the result is
 * being revisited from history; a plain fade under Reduce Motion.
 */
function Reveal({
  order,
  active,
  reduced,
  style,
  children,
}: {
  order: number;
  active: boolean;
  reduced: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const [t] = useState(() => new Animated.Value(active ? 0 : 1));

  useEffect(() => {
    if (!active) return;
    Animated.timing(t, {
      toValue: 1,
      duration: reduced ? 200 : 520,
      delay: reduced ? 0 : 140 + order * 70,
      easing: easeOut,
      useNativeDriver: true,
    }).start();
  }, [active, reduced, order, t]);

  return (
    <Animated.View
      style={[
        style,
        {
          opacity: t,
          transform: reduced
            ? []
            : [{ translateY: t.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Calibration input: the user's own 0-100 score for this outfit. Starts on the
 * model's number so agreeing is one tap and disagreeing is a few.
 */
function UserScoreSection({
  modelScore,
  saved,
  onSave,
}: {
  modelScore: number;
  saved: number | null;
  onSave: (value: number | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState(saved ?? modelScore);
  const dirty = draft !== saved;

  const step = (amount: number) => {
    const next = clampScore(draft + amount);
    if (next === draft) return; // at 0 or 100: no tick for a press that did nothing
    haptic.tick();
    setDraft(next);
  };

  let verdict = 'Not rated yet. Your number is what the scale gets calibrated against.';
  if (saved !== null) {
    const gap = Math.abs(modelScore - saved);
    verdict = isAgreement(modelScore, saved)
      ? `You gave it ${saved}. The model is within ±${AGREEMENT_TOLERANCE}, so this one agrees.`
      : `You gave it ${saved}. The model is off by ${gap}, so this one disagrees.`;
  }

  return (
    <>
      <Eyebrow>Your score</Eyebrow>
      <View style={styles.stepperRow}>
        {STEPS.slice(0, 2).map((amount) => (
          <StepButton key={amount} step={amount} onPress={() => step(amount)} />
        ))}
        <Text
          style={[styles.draftValue, dirty && { color: colors.inkMuted }]}
          accessibilityLabel={`Your score: ${draft}${dirty ? ', not saved' : ''}`}
        >
          {draft}
        </Text>
        {STEPS.slice(2).map((amount) => (
          <StepButton key={amount} step={amount} onPress={() => step(amount)} />
        ))}
      </View>
      <Text style={styles.caption}>{verdict}</Text>
      {dirty ? (
        <SecondaryButton
          label={saved === null ? 'Save my score' : 'Update my score'}
          onPress={() => {
            haptic.success();
            void onSave(draft);
          }}
        />
      ) : (
        <PressableScale
          accessibilityRole="button"
          hitSlop={12}
          onPress={() => void onSave(null)}
          style={styles.clearButton}
        >
          <Text style={styles.clearLabel}>Clear my score</Text>
        </PressableScale>
      )}
    </>
  );
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function StepButton({ step, onPress }: { step: number; onPress: () => void }) {
  const amount = Math.abs(step);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={step < 0 ? `Lower by ${amount}` : `Raise by ${amount}`}
      scaleTo={0.92}
      onPress={onPress}
      style={styles.stepButton}
    >
      <Text style={styles.stepLabel}>{step < 0 ? `−${amount}` : `+${amount}`}</Text>
    </PressableScale>
  );
}

/**
 * Swaps from the user's own wardrobe. Only asked for on tap: it costs a second
 * model call, and the answer is saved with the score so it is paid for once.
 */
function WardrobeSection({
  record,
  onSave,
}: {
  record: OutfitRecord;
  onSave: (recommendation: Recommendation) => Promise<void>;
}) {
  const db = useSQLiteContext();
  const router = useRouter();
  const [items, setItems] = useState<WardrobeItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{ message: string; needsSettings: boolean } | null>(null);
  const advice = record.recommendation;

  // On focus, not mount: items can be added or deleted from here and back.
  useFocusEffect(
    useCallback(() => {
      void listItems(db).then(setItems);
    }, [db]),
  );

  async function ask() {
    if (!items) return;
    setLoading(true);
    setError(null);
    try {
      const image = await readPhotoBase64(record.photoUri);
      await onSave(await requestRecommendation(image, record.occasion, items, record.improvements));
      haptic.success();
    } catch (err) {
      setError(describeError(err, 'Could not get a recommendation.'));
      haptic.error();
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Eyebrow>From your wardrobe</Eyebrow>
      {advice ? (
        <>
          {advice.swaps.length === 0 ? (
            <Text style={styles.listText}>
              Nothing in your wardrobe clearly beats what you’re wearing.
            </Text>
          ) : null}
          {advice.swaps.map((swap) => (
            <ItemAdvice
              key={swap.itemId}
              item={items?.find((item) => item.id === swap.itemId) ?? null}
              title={swap.itemName}
            >
              <Text style={styles.swapFor}>
                {swap.replaces ? `Instead of ${swap.replaces}` : 'Add it'}
              </Text>
              <Text style={styles.swapReason}>{swap.reason}</Text>
            </ItemAdvice>
          ))}
          {advice.buy ? <BuyCard buy={advice.buy} /> : null}
        </>
      ) : (
        <Text style={styles.swapReason}>
          {items?.length === 0
            ? 'Your wardrobe is empty, so this can only suggest something to buy. Add what you own to get swaps.'
            : 'See which of your own clothes would lift this outfit.'}
        </Text>
      )}
      {error ? <ErrorNote {...error} /> : null}
      {advice && !loading ? (
        <SecondaryButton label="Check again" onPress={() => void ask()} />
      ) : (
        <PrimaryButton
          label="Make it better"
          onPress={() => void ask()}
          loading={loading}
          disabled={!items}
        />
      )}
      {items?.length === 0 ? (
        <SecondaryButton label="Add an item" onPress={() => router.push('/item')} />
      ) : null}
    </>
  );
}

const SUBSCORE_LABELS: { key: keyof OutfitRecord['subscores']; label: string }[] = [
  { key: 'fit_silhouette', label: 'Fit & silhouette' },
  { key: 'color_harmony', label: 'Color harmony' },
  { key: 'occasion_appropriateness', label: 'Occasion fit' },
  { key: 'style_coherence', label: 'Style coherence' },
  { key: 'styling_details', label: 'Styling details' },
];

export default function ScoreScreen() {
  // `fresh` marks a score that was just produced: it gets the full reveal.
  // Opening the same result from history shows it settled, without the show.
  const { id, fresh: freshParam } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const fresh = freshParam === '1';
  const db = useSQLiteContext();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reduced = useReducedMotion();

  const [record, setRecord] = useState<OutfitRecord | null>(null);
  const [missing, setMissing] = useState(false);
  const [progress] = useState(() => new Animated.Value(0));
  const [scrollY] = useState(() => new Animated.Value(0));
  // The number on screen while it counts up; null = show the final score.
  const [counting, setCounting] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    let listener: string | null = null;
    (async () => {
      const parsedId = Number(id);
      const found = Number.isFinite(parsedId) ? await getOutfit(db, parsedId) : null;
      if (cancelled) return;
      if (!found) {
        setMissing(true);
        return;
      }
      setRecord(found);
      const reduceMotion = await AccessibilityInfo.isReduceMotionEnabled();
      if (cancelled) return;
      if (reduceMotion) {
        progress.setValue(1);
        if (fresh) haptic.success();
        return;
      }
      if (fresh) {
        setCounting(0);
        listener = progress.addListener(({ value }) =>
          setCounting(Math.round(found.score * value)),
        );
      }
      Animated.timing(progress, {
        toValue: 1,
        duration: fresh ? 900 : 550,
        delay: fresh ? 200 : 0,
        easing: easeOut,
        useNativeDriver: false, // drives bar widths and the counting number
      }).start(({ finished }) => {
        if (!finished || cancelled) return;
        setCounting(null);
        // The haptic lands on the frame the number does.
        if (fresh) haptic.success();
      });
    })();
    return () => {
      cancelled = true;
      if (listener) progress.removeListener(listener);
    };
  }, [id, db, progress, fresh]);

  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [router]);

  const confirmDelete = useCallback(() => {
    if (!record) return;
    haptic.warning();
    Alert.alert('Delete this score?', 'The photo and its score will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteOutfit(db, record.id);
          if (router.canGoBack()) router.back();
          else router.replace('/history');
        },
      },
    ]);
  }, [record, db, router]);

  const saveUserScore = useCallback(
    async (value: number | null) => {
      if (!record) return;
      await setUserScore(db, record.id, value);
      setRecord((current) => current && { ...current, userScore: value });
    },
    [record, db],
  );

  const keepRecommendation = useCallback(
    async (recommendation: Recommendation) => {
      if (!record) return;
      await saveRecommendation(db, record.id, recommendation);
      // Merge into the latest record: the user may have rated it meanwhile.
      setRecord((current) => current && { ...current, recommendation });
    },
    [record, db],
  );

  if (missing) {
    return (
      <View style={styles.fill}>
        <TopBar showBack />
        <View style={styles.centered}>
          <Text style={styles.summary}>This score no longer exists.</Text>
          <PrimaryButton
            label="Back to camera"
            onPress={() => router.dismissTo('/')}
            style={{ marginTop: spacing.lg, alignSelf: 'stretch' }}
          />
        </View>
      </View>
    );
  }

  if (!record) {
    return (
      <View style={styles.fill}>
        <TopBar showBack />
        <View style={styles.centered}>
          <ActivityIndicator color={colors.accent} />
        </View>
      </View>
    );
  }

  const dateLabel = new Date(record.createdAt).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });

  // The photo is the opening spread: most of the first screen, edge to edge,
  // with just enough room left to see the score begin.
  const heroHeight = Math.round(Math.min(window.height * 0.62, window.width * 1.4));
  const [leadImprovement, ...otherImprovements] = record.improvements;

  return (
    <View style={styles.fill}>
      <Animated.ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxxl }}
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], {
          useNativeDriver: true,
        })}
      >
        {/* Pulling down past the top stretches the photo instead of exposing a gap. */}
        <Animated.View
          style={{
            height: heroHeight,
            transform: [
              {
                translateY: scrollY.interpolate({
                  inputRange: [-heroHeight, 0],
                  outputRange: [-heroHeight / 2, 0],
                  extrapolateRight: 'clamp',
                }),
              },
              {
                scale: scrollY.interpolate({
                  inputRange: [-heroHeight, 0],
                  outputRange: [2, 1],
                  extrapolateRight: 'clamp',
                }),
              },
            ],
          }}
        >
          <Image
            source={{ uri: record.photoUri }}
            style={styles.photo}
            contentFit="cover"
            transition={200}
          />
        </Animated.View>

        {/* ---- the score: the hero ---- */}
        <Reveal order={0} active={fresh} reduced={reduced} style={styles.scoreBlock}>
          <Eyebrow>
            {occasionLabel(record.occasion)} · {dateLabel}
          </Eyebrow>
          <View style={styles.scoreRow}>
            <Text
              style={[styles.scoreNumber, { color: scoreColor(record.score) }]}
              accessibilityLabel={`Score: ${record.score} out of 100`}
            >
              {counting ?? record.score}
            </Text>
            <View style={styles.scoreMeta}>
              <Text style={styles.scoreBand}>{scoreBandLabel(record.score)}</Text>
              <Text style={styles.caption}>out of 100</Text>
            </View>
          </View>
          {record.summary ? <Text style={styles.summary}>{record.summary}</Text> : null}
          {record.model ? (
            <Text style={styles.provenance}>
              Scored by {record.model}
              {record.fallback
                ? ', a fallback model. Its scale can differ from your usual one.'
                : ''}
            </Text>
          ) : null}
        </Reveal>

        {/* ---- the one next step ---- */}
        {leadImprovement ? (
          <Reveal order={1} active={fresh} reduced={reduced} style={styles.leadCard}>
            <Eyebrow style={{ color: colors.accent }}>Start here</Eyebrow>
            <Text style={styles.leadText}>{leadImprovement}</Text>
          </Reveal>
        ) : null}

        {/* ---- what they own that would help ---- */}
        <Reveal order={2} active={fresh} reduced={reduced} style={styles.section}>
          <WardrobeSection record={record} onSave={keepRecommendation} />
        </Reveal>

        {/* ---- subscores ---- */}
        <Reveal order={3} active={fresh} reduced={reduced} style={styles.section}>
          <Eyebrow>Breakdown</Eyebrow>
          {SUBSCORE_LABELS.map(({ key, label }) => {
            const value = record.subscores[key];
            return (
              <View key={key} style={styles.barRow}>
                <View style={styles.barLabelRow}>
                  <Text style={styles.barLabel}>{label}</Text>
                  <Text style={styles.barValue}>{value}</Text>
                </View>
                <View style={styles.barTrack}>
                  <Animated.View
                    style={[
                      styles.barFill,
                      {
                        backgroundColor: scoreColor(value),
                        width: progress.interpolate({
                          inputRange: [0, 1],
                          outputRange: ['0%', `${value}%`],
                        }),
                      },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </Reveal>

        {/* ---- strengths ---- */}
        {record.strengths.length > 0 ? (
          <Reveal order={4} active={fresh} reduced={reduced} style={styles.section}>
            <Eyebrow>What works</Eyebrow>
            {record.strengths.map((item, i) => (
              <View key={i} style={styles.listItem}>
                <Ionicons
                  name="checkmark"
                  size={18}
                  color={colors.good}
                  style={styles.listIcon}
                />
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </Reveal>
        ) : null}

        {/* ---- the remaining improvements ---- */}
        {otherImprovements.length > 0 ? (
          <Reveal order={5} active={fresh} reduced={reduced} style={styles.section}>
            <Eyebrow>Then</Eyebrow>
            {otherImprovements.map((item, i) => (
              <View key={i} style={styles.listItem}>
                <Text style={styles.improveNumber}>{String(i + 2).padStart(2, '0')}</Text>
                <Text style={styles.listText}>{item}</Text>
              </View>
            ))}
          </Reveal>
        ) : null}

        {/* ---- calibration: the user's own score ---- */}
        <Reveal order={6} active={fresh} reduced={reduced} style={styles.section}>
          <UserScoreSection
            key={record.id}
            modelScore={record.score}
            saved={record.userScore}
            onSave={saveUserScore}
          />
        </Reveal>

        {/* ---- actions ---- */}
        <Reveal order={7} active={fresh} reduced={reduced} style={styles.actions}>
          {/* dismissTo pops back to a screen already in the stack instead of piling on copies */}
          <PrimaryButton label="Shoot next outfit" onPress={() => router.dismissTo('/')} />
          <SecondaryButton
            label="View history"
            onPress={() => router.dismissTo('/history')}
            style={{ marginTop: spacing.md }}
          />
        </Reveal>
      </Animated.ScrollView>

      {/* Chrome floats over the photo instead of taking a strip away from it. */}
      <View
        pointerEvents="box-none"
        style={[styles.floatingBar, { top: insets.top + spacing.sm }]}
      >
        <IconButton icon="chevron-back" label="Go back" onPress={goBack} />
        <IconButton icon="trash-outline" label="Delete this score" onPress={confirmDelete} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xxl,
  },

  photo: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  floatingBar: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },

  scoreBlock: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxl,
    gap: spacing.sm,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.lg,
    // Pull the oversized numeral back to the text margin; its side bearing
    // otherwise makes it look indented against the lines around it.
    marginLeft: -4,
  },
  scoreNumber: {
    ...type.score,
  },
  scoreMeta: {
    paddingBottom: 20,
    gap: 2,
  },
  scoreBand: {
    ...type.title,
    color: colors.ink,
  },
  caption: {
    ...type.caption,
    color: colors.inkMuted,
  },
  summary: {
    ...type.bodyLg,
    color: colors.ink,
  },
  provenance: {
    ...type.caption,
    color: colors.inkMuted,
    marginTop: spacing.xs,
  },

  leadCard: {
    marginHorizontal: spacing.xl,
    marginTop: spacing.xxl,
    padding: spacing.xl,
    gap: spacing.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  leadText: {
    ...type.bodyLg,
    color: colors.ink,
  },

  // Sections are separated by a hairline and air, not boxes.
  section: {
    marginHorizontal: spacing.xl,
    marginTop: spacing.xxxl,
    paddingTop: spacing.xl,
    gap: spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },

  barRow: { gap: spacing.sm },
  barLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
  },
  barLabel: {
    ...type.label,
    color: colors.inkMuted,
  },
  barValue: {
    ...type.label,
    fontWeight: '700',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surfaceAlt,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 2,
  },

  listItem: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  listIcon: { marginTop: 3 },
  improveNumber: {
    ...type.label,
    fontWeight: '700',
    color: colors.accent,
    width: 18,
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  listText: {
    ...type.body,
    color: colors.ink,
    flex: 1,
  },

  swapFor: {
    ...type.label,
    fontWeight: '600',
    color: colors.accent,
  },
  swapReason: {
    ...type.body,
    color: colors.inkMuted,
  },

  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  stepButton: {
    width: 56,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepLabel: {
    ...type.body,
    fontWeight: '600',
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  draftValue: {
    flex: 1,
    textAlign: 'center',
    fontSize: 44,
    lineHeight: 50,
    fontWeight: '800',
    letterSpacing: -1.5,
    color: colors.ink,
    fontVariant: ['tabular-nums'],
  },
  clearButton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  clearLabel: {
    ...type.label,
    color: colors.inkMuted,
    textDecorationLine: 'underline',
  },

  actions: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xxxl + spacing.sm,
  },
});
