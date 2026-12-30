import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

import {
  Eyebrow,
  IconButton,
  PressableScale,
  PrimaryButton,
  SecondaryButton,
} from '@/components/ui';
import { haptic } from '@/lib/haptics';
import { insertOutfit } from '@/lib/db';
import { deletePhoto, preparePhoto, type PreparedPhoto } from '@/lib/image';
import { DEFAULT_OCCASION, OCCASIONS, type Occasion } from '@/lib/occasion';
import { requestScore, ScoringError } from '@/lib/scoring';
import { colors, radius, spacing, type } from '@/theme';

type Phase = 'camera' | 'preparing' | 'preview' | 'scoring' | 'error';

export default function CaptureScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const db = useSQLiteContext();
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView>(null);
  const [cameraReady, setCameraReady] = useState(false);

  const [phase, setPhase] = useState<Phase>('camera');
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [photo, setPhoto] = useState<PreparedPhoto | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [errorNeedsSettings, setErrorNeedsSettings] = useState(false);
  // Kept across retakes: several shots in a row are usually for the same occasion.
  const [occasion, setOccasion] = useState<Occasion>(DEFAULT_OCCASION);

  async function toPreview(uri: string) {
    setPhase('preparing');
    try {
      setPhoto(await preparePhoto(uri));
      setPhase('preview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not prepare the photo.');
      setErrorNeedsSettings(false);
      setPhase('error');
    }
  }

  async function capture() {
    haptic.shutter(); // on the press itself, in step with the button sinking
    try {
      const picture = await cameraRef.current?.takePictureAsync({ quality: 0.9 });
      if (picture?.uri) await toPreview(picture.uri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not take the photo.');
      setErrorNeedsSettings(false);
      setPhase('error');
    }
  }

  async function pickFromGallery() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
      });
      const asset = result.assets?.[0];
      if (!result.canceled && asset) await toPreview(asset.uri);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not open the gallery.');
      setErrorNeedsSettings(false);
      setPhase('error');
    }
  }

  async function score() {
    if (!photo) return;
    setPhase('scoring');
    try {
      const result = await requestScore(photo.base64, occasion);
      const id = await insertOutfit(db, photo.displayUri, result, occasion);
      setPhoto(null);
      setPhase('camera');
      // push, not replace: the camera stays underneath so back returns to it.
      router.push({ pathname: '/score', params: { id: String(id), fresh: '1' } });
    } catch (err) {
      if (err instanceof ScoringError) {
        setErrorMsg(err.message);
        setErrorNeedsSettings(err.kind === 'network');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Scoring failed.');
        setErrorNeedsSettings(false);
      }
      haptic.error();
      setPhase('error');
    }
  }

  function retake() {
    if (photo) deletePhoto(photo.displayUri); // never scored, so nothing else points at it
    setPhoto(null);
    setPhase('camera');
  }

  // The preview is a state of this screen, not a route, so Android's back button
  // would otherwise skip it and close the app. Only while this screen is focused.
  useFocusEffect(
    useCallback(() => {
      if (phase === 'camera') return; // nothing to step back to: let back exit
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (phase === 'preview' || phase === 'error') {
          if (photo) deletePhoto(photo.displayUri);
          setPhoto(null);
          setPhase('camera');
        }
        return true; // preparing / scoring: stay put until it finishes
      });
      return () => subscription.remove();
    }, [phase, photo]),
  );

  /* ---------- permission gate ---------- */
  if (!permission) {
    return <View style={styles.fill} />;
  }

  if (!permission.granted && phase !== 'error') {
    return (
      <View style={[styles.fill, styles.centered, { padding: spacing.xxl }]}>
        <Ionicons name="camera-outline" size={44} color={colors.inkMuted} />
        <Text style={styles.permissionTitle}>Camera access</Text>
        <Text style={styles.permissionBody}>
          StyleUp uses the camera to photograph your outfit. You can also score a photo you
          already have.
        </Text>
        <PrimaryButton
          label="Allow camera"
          onPress={() => void requestPermission()}
          style={{ alignSelf: 'stretch', marginTop: spacing.lg }}
        />
        <SecondaryButton
          label="Pick from gallery"
          onPress={() => void pickFromGallery()}
          style={{ alignSelf: 'stretch', marginTop: spacing.md }}
        />
      </View>
    );
  }

  /* ---------- preview / scoring / error ---------- */
  if (phase === 'preview' || phase === 'scoring' || (phase === 'error' && photo)) {
    const scoring = phase === 'scoring';
    return (
      <View style={styles.fill}>
        <View style={styles.previewImageWrap}>
          <Image source={{ uri: photo?.displayUri }} style={styles.previewImage} contentFit="contain" />
          {scoring ? (
            <View style={styles.previewScrim}>
              <ActivityIndicator size="large" color={colors.accent} />
              <Text style={styles.previewScrimText}>Reading your outfit…</Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.previewActions, { paddingBottom: insets.bottom + spacing.xl }]}>
          {phase === 'error' ? (
            <>
              <Text style={styles.errorText} accessibilityRole="alert">
                {errorMsg}
              </Text>
              <PrimaryButton
                label="Try again"
                onPress={() => setPhase('preview')}
                style={{ alignSelf: 'stretch' }}
              />
              <View style={styles.previewRow}>
                <SecondaryButton label="Retake" onPress={retake} style={{ flex: 1 }} />
                {errorNeedsSettings ? (
                  <SecondaryButton
                    label="Settings"
                    onPress={() => router.push('/settings')}
                    style={{ flex: 1 }}
                  />
                ) : null}
              </View>
            </>
          ) : (
            <>
              <View style={styles.occasionBlock}>
                <Eyebrow>Dressing for</Eyebrow>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  accessibilityRole="radiogroup"
                  style={styles.occasionScroll}
                  contentContainerStyle={styles.occasionRow}
                >
                  {OCCASIONS.map(({ id, label }) => {
                    const selected = id === occasion;
                    return (
                      <PressableScale
                        key={id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected, disabled: scoring }}
                        disabled={scoring}
                        scaleTo={0.94}
                        onPress={() => {
                          if (!selected) haptic.tick();
                          setOccasion(id);
                        }}
                        style={[styles.chip, selected && styles.chipSelected]}
                      >
                        <Text
                          style={[
                            styles.chipLabel,
                            selected && styles.chipLabelSelected,
                            scoring && { opacity: 0.5 },
                          ]}
                        >
                          {label}
                        </Text>
                      </PressableScale>
                    );
                  })}
                </ScrollView>
              </View>
              <PrimaryButton
                label="Score this outfit"
                onPress={() => void score()}
                loading={scoring}
                style={{ alignSelf: 'stretch' }}
              />
              <SecondaryButton
                label="Retake"
                onPress={retake}
                style={{ alignSelf: 'stretch', marginTop: spacing.md }}
              />
            </>
          )}
        </View>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={[styles.fill, styles.centered, { padding: spacing.xxl }]}>
        <Text style={styles.errorText} accessibilityRole="alert">
          {errorMsg}
        </Text>
        <PrimaryButton
          label="Back to camera"
          onPress={() => setPhase('camera')}
          style={{ alignSelf: 'stretch', marginTop: spacing.lg }}
        />
      </View>
    );
  }

  /* ---------- camera ---------- */
  return (
    <View style={styles.fill}>
      <CameraView
        ref={cameraRef}
        style={StyleSheet.absoluteFill}
        facing={facing}
        onCameraReady={() => setCameraReady(true)}
      />

      {/* top overlay: wordmark + destinations */}
      <View style={[styles.cameraTop, { paddingTop: insets.top + spacing.sm }]}>
        <Text style={styles.wordmark}>StyleUp</Text>
        <View style={styles.cameraTopActions}>
          <IconButton icon="time-outline" label="History" onPress={() => router.push('/history')} />
          <IconButton
            icon="settings-outline"
            label="Settings"
            onPress={() => router.push('/settings')}
          />
        </View>
      </View>

      {phase === 'preparing' ? (
        <View style={styles.preparingPill}>
          <ActivityIndicator color={colors.ink} />
          <Text style={styles.preparingText}>Preparing photo…</Text>
        </View>
      ) : (
        <View style={styles.hintPill}>
          <Text style={styles.hintText}>Frame the whole outfit — head to toe</Text>
        </View>
      )}

      {/* bottom controls */}
      <View style={[styles.cameraControls, { paddingBottom: insets.bottom + spacing.xl }]}>
        <IconButton
          icon="images-outline"
          label="Pick from gallery"
          size={52}
          onPress={() => void pickFromGallery()}
          disabled={phase === 'preparing'}
        />

        {/* The ring stays put and the core sinks, like a physical shutter button. */}
        <View
          style={[
            styles.shutterRing,
            (!cameraReady || phase === 'preparing') && { opacity: 0.4 },
          ]}
        >
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Take photo"
            hitSlop={12}
            scaleTo={0.86}
            onPress={() => void capture()}
            disabled={phase === 'preparing' || !cameraReady}
            style={styles.shutterCore}
          />
        </View>

        <IconButton
          icon="camera-reverse-outline"
          label="Flip camera"
          size={52}
          onPress={() => {
            haptic.tick();
            setFacing((f) => (f === 'back' ? 'front' : 'back'));
          }}
          disabled={phase === 'preparing'}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  centered: { alignItems: 'center', justifyContent: 'center' },

  permissionTitle: {
    ...type.title,
    color: colors.ink,
    marginTop: spacing.lg,
  },
  permissionBody: {
    ...type.body,
    color: colors.inkMuted,
    textAlign: 'center',
    marginTop: spacing.sm,
    marginBottom: spacing.sm,
  },

  cameraTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xl,
    paddingBottom: spacing.sm,
  },
  wordmark: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    letterSpacing: -0.8,
    color: colors.ink,
  },
  cameraTopActions: { flexDirection: 'row', gap: spacing.md },

  hintPill: {
    position: 'absolute',
    top: '18%',
    alignSelf: 'center',
    backgroundColor: colors.scrim,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    maxWidth: '85%',
  },
  hintText: {
    ...type.label,
    color: colors.ink,
    textAlign: 'center',
  },
  preparingPill: {
    position: 'absolute',
    top: '18%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.scrim,
    borderRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  preparingText: { ...type.label, color: colors.ink },

  cameraControls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xxxl,
    paddingTop: spacing.lg,
  },
  shutterRing: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterCore: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.ink,
  },

  previewImageWrap: {
    flex: 1,
    backgroundColor: '#000',
    position: 'relative',
  },
  previewImage: { flex: 1 },
  previewScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.lg,
  },
  previewScrimText: { ...type.body, color: colors.ink },

  previewActions: {
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.bg,
  },
  previewRow: { flexDirection: 'row', gap: spacing.md },

  occasionBlock: { gap: spacing.sm },
  // Bleed to the screen edges so chips scroll under the gutter instead of clipping at it.
  occasionScroll: { marginHorizontal: -spacing.xl },
  occasionRow: {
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

  errorText: {
    ...type.body,
    color: colors.bad,
    textAlign: 'center',
  },
});
