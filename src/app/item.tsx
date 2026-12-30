import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSQLiteContext } from 'expo-sqlite';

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
import { deletePhoto, preparePhoto, readPhotoBase64 } from '@/lib/image';
import {
  CATEGORIES,
  deleteItem,
  FORMALITIES,
  getItem,
  insertItem,
  logWear,
  requestTags,
  unlogWear,
  updateItem,
  wornToday,
  type ItemTags,
  type WardrobeItem,
} from '@/lib/wardrobe';
import { colors, radius, spacing, type } from '@/theme';

const BLANK: ItemTags = {
  name: '',
  category: 'top',
  color: '',
  pattern: '',
  formality: 'casual',
  tradition: '',
};

const TEXT_FIELDS: { key: 'name' | 'color' | 'pattern' | 'tradition'; label: string; hint: string }[] =
  [
    { key: 'name', label: 'Name', hint: 'White oxford shirt' },
    { key: 'color', label: 'Color', hint: 'White' },
    { key: 'pattern', label: 'Pattern', hint: 'Plain' },
    { key: 'tradition', label: 'Tradition (optional)', hint: 'Yoruba, Igbo, South Asian…' },
  ];

/** Add an item (no id) or view and edit one (id). */
export default function ItemScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const db = useSQLiteContext();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [item, setItem] = useState<WardrobeItem | null>(null);
  const [missing, setMissing] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [tags, setTags] = useState<ItemTags>(BLANK);
  const [busy, setBusy] = useState<'preparing' | 'tagging' | 'saving' | null>(null);
  const [error, setError] = useState<{ message: string; needsSettings: boolean } | null>(null);
  // Suggestions that arrive late must not overwrite what the user already typed.
  const edited = useRef(false);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    void getItem(db, Number(id)).then((found) => {
      if (cancelled) return;
      if (!found) {
        setMissing(true);
        return;
      }
      setItem(found);
      setPhotoUri(found.photoUri);
      setTags(found);
    });
    return () => {
      cancelled = true;
    };
  }, [db, id]);

  function change(patch: Partial<ItemTags>) {
    edited.current = true;
    setTags((current) => ({ ...current, ...patch }));
  }

  /** Ask for tags. On failure the photo is still good: the fields can be filled in by hand. */
  async function readItem(base64: () => Promise<string>) {
    setBusy('tagging');
    setError(null);
    edited.current = false;
    try {
      const suggested = await requestTags(await base64());
      if (!edited.current) setTags(suggested);
    } catch (err) {
      setError(describeError(err, 'Could not read this photo.'));
      haptic.error();
    } finally {
      setBusy(null);
    }
  }

  async function addPhoto(source: 'camera' | 'gallery') {
    setError(null);
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          setError({
            message: 'Camera access is off. Allow it in system settings, or pick a photo instead.',
            needsSettings: false,
          });
          return;
        }
      }
      const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9 };
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync(options)
          : await ImagePicker.launchImageLibraryAsync(options);
      const asset = result.assets?.[0];
      if (result.canceled || !asset) return;

      setBusy('preparing');
      const photo = await preparePhoto(asset.uri, 'wardrobe');
      setPhotoUri(photo.displayUri);
      await readItem(async () => photo.base64);
    } catch (err) {
      setError(describeError(err, 'Could not open this photo.'));
      setBusy(null);
      haptic.error();
    }
  }

  function chooseAgain() {
    if (photoUri) deletePhoto(photoUri, 'wardrobe');
    setPhotoUri(null);
    setTags(BLANK);
    setError(null);
  }

  async function save() {
    if (!photoUri) return;
    const clean: ItemTags = {
      ...tags,
      name: tags.name.trim(),
      color: tags.color.trim(),
      pattern: tags.pattern.trim(),
      tradition: tags.tradition.trim(),
    };
    setBusy('saving');
    try {
      if (item) await updateItem(db, item.id, clean);
      else await insertItem(db, photoUri, clean);
      haptic.success();
      router.back();
    } catch (err) {
      setError(describeError(err, 'Could not save this item.'));
      setBusy(null);
    }
  }

  async function toggleWorn(target: WardrobeItem) {
    if (wornToday(target)) await unlogWear(db, target.id);
    else await logWear(db, [target.id]);
    haptic.tick();
    setItem(await getItem(db, target.id));
  }

  function confirmDelete(target: WardrobeItem) {
    haptic.warning();
    Alert.alert('Delete this item?', 'Its photo and wear log will be removed.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteItem(db, target);
          router.back();
        },
      },
    ]);
  }

  const title = id ? 'Edit item' : 'Add item';

  if (missing) {
    return (
      <View style={styles.fill}>
        <TopBar showBack title={title} />
        <Text style={[styles.help, styles.content]}>This item is no longer in your wardrobe.</Text>
      </View>
    );
  }

  if (!photoUri) {
    return (
      <View style={styles.fill}>
        <TopBar showBack title={title} />
        <View style={[styles.content, styles.centered]}>
          {id || busy ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <>
              <Text style={styles.help}>
                One item per photo. Lay it flat or hang it up, in good light, and fill the frame.
              </Text>
              {error ? <ErrorNote {...error} /> : null}
              <PrimaryButton label="Take a photo" onPress={() => void addPhoto('camera')} />
              <SecondaryButton
                label="Pick from gallery"
                onPress={() => void addPhoto('gallery')}
              />
            </>
          )}
        </View>
      </View>
    );
  }

  const tagging = busy === 'tagging';
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      <TopBar showBack title={title} />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xxxl }]}
      >
        <Image source={{ uri: photoUri }} style={styles.photo} contentFit="contain" />

        {tagging ? (
          <View style={styles.tagging}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.help}>Reading the item…</Text>
          </View>
        ) : null}
        {error ? (
          <>
            <ErrorNote {...error} />
            {item ? null : (
              <>
                <SecondaryButton
                  label="Read it again"
                  onPress={() => void readItem(() => readPhotoBase64(photoUri))}
                />
                <Text style={styles.help}>Or fill in the details yourself.</Text>
              </>
            )}
          </>
        ) : null}

        {item ? (
          <View style={styles.group}>
            <Text style={styles.help}>
              {item.lastWornAt === null
                ? 'No wears logged yet.'
                : `Worn ${item.wearCount}× · last on ${new Date(item.lastWornAt).toLocaleDateString()}`}
            </Text>
            <SecondaryButton
              label={wornToday(item) ? 'Undo worn today' : 'Wore this today'}
              onPress={() => void toggleWorn(item)}
            />
          </View>
        ) : null}

        <View style={styles.group}>
          <Eyebrow>Category</Eyebrow>
          <ChipRow
            label="Category"
            options={CATEGORIES}
            value={tags.category}
            onChange={(category) => change({ category })}
            disabled={tagging}
          />
        </View>
        <View style={styles.group}>
          <Eyebrow>Formality</Eyebrow>
          <ChipRow
            label="Formality"
            options={FORMALITIES}
            value={tags.formality}
            onChange={(formality) => change({ formality })}
            disabled={tagging}
          />
        </View>
        {TEXT_FIELDS.map(({ key, label, hint }) => (
          <View key={key} style={styles.group}>
            <Eyebrow>{label}</Eyebrow>
            <TextInput
              value={tags[key]}
              onChangeText={(value) => change({ [key]: value })}
              placeholder={hint}
              placeholderTextColor={colors.inkMuted}
              accessibilityLabel={label}
              maxLength={80}
              style={styles.input}
            />
          </View>
        ))}

        <PrimaryButton
          label={item ? 'Save changes' : 'Add to wardrobe'}
          onPress={() => void save()}
          disabled={!tags.name.trim() || tagging}
          loading={busy === 'saving'}
        />
        {item ? (
          <SecondaryButton label="Delete item" onPress={() => confirmDelete(item)} />
        ) : tagging ? null : (
          <SecondaryButton label="Use another photo" onPress={chooseAgain} />
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.xl, gap: spacing.xl },
  centered: { flex: 1, justifyContent: 'center' },
  help: { ...type.body, color: colors.inkMuted },
  photo: { height: 300, borderRadius: radius.lg, backgroundColor: colors.surface },
  tagging: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  group: { gap: spacing.sm },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: colors.border,
    borderRadius: radius.md,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    color: colors.ink,
    fontSize: 16,
  },
});
